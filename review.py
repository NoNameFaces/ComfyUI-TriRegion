"""Pause one running graph at a colour node, without resubmitting upstream work."""

import json
import math
import secrets
import threading
import time

AUTO = "直接执行"
WAIT = "暂停调色 · 确认后继续"
NAMES = ("strength", "lightness", "L_shift", "a_shift", "b_shift")
_lock = threading.Lock()
_pending = {}


def validate(data):
    if not isinstance(data, dict) or data.get("action") not in (
        "apply",
        "regions",
        "skip",
        "cancel",
        "ready",
    ):
        raise ValueError("无效的调色操作")
    action = data["action"]
    if action == "regions":
        raw = data.get("regions")
        if not isinstance(raw,str) or len(raw)>96_100_000:
            raise ValueError("选区无效")
        return {"action": action,"regions":raw}
    if action != "apply":
        return {"action": action}
    out = {"action": action}
    for key in NAMES:
        x = data.get(key)
        lo, hi = (0, 1) if key in NAMES[:2] else (-20, 20)
        if type(x) not in (int, float) or not lo <= x <= hi or not math.isfinite(x):
            raise ValueError("调色参数超出范围")
        out[key] = x
    raw = data.get("samples")
    if (
        not isinstance(raw, str)
        or len(raw) > 32_010_000
        or not isinstance(json.loads(raw or "{}"), dict)
    ):
        raise ValueError("选区数据无效")
    out["samples"] = raw
    return out


def resolve(token, data):
    reply = validate(data)
    with _lock:
        item = _pending.get(token)
        if not item or item["done"].is_set():
            return False
        if reply["action"] not in ("cancel","ready") and item.get("regions",False) != (reply["action"]=="regions"):
            raise ValueError("编辑器类型不匹配")
        item["ready"] = True
        if reply["action"] != "ready":
            item["reply"] = reply
            item["done"].set()
    return True


def install():
    # Importing the nodes for CPU tests does not require a running ComfyUI.
    try:
        from server import PromptServer
    except ImportError:
        return
    server = getattr(PromptServer, "instance", None)
    if server is None or getattr(server, "_tri_review16", False):
        return
    from aiohttp import web

    @server.routes.post("/triregion/v1/review")
    async def review(request):
        try:
            payload = await request.json()
            if not isinstance(payload, dict) or not isinstance(
                payload.get("token"), str
            ):
                raise TypeError("缺少任务标识")
            if not resolve(payload["token"], payload):
                return web.json_response({"error": "此调色任务已结束。"}, status=409)
        except (ValueError, TypeError, RecursionError):
            return web.json_response(
                {"error": "参数无效，请检查选区和滑块。"}, status=400
            )
        return web.json_response({"ok": True})

    server._tri_review16 = True


def wait_for_edit(info, unique_id, settings):
    from comfy.model_management import (
        InterruptProcessingException,
        throw_exception_if_processing_interrupted,
    )
    from server import PromptServer

    server = PromptServer.instance
    client = server.client_id
    if (
        not client
        or client not in server.sockets
        or not getattr(server, "_tri_review16", False)
    ):
        raise ValueError(
            "交互编辑需要从已连接的 ComfyUI 网页运行。无人值守或 API 调用请选择「直接执行」。"
        )
    token = secrets.token_urlsafe(24)
    pending = {"regions":bool(info.get("regions")), "done": threading.Event(), "ready": False}
    payload = {
        "token": token,
        "node": str(unique_id),
        "info": info,
        "settings": settings,
    }
    with _lock:
        _pending[token] = pending
    started = time.monotonic()
    offline = None
    next_send = 0
    try:
        while not pending["done"].wait(0.25):
            throw_exception_if_processing_interrupted()
            now = time.monotonic()
            if client not in server.sockets:
                offline = now if offline is None else offline
                if now - offline > 120:
                    raise ValueError(
                        "调色浏览器已断开超过 2 分钟，任务已停止，未输出未确认的结果。"
                    )
                continue
            if offline is not None:
                offline = None
                next_send = 0
            if not pending["ready"] and now - started > 90:
                raise ValueError(
                    "编辑面板未能连接。请确认已更新完整插件并强制刷新网页，或选择「直接执行」。"
                )
            if now >= next_send:
                server.send_sync("triregion.review", payload, client)
                next_send = now + (12 if pending["ready"] else 3)
        throw_exception_if_processing_interrupted()
        reply = pending["reply"]
        if reply["action"] == "cancel":
            raise InterruptProcessingException()
        return reply
    finally:
        with _lock:
            _pending.pop(token, None)
        server.send_sync("triregion.review_end", {"token": token}, client)
