"""Nested image regions for ComfyUI. This module makes no network requests."""
import base64
import io
import json
import os
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image, ImageFilter, ImageOps

DUAL = "双图 · 原图 + 引导图"
SINGLE = "单图 · 原图 + 坐标提示"
RAW = "仅原提示词"
LIMIT = 36_000_000


def image_path(name):
    import folder_paths
    root = Path(folder_paths.get_input_directory()).resolve()
    path = Path(folder_paths.get_annotated_filepath(name)).resolve()
    if root not in path.parents or not path.is_file():
        raise ValueError("请从 ComfyUI 的 input 目录选择图片或重新上传。")
    return path


def input_files():
    import folder_paths
    root = folder_paths.get_input_directory()
    return sorted(f for f in os.listdir(root)
                  if f.lower().endswith((".jpg", ".jpeg", ".png", ".webp", ".bmp"))
                  and os.path.isfile(os.path.join(root, f)))


def decode_mask(url, size, box):
    prefix = "data:image/png;base64,"
    if not isinstance(url, str) or not url.startswith(prefix) or len(url) > 32_000_000:
        raise ValueError("遮罩格式或大小异常，请重新框选。")
    data = base64.b64decode(url[len(prefix):], validate=True)
    with Image.open(io.BytesIO(data), formats=["PNG"]) as im:
        if im.size != size or "A" not in im.getbands():
            raise ValueError("遮罩与底图不匹配，请重新框选。")
        return np.asarray(im.crop(box).getchannel("A")) >= 128


def input_name(name):
    # ComfyUI can annotate an input and Windows may use backslashes.
    return name.removesuffix(" [input]").replace("\\", "/") if isinstance(name, str) else None


def read_regions(regions, name, size):
    if not regions:
        raise ValueError("请点击「编辑三区域」，依次框选送图、上下文和编辑区并保存。")
    try:
        obj = json.loads(regions)
    except (TypeError, ValueError) as exc:
        raise ValueError("无法读取选区，请在「编辑三区域」中重新保存。") from exc
    if not isinstance(obj, dict) or obj.get("v") not in (1, 2):
        raise ValueError("选区版本不兼容。请完整更新插件、重启 ComfyUI 后按 Ctrl + F5 刷新。")
    if input_name(obj.get("name")) != input_name(name):
        raise ValueError("当前图片与选区记录的文件不同。请切回原图，或在新图上重新圈选并保存。")
    if obj.get("size") != list(size):
        raise ValueError(f"选区尺寸 {obj.get('size')} 与当前底图 {size[0]} × {size[1]} 不符。"
                         "请检查是否覆盖了同名图片，或重新圈选并保存。")
    if obj["v"] == 1:
        # Old workflows stored only the rectangular selection.
        box = obj["box"]
        if len(box) != 4 or any(type(i) is not int for i in box):
            raise ValueError("送图框坐标无效。")
        x, y, r, b = box
        if not (0 <= x < r <= size[0] and 0 <= y < b <= size[1]):
            raise ValueError("送图范围越界。")
        blue = np.ones((b - y, r - x), dtype=bool)
        square = False
    else:
        # Recompute the tight box from the alpha mask rather than trusting
        # the preview's cached coordinates. PIL crop right/bottom are exclusive.
        blue = decode_mask(obj.get("blue"), size, (0, 0, *size))
        rows = np.flatnonzero(blue.any(axis=1))
        cols = np.flatnonzero(blue.any(axis=0))
        if not rows.size:
            raise ValueError("蓝色送图区为空，请先圈选要送给 API 的部分。")
        x, y = int(cols[0]), int(rows[0])
        r, b = int(cols[-1]) + 1, int(rows[-1]) + 1
        box = (x, y, r, b)
        blue = blue[y:b, x:r]
        square = obj.get("square") is True
    context = decode_mask(obj["context"], size, box) & blue
    edit = decode_mask(obj["edit"], size, box) & context
    if not context.any() or not edit.any():
        raise ValueError("上下文和编辑区不能为空，请检查两个区域是否相交。")
    return tuple(box), blue, context, edit, square


def guide_image(crop, context, edit):
    out = crop.copy()
    edge_size = 2 * max(1, round(min(context.shape) / 450)) + 1
    for mask, rgb, strength in [(context, (16, 213, 141), .22), (edit, (255, 54, 83), .48)]:
        color = np.array(rgb, dtype=np.float32) / 255
        out[mask] = out[mask] * (1 - strength) + color * strength
        # Pad before erosion so a region touching the crop boundary still has an outline.
        im = Image.fromarray(mask.astype(np.uint8) * 255)
        interior = ImageOps.expand(im, 1).filter(ImageFilter.MinFilter(edge_size))
        edge = mask & (np.asarray(interior)[1:-1, 1:-1] == 0)
        out[edge] = color
    return out


def bounds(mask):
    h, w = mask.shape
    y = np.flatnonzero(mask.any(axis=1))
    x = np.flatnonzero(mask.any(axis=0))
    return (f"左 {x[0]/w:.2%}、上 {y[0]/h:.2%}、"
            f"右 {(x[-1]+1)/w:.2%}、下 {(y[-1]+1)/h:.2%}")


def make_prompt(mode, prompt, ctx, edit, white=False):
    if mode == RAW:
        return prompt
    if mode == DUAL:
        intro = ("图一为待编辑原图。图二是同一画面的定位示意，绿色为重点参考区，红色为唯一编辑区。"
                 "请从图一读取真实颜色和细节，禁止把图二的色块、描边或标记画进结果。")
    else:
        intro = ("以下为相对整张输入图的选区外接框，原点在左上角，横向向右、纵向向下。"
                 f"重点参考区（{bounds(ctx)}），编辑区（{bounds(edit)}）。")
    if white:
        intro += "保持选区外的纯白填充区域不变，不要扩图或重新构图。"
    return (intro + "保留全图信息，优先参考重点区域的光影、结构和纹理。"
            "只修改编辑区内指定的内容，返回与原图构图、视角、比例和尺寸一致的完整画面，不裁切，不放大局部。"
            + ("\n编辑要求：" + prompt.strip() if prompt.strip() else ""))


class TriRegionEditor:
    CATEGORY = "image/TriRegion"
    FUNCTION = "prepare"
    RETURN_TYPES = ("IMAGE", "IMAGE", "MASK", "MASK", "STRING", "TRIREGION", "INT", "INT")
    RETURN_NAMES = ("api_image", "guide_image", "edit_mask", "context_mask", "api_prompt", "stitch",
                    "api_width", "api_height")
    DESCRIPTION = "先选择图片，再打开编辑器。仅保留蓝色选区内的原图，选区外补白。双图模式请另接 guide_image。api_width 和 api_height 为实际送图宽高。"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "image": (input_files(), {"image_upload": True}),
            "mode": ([DUAL, SINGLE, RAW],),
            "prompt": ("STRING", {"multiline": True, "default": "", "dynamicPrompts": False}),
            "regions": ("STRING", {"default": "", "multiline": False, "dynamicPrompts": False}),
        }}

    @classmethod
    def VALIDATE_INPUTS(cls, image):
        image_path(image)
        return True

    @classmethod
    def IS_CHANGED(cls, image, **kwargs):
        s = image_path(image).stat()
        return (s.st_mtime_ns, s.st_size)

    def prepare(self, image, mode, prompt, regions):
        with Image.open(image_path(image)) as raw:
            if raw.width * raw.height > LIMIT or getattr(raw, "is_animated", False):
                raise ValueError("仅支持 3600 万像素以内的静态图片。")
            base = ImageOps.exif_transpose(raw).convert("RGB")
        box, blue, ctx, edit, square = read_regions(regions, image, base.size)
        h, w = blue.shape
        side = max(h, w)
        if square and side * side > LIMIT:
            raise ValueError("正方形补白后超过 3600 万像素，请关闭 1:1 补白或缩小蓝区。")
        dh, dw = (side - h, side - w) if square else (0, 0)
        top, left = dh // 2, dw // 2
        # Whiten before creating either image. The original stays in the local
        # stitch plan. The outgoing tensors never reference the source buffer.
        pixels = np.array(base.crop(box), dtype=np.uint8)
        pixels[~blue] = 255
        plan = {"base": base, "box": box, "edit": edit, "pad": (top, left, dh, dw)}
        if dh or dw:
            pad = ((top, dh - top), (left, dw - left))
            pixels = np.pad(pixels, (*pad, (0, 0)), constant_values=255)
            ctx = np.pad(ctx, pad)
            edit = np.pad(edit, pad)
        crop = pixels.astype(np.float32) / 255.0
        guide = guide_image(crop, ctx, edit)
        white = bool(dh or dw or not blue.all())
        return (torch.from_numpy(crop)[None], torch.from_numpy(guide)[None],
                torch.from_numpy(edit.astype(np.float32))[None],
                torch.from_numpy(ctx.astype(np.float32))[None],
                make_prompt(mode, prompt, ctx, edit, white), plan, crop.shape[1], crop.shape[0])


class TriRegionPaste:
    CATEGORY = "image/TriRegion"
    FUNCTION = "paste"
    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("result",)
    DESCRIPTION = "只写入编辑区内像素。羽化向内收，0 表示硬边。"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "stitch": ("TRIREGION",),
            "edited_image": ("IMAGE",),
            "feather_px": ("INT", {"default": 0, "min": 0, "max": 128}),
            "size_policy": (["严格等比例", "允许拉伸"],),
        }}

    def paste(self, stitch, edited_image, feather_px=0, size_policy="严格等比例"):
        x, y, r, b = stitch["box"]
        top, left, dh, dw = stitch.get("pad", (0, 0, 0, 0))
        w, h = r - x + dw, b - y + dh
        if edited_image.ndim != 4 or edited_image.shape[-1] not in (3, 4):
            raise ValueError("请接入 API 返回的 RGB 或 RGBA 图像。")
        result = edited_image[..., :3].detach().to(device="cpu", dtype=torch.float32)
        n, ih, iw, _ = result.shape
        if (iw, ih) != (w, h):
            if size_policy != "允许拉伸" and abs(iw * h / (ih * w) - 1) > .005:
                raise ValueError(f"返回图 {iw}×{ih} 和送图 {w}×{h} 比例不符。请检查 API 裁切，或选择「允许拉伸」。")
            result = F.interpolate(result.movedim(-1, 1), size=(h, w),
                                   mode="bilinear", align_corners=False,
                                   antialias=True).movedim(1, -1)
        result = result[:, top:top + b - y, left:left + r - x]
        keep = stitch["edit"]
        alpha = keep.astype(np.float32)
        if feather_px:
            m = Image.fromarray(keep.astype(np.uint8) * 255)
            blur = np.asarray(m.filter(ImageFilter.GaussianBlur(feather_px / 2)), dtype=np.float32)
            alpha *= np.clip(blur / 127.5 - 1, 0, 1)
            if not alpha.any():
                raise ValueError("羽化超过编辑区宽度，请减小 feather_px 或设为 0。")
        out = torch.from_numpy(np.asarray(stitch["base"], dtype=np.float32) / 255.0)
        out = out.unsqueeze(0).expand(n, -1, -1, -1).clone()
        patch = out[:, y:b, x:r]
        a = torch.from_numpy(alpha)[None, :, :, None]
        patch.copy_(torch.where(a > 0, torch.lerp(patch, result.clamp(0, 1), a), patch))
        return (out,)
