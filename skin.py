"""Local D65 Lab adjustment, followed by one inward blend onto the source."""

import json
import zlib

import numpy as np
import torch
from PIL import Image

from . import review as gate
from .regions import TriRegionPaste, decode_mask, feather_alpha

SAME = "同位置 · 原图皮肤"
RING = "周围 · 红区外皮肤"
SKIN = "优先肤色"
ALL = "整个选区"
M = (
    np.array(
        [
            [0.4124564, 0.3575761, 0.1804375],
            [0.2126729, 0.7151522, 0.0721750],
            [0.0193339, 0.1191920, 0.9503041],
        ],
        np.float32,
    )
    / np.array([0.95047, 1, 1.08883], np.float32)[:, None]
)
INV = np.linalg.inv(M)
D = 6 / 29


def lab(rgb):
    v = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    xyz = v @ M.T
    x, y, z = np.moveaxis(
        np.where(xyz > D**3, np.cbrt(xyz), xyz / (3 * D * D) + 4 / 29), -1, 0
    )
    return np.stack((116 * y - 16, 500 * (x - y), 200 * (y - z)), axis=-1)


def rgb(values):
    l, a, b = np.moveaxis(values, -1, 0)
    y = (l + 16) / 116
    s = np.stack((y + a / 500, y, y - b / 200), axis=-1)
    v = (np.where(s > D, s**3, 3 * D * D * (s - 4 / 29)) @ INV.T).clip(0, 1)
    return np.where(v <= 0.0031308, 12.92 * v, 1.055 * v ** (1 / 2.4) - 0.055).clip(
        0, 1
    )


def skin(values):
    # Soft color heuristic, not segmentation. Fade near neutral/extreme colors.
    l, a, b = np.moveaxis(values, -1, 0)

    def fade(z):
        t = z.clip(0, 1)
        return t * t * (3 - 2 * t)

    return (
        fade((l - 5) / 12)
        * fade((100 - l) / 4)
        * fade((a + 6) / 6)
        * fade((40 - a) / 12)
        * fade((b + 6) / 9)
        * fade((54 - b) / 14)
        * fade((a + b - 2) / 7)
    )


def focus(keep):
    ys, xs = [np.flatnonzero(keep.any(axis=k)) for k in (1, 0)]
    if not xs.size:
        raise ValueError("编辑蒙版为空。白色部分为需要贴回的位置。")
    margin = max(64, min(240, int(max(ys[-1] - ys[0], xs[-1] - xs[0]) * 0.35)))
    h, w = keep.shape
    return tuple(
        map(
            int,
            (
                max(0, xs[0] - margin),
                max(0, ys[0] - margin),
                min(w, xs[-1] + 1 + margin),
                min(h, ys[-1] + 1 + margin),
            ),
        )
    )


def region_key(keep, left, top):
    # Geometry only. A new API result in the same region can reuse the selection.
    h, w = keep.shape
    return f"{left},{top},{w},{h},{zlib.crc32(np.packbits(keep)):08x}"


def parse_state(raw, keep, geometry):
    shape = keep.shape

    if not raw:
        return {}, None, False
    try:
        obj = json.loads(raw)
        if not isinstance(obj, dict):
            raise TypeError
        if "region" in obj and obj["region"] != geometry:
            return {}, None, True
        result = {}
        for key in ("ref", "target"):
            if key not in obj:
                continue
            x, y, r, b = obj[key]
            if not (0 <= x < r <= 1 and 0 <= y < b <= 1):
                raise ValueError
            h, w = shape
            m = np.zeros(shape, bool)
            m[int(y * h) : int(np.ceil(b * h)), int(x * w) : int(np.ceil(r * w))] = True
            result[key] = m
        restriction = None
        if "selection" in obj:
            h, w = shape
            restriction = decode_mask(obj["selection"], (w, h), (0, 0, w, h)) & keep
        return result, restriction, False
    except (ValueError, TypeError, OSError, Image.DecompressionBombError) as e:
        raise ValueError("调色记录无效，请点击「恢复整个红区」后重新运行。") from e


def median_color(image, mask, protect):
    pts = image[mask]
    if not len(pts):
        return None
    pts = lab(pts[:: max(1, len(pts) // 100000)])
    if protect:
        pts = pts[skin(pts) >= 0.45]
    return np.median(pts, axis=0) if len(pts) >= 4 else None


def measure(base, patch, keep, boxes, source, protect):
    from scipy.ndimage import distance_transform_edt

    dst = keep & boxes["target"] if "target" in boxes else keep
    target = median_color(patch, dst, protect and "target" not in boxes)
    ref, note = None, "原图同位置"
    if "ref" in boxes:
        ref = median_color(base, boxes["ref"], False)
        note = "原图框选"
    else:
        if source == SAME:
            ref = median_color(base, keep, protect)
        if ref is None:
            ring = (~keep) & (distance_transform_edt(~keep) <= 48)
            ref = median_color(base, ring, protect)
            note = "红区周围"
    if ref is None or target is None:
        return np.zeros(
            3, np.float32
        ), "样本不足，自动校正未生效。请框选两处皮肤并检查作用范围。"
    return (ref - target).clip(-24, 24), note + (
        " / 回图框选" if "target" in boxes else " / 回图选区"
    )


def proxy(arr):
    im = Image.fromarray(np.rint(arr.clip(0, 1) * 255).astype(np.uint8))
    im.thumbnail((880, 880), Image.Resampling.BOX)
    return torch.from_numpy(np.array(im)).float() / 255


def adjust(base, patch, alpha, keep, delta, protect, preview=False, restriction=None):
    out = base.copy()
    weights = np.zeros_like(alpha, dtype=np.float32)
    # Keep the full red mask in the UI so excluded pixels can be added back.
    candidate = (
        np.zeros_like(weights) if preview and restriction is not None else weights
    )
    # Bound work buffers for high-resolution source images.
    step = max(1, 200000 // base.shape[1])
    for start in range(0, len(base), step):
        sl = slice(start, start + step)
        zone = keep[sl]
        if not zone.any():
            continue
        p = patch[sl][zone]
        c = lab(p)
        w = skin(c) if protect else np.ones(len(c), np.float32)
        a = alpha[sl][zone]
        if restriction is not None:
            if preview:
                candidate[sl][zone] = w * a
            w *= restriction[sl][zone]
        weights[sl][zone] = w * a
        if delta.any():
            p = p + (rgb(c + delta) - p) * w[:, None]
        old = base[sl][zone]
        out[sl][zone] = old + (p - old) * a[:, None]
    if preview:
        # RGB channels carry paste opacity, effective correction and selection.
        packed = np.stack((alpha, candidate, keep), axis=-1)
        return out, weights, torch.stack([proxy(im) for im in (base, patch, packed)])
    return out, weights, None


def image_cpu(t):
    if t.ndim != 4 or t.shape[-1] not in (3, 4) or not len(t):
        raise ValueError("需要 RGB 或 RGBA 图像。")
    return t[..., :3].detach().cpu().float()


class TriRegionSkinMatch:
    CATEGORY = "image/TriRegion"
    FUNCTION = "execute"
    INDEPENDENT = False

    @classmethod
    def IS_CHANGED(cls, review=None, **kwargs):
        # Re-open the gate on a new run, leaving the upstream cache alone.
        if review is None:
            review = gate.WAIT if cls.INDEPENDENT else gate.AUTO
        return float("nan") if review == gate.WAIT else False

    def execute(self, review=None, unique_id=None, extra_pnginfo=None, **inputs):
        if review is None:
            review = gate.WAIT if self.INDEPENDENT else gate.AUTO
        if review == gate.WAIT:
            initial = self.match(**inputs, preview_first=True)
            info = initial["ui"]["tri_skin"][0]
            del initial
            settings = {
                key: inputs.get(key, 0.85 if key == "strength" else 0)
                for key in gate.NAMES
            }
            workflow = (
                extra_pnginfo.get("workflow")
                if isinstance(extra_pnginfo, dict)
                else None
            )
            if isinstance(workflow, dict):
                info["workflowId"] = workflow.get("id")
            response = gate.wait_for_edit(info, unique_id, settings)
            if response["action"] == "skip":
                inputs.update(dict.fromkeys(gate.NAMES, 0))
                inputs["samples"] = ""
            else:
                inputs.update({key: response[key] for key in (*gate.NAMES, "samples")})
            if isinstance(workflow, dict):
                # Mirror the actual grading values in downstream SaveImage's UI workflow.
                # Do not edit the queued execution graph or its input links.
                self._snapshot(workflow, unique_id, inputs)
        return self.match(**inputs)

    @classmethod
    def _snapshot(cls, workflow, unique_id, inputs):
        expected = "TriRegionColor" if cls.INDEPENDENT else "TriRegionSkinMatch"
        names = (
            ["review", "source", "scope", *gate.NAMES, "samples"]
            if cls.INDEPENDENT
            else [
                "source",
                "scope",
                *gate.NAMES,
                "feather_px",
                "size_policy",
                "samples",
                "review",
            ]
        )
        for item in workflow.get("nodes") or []:
            if (
                not isinstance(item, dict)
                or str(item.get("id")) != str(unique_id)
                or item.get("type") != expected
            ):
                continue
            named = item.get("widgets_values_named")
            values = item.get("widgets_values")
            for key in (*gate.NAMES, "samples"):
                if isinstance(named, dict) and key in named:
                    named[key] = inputs[key]
                if isinstance(values, list) and len(values) > names.index(key):
                    values[names.index(key)] = inputs[key]
            break

    OUTPUT_NODE = True
    RETURN_TYPES = ("IMAGE", "MASK", "STRING")
    RETURN_NAMES = ("result", "correction_mask", "report")
    DESCRIPTION = (
        "接 API 完整回图和 stitch 即可校色并贴回。也可接同尺寸 original 与 mask 替代 stitch。"
        "首轮运行后点击「取样与实时调色」。左边为校色前，右边为校色后。"
    )

    @classmethod
    def INPUT_TYPES(cls):
        def slider(default, lo, hi, step, tip):
            return (
                "FLOAT",
                {
                    "default": default,
                    "min": lo,
                    "max": hi,
                    "step": step,
                    "display": "slider",
                    "tooltip": tip,
                },
            )

        return {
            "required": {
                "edited_image": ("IMAGE",),
                "source": (
                    [SAME, RING],
                    {
                        "tooltip": "原位置没有皮肤时，可参考编辑区外 48 像素内的皮肤。框选优先。"
                    },
                ),
                "scope": (
                    [ALL, SKIN],
                    {
                        "tooltip": "默认覆盖红区，可在调色面板细选。优先肤色会进一步按颜色减弱非肤色部分。"
                    },
                ),
                "strength": slider(
                    0.85, 0, 1, 0.01, "自动色度匹配强度，设为 0 可只用手动微调。"
                ),
                "lightness": slider(
                    0, 0, 1, 0.01, "自动亮度匹配强度，0 保留原有明暗。"
                ),
                "L_shift": slider(0, -20, 20, 0.1, "亮度微调，正值提亮，负值压暗。"),
                "a_shift": slider(0, -20, 20, 0.1, "正值偏红，负值偏绿。"),
                "b_shift": slider(0, -20, 20, 0.1, "偏黄时往负值调，偏蓝时往正值调。"),
                "feather_px": (
                    "INT",
                    {
                        "default": 12,
                        "min": 0,
                        "max": 256,
                        "tooltip": "向内羽化，接入羽化调试的 stitch 时沿用上游设置。",
                    },
                ),
                "size_policy": (["严格等比例", "允许拉伸"],),
                "samples": ("STRING", {"default": "", "dynamicPrompts": False}),
            },
            "optional": {
                "stitch": ("TRIREGION",),
                "original": ("IMAGE",),
                "mask": ("MASK",),
                "review": (
                    [gate.AUTO, gate.WAIT],
                    {
                        "default": gate.AUTO,
                        "tooltip": "暂停时会在本次执行中打开调色面板，确认后才将结果传给下游。",
                    },
                ),
            },
            "hidden": {"unique_id": "UNIQUE_ID", "extra_pnginfo": "EXTRA_PNGINFO"},
        }

    def match(
        self,
        edited_image,
        source=SAME,
        scope=ALL,
        strength=0.85,
        lightness=0,
        L_shift=0,
        a_shift=0,
        b_shift=0,
        feather_px=12,
        size_policy="严格等比例",
        samples="",
        stitch=None,
        original=None,
        mask=None,
        preview_first=False,
        reference=None,
    ):
        from nodes import PreviewImage

        independent = self.INDEPENDENT
        reference_base = getattr(reference, "_tri_reference_base", None)
        bound = mask is not None
        if independent:
            original = image_cpu(edited_image)
            if mask is None:
                mask = torch.ones((1, *edited_image.shape[1:3]), dtype=torch.float32)
            if reference is not None:
                reference = image_cpu(reference)
                if len(reference) not in (1, len(edited_image)):
                    raise ValueError("参考图批次数必须为 1 或与待调色图片相同。")
                if reference.shape[1:3] != edited_image.shape[1:3]:
                    reference = torch.nn.functional.interpolate(
                        reference.movedim(-1, 1),
                        size=edited_image.shape[1:3],
                        mode="bilinear",
                        align_corners=False,
                        antialias=True,
                    ).movedim(1, -1)
        if stitch is not None:
            if original is not None or mask is not None:
                raise ValueError(
                    "有 stitch 时请断开 original 和 mask。它已经提供底图和编辑区域。"
                )
            patches = TriRegionPaste.align(stitch, edited_image, size_policy)
            originals = torch.from_numpy(np.array(stitch["base"])).float()[None] / 255
            x, y, r, b = stitch["box"]
            matte = torch.zeros((1, *originals.shape[1:3]))
            matte[0, y:b, x:r] = torch.from_numpy(stitch["edit"])
            upstream = stitch.get("alpha")
        else:
            if original is None or mask is None:
                raise ValueError(
                    "请连接原编辑器的 stitch，或同时连接 original 原图和 mask 蒙版。"
                )
            originals, patches = image_cpu(original), image_cpu(edited_image)
            matte = mask.detach().cpu().float().clamp(0, 1)
            if matte.ndim == 2:
                matte = matte[None]
            if (
                matte.ndim != 3
                or originals.shape[1:3] != patches.shape[1:3]
                or matte.shape[1:] != patches.shape[1:3]
            ):
                raise ValueError(
                    "蒙版必须与待调色图片同尺寸。若已贴回，请使用 full_edit_mask。"
                    if independent
                    else "贴回需要同尺寸原图、回图和蒙版。裁片请用 stitch 模式。"
                )
            x = y = 0
            b, r = patches.shape[1:3]
            upstream = None
        n = len(patches)
        if not n or len(originals) not in (1, n) or len(matte) not in (1, n):
            raise ValueError("底图和蒙版的批次数必须为 1 或与回图相同。")
        if preview_first:
            n = 1
            originals = originals[:1]
        out = originals.expand(n, -1, -1, -1).clone()
        masks = torch.zeros(out.shape[:3], dtype=torch.float32)
        notes = []
        protect = scope == SKIN
        for i in range(n):
            m = matte[i % len(matte)].numpy()
            if independent:
                left, top, right, bottom = 0, 0, m.shape[1], m.shape[0]
            else:
                left, top, right, bottom = focus(m > 0)
            roi = np.s_[top:bottom, left:right]
            keep = m[roi] > 0
            base = originals[i % len(originals)].numpy()[roi]
            ref = (
                base
                if reference is None
                else reference[i % len(reference)].numpy()[roi]
            )
            patch = base.copy()
            u, v, p, q = max(x, left), max(y, top), min(r, right), min(b, bottom)
            tile = np.s_[v - top : q - top, u - left : p - left]
            patch[tile] = patches[i, v - y : q - y, u - x : p - x].numpy().clip(0, 1)
            patch[~keep] = base[~keep]
            if independent and not keep.any():
                alpha = np.zeros_like(m[roi])
            elif upstream is None:
                alpha = feather_alpha(keep, feather_px) * m[roi]
            else:
                alpha = np.zeros_like(m[roi])
                alpha[tile] = upstream[v - y : q - y, u - x : p - x]
            key = region_key(keep, left, top)
            boxes, restriction, changed = parse_state(samples, keep, key)
            auto, note = measure(ref, patch, keep, boxes, source, protect)
            delta = auto * np.array([lightness, strength, strength], np.float32)
            delta += np.array([L_shift, a_shift, b_shift], np.float32)
            result, weights, pack = adjust(
                base, patch, alpha, keep, delta, protect, i == 0, restriction
            )
            out[i].numpy()[roi] = result
            masks[i].numpy()[roi] = weights
            if independent:
                note = note.replace(
                    "原图同位置",
                    "参考图同位置" if reference is not None else "同图取色",
                ).replace("红区周围", "蒙版周围")
            if changed:
                note += " · 范围已变化，已忽略旧取样和选区，恢复当前范围。"
            if restriction is not None and not restriction.any():
                note += (
                    " · 调色选区为空，仅贴回。"
                    if not independent
                    else " · 调色选区为空，仅输出输入图。"
                )
            elif independent and not keep.any():
                note += " · 输入蒙版为空，保留输入图。"
            elif not weights.any():
                note += " · 未识别到肤色，可缩小蒙版后选「整个选区」。"
            notes.append(
                f"#{i + 1} {note}   ΔL {delta[0]:+.1f}   Δa {delta[1]:+.1f}   Δb {delta[2]:+.1f}"
            )
            if i == 0:
                if independent and reference is not None:
                    pack[0] = proxy(ref)
                preview = PreviewImage()
                files = preview.save_images(pack)["ui"]["images"]
                before = base + (patch - base) * alpha[..., None]
                pair = torch.cat(
                    [
                        proxy(before),
                        torch.full((pack.shape[1], 4, 3), 0.12),
                        proxy(result),
                    ],
                    dim=1,
                )[None]
                ui = PreviewImage().save_images(pair)["ui"]
                fallback, fallback_note = (
                    measure(ref, patch, keep, {}, source, protect)
                    if boxes or restriction is not None or changed
                    else (auto, note)
                )
                ui["tri_skin"] = [
                    {
                        "files": files,
                        "independent": independent,
                        "hasReference": reference is not None,
                        "referenceBase": reference_base,
                        "masked": bound,
                        "batch": len(patches),
                        "region": key,
                        "size": [int(right - left), int(bottom - top)],
                        "fallback": fallback.tolist(),
                        "fallbackNote": fallback_note,
                        "source": source,
                        "scope": scope,
                        "samples": samples,
                    }
                ]
        return {"ui": ui, "result": (out, masks, "\n".join(notes))}


class TriRegionColor(TriRegionSkinMatch):
    """Grade a complete image. Reference colours never supply output pixels."""

    INDEPENDENT = True
    DESCRIPTION = (
        "只接 image 就能调色。reference 可接原图，mask 可接任意同尺寸蒙版或 full_edit_mask。"
        "默认暂停调色，确认后同一次运行继续，不重复调用上游。"
    )

    @classmethod
    def INPUT_TYPES(cls):
        old = super().INPUT_TYPES()
        shared = old["required"]
        required = {
            "image": ("IMAGE", {"tooltip": "要直接调色的整图。裁片请先贴回。"}),
            "review": (
                [gate.WAIT, gate.AUTO],
                {
                    "default": gate.WAIT,
                    "tooltip": "暂停等待网页确认，或按保存的参数直接执行。",
                },
            ),
            "source": (
                [SAME, RING],
                {
                    "tooltip": "同位置参考原图。只有一张图时可手动取样或微调。周围模式需要带外部区域的蒙版。"
                },
            ),
            "scope": (
                [ALL, SKIN],
                {"tooltip": "默认全图或输入蒙版。可在调色面板内自由细选。"},
            ),
            **{name: shared[name] for name in gate.NAMES},
            "samples": shared["samples"],
        }
        return {
            "required": required,
            "optional": {
                "reference": (
                    "IMAGE",
                    {"tooltip": "仅用于取色。留空时，在当前图片上选取参考色和目标色。"},
                ),
                "mask": (
                    "MASK",
                    {"tooltip": "可选整图蒙版，只限制调色区域。无需继承红区时可不接。"},
                ),
            },
            "hidden": old["hidden"],
        }

    def execute(self, image, **inputs):
        return super().execute(edited_image=image, feather_px=0, **inputs)
