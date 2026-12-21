"""Nested image regions for ComfyUI. This module makes no network requests."""
import base64
import io
import json
import os
import re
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
    rounds = Path(root) / "TriRegionRounds"
    saved = [f"TriRegionRounds/{item.name}" for item in rounds.glob("*.png")
             if item.is_file() and not item.is_symlink()] if rounds.is_dir() and not rounds.is_symlink() else []
    return sorted(f for f in os.listdir(root)
                  if f.lower().endswith((".jpg", ".jpeg", ".png", ".webp", ".bmp"))
                  and os.path.isfile(os.path.join(root, f))) + sorted(saved)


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
    if not isinstance(obj, dict) or obj.get("v") not in (1, 2, 3):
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
    target = obj.get("canvas") if obj["v"] == 3 else None
    fill = obj.get("fill") if obj["v"] == 3 else None
    if target is not None and (not isinstance(target, list) or len(target) != 2
                               or any(type(i) is not int or not 1 <= i <= LIMIT for i in target)):
        raise ValueError("画布宽高应为正整数。")
    if fill is not None and (not isinstance(fill, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", fill)):
        raise ValueError("红区填色无效，请重新取色。")
    return tuple(box), blue, context, edit, square, target, fill


def canvas_size(w, h, square, target):
    if target:
        w, h = max(w, target[0]), max(h, target[1])
    if square:
        w = h = max(w, h)
    if w * h > LIMIT:
        raise ValueError("补白后超过 3600 万像素，请减小画布尺寸。")
    return w, h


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


def make_prompt(mode, prompt, ctx, edit, white=False, filled=False):
    if mode == RAW:
        return prompt
    if mode == DUAL:
        intro = ("图一为待编辑原图。图二是同一画面的定位示意，绿色为重点参考区，红色为唯一编辑区。"
                 "请从图一读取真实颜色和细节，禁止把图二的色块、描边或标记画进结果。")
    else:
        intro = ("以下为相对整张输入图的选区外接框，原点在左上角，横向向右、纵向向下。"
                 f"重点参考区（{bounds(ctx)}），编辑区（{bounds(edit)}）。")
    if filled:
        intro += "编辑区内的纯色是占位填充，请依据编辑要求和周围内容重绘该区域，勿保留占位色块。"
    if white:
        intro += "保持选区外的纯白填充区域不变，不要扩图或重新构图。"
    return (intro + "保留全图信息，优先参考重点区域的光影、结构和纹理。"
            "只修改编辑区内指定的内容，返回与原图构图、视角、比例和尺寸一致的完整画面，不裁切，不放大局部。"
            + ("\n编辑要求：" + prompt.strip() if prompt.strip() else ""))


class TriRegionEditor:
    CATEGORY = "image/TriRegion"
    FUNCTION = "prepare"
    RETURN_TYPES = ("IMAGE", "IMAGE", "MASK", "MASK", "STRING", "TRIREGION", "INT", "INT", "IMAGE", "MASK")
    RETURN_NAMES = ("api_image", "guide_image", "edit_mask", "context_mask", "api_prompt", "stitch",
                    "api_width", "api_height", "original_image", "full_edit_mask")
    DESCRIPTION = "TriRegion 1.9 · 先选择图片，再打开编辑器。仅保留蓝色选区内的原图，选区外补白。双图模式请另接 guide_image。api_width 和 api_height 为实际送图宽高。original_image 为未裁切原图，full_edit_mask 为整图红区。"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "image": (input_files(), {"image_upload": True}),
            "mode": ([DUAL, SINGLE, RAW],),
            "prompt": ("STRING", {"multiline": True, "default": "", "dynamicPrompts": False}),
            "regions": ("STRING", {"default": "", "multiline": False, "dynamicPrompts": False}),
        }, "optional":{"image_in":("IMAGE",)}, "hidden":{"unique_id":"UNIQUE_ID"}}

    @classmethod
    def VALIDATE_INPUTS(cls, image):
        # Connected editors can use their upstream image even with a missing legacy filename.
        return True if isinstance(image, str) else "图片名无效"

    @classmethod
    def IS_CHANGED(cls, image, **kwargs):
        try:
            s = image_path(image).stat()
        except (ValueError, OSError):
            return "external"
        return (s.st_mtime_ns, s.st_size)

    def prepare(self, image, mode, prompt, regions, image_in=None, unique_id=None):
        if image_in is None:
            with Image.open(image_path(image)) as raw:
                if raw.width * raw.height > LIMIT or getattr(raw, "is_animated", False):
                    raise ValueError("仅支持 3600 万像素以内的静态图片。")
                base = ImageOps.exif_transpose(raw).convert("RGB")
        else:
            if (image_in.ndim != 4 or image_in.shape[0] != 1 or image_in.shape[-1] not in (3,4)
                    or image_in.shape[1]*image_in.shape[2] > LIMIT):
                raise ValueError("image_in 只接受 3600 万像素以内的单张 RGB 或 RGBA 图片。")
            rgb = image_in[...,:3].detach().cpu().float().clamp(0,1)
            base = Image.fromarray((rgb[0]*255).round().byte().numpy())
            name = getattr(image_in, "_tri_source", None)
            if name:
                image = name
            else:
                # Arbitrary connected images only exist after upstream computation.
                from .review import wait_for_edit
                from nodes import PreviewImage
                file = PreviewImage().save_images((rgb*255).round()/255)["ui"]["images"][0]
                image = file["filename"]
                reply = wait_for_edit({"regions":True, "file":file}, unique_id, {})
                regions = reply["regions"]
        box, blue, ctx, edit, square, target, fill = read_regions(regions, image, base.size)
        h, w = blue.shape
        ow, oh = canvas_size(w, h, square, target)
        dh, dw = oh - h, ow - w
        top, left = dh // 2, dw // 2
        # Whiten before creating either image. The original stays in the local
        # stitch plan. The outgoing tensors never reference the source buffer.
        pixels = np.array(base.crop(box), dtype=np.uint8)
        pixels[~blue] = 255
        color = tuple(bytes.fromhex(fill[1:])) if fill else None
        if color is not None:
            pixels[edit] = color
        plan = {"base": base, "box": box, "edit": edit, "pad": (top, left, dh, dw), "color": color}
        if dh or dw:
            pad = ((top, dh - top), (left, dw - left))
            pixels = np.pad(pixels, (*pad, (0, 0)), constant_values=255)
            ctx = np.pad(ctx, pad)
            edit = np.pad(edit, pad)
        crop = pixels.astype(np.float32) / 255.0
        guide = guide_image(crop, ctx, edit)
        white = bool(dh or dw or not blue.all())
        original = torch.from_numpy(np.array(base, dtype=np.float32) / 255.0)[None]
        full_mask = torch.zeros((1, base.height, base.width), dtype=torch.float32)
        x, y, r, b = box
        full_mask[0, y:b, x:r] = torch.from_numpy(plan["edit"])
        return (torch.from_numpy(crop)[None], torch.from_numpy(guide)[None],
                torch.from_numpy(edit.astype(np.float32))[None],
                torch.from_numpy(ctx.astype(np.float32))[None],
                make_prompt(mode, prompt, ctx, edit, white, color is not None), plan, ow, oh, original, full_mask)


def feather_alpha(keep, radius, curve="平滑"):
    """Inward distance from pixel centers. Holes and crop edges are boundaries too."""
    if not radius:
        return keep.astype(np.float32)
    from scipy.ndimage import distance_transform_edt
    rows, cols = np.flatnonzero(keep.any(1)), np.flatnonzero(keep.any(0))
    if not rows.size:
        raise ValueError("没有可羽化的红色选区。")
    region = np.s_[rows[0]:rows[-1]+1, cols[0]:cols[-1]+1]
    dist = distance_transform_edt(np.pad(keep[region], 1))[1:-1, 1:-1].astype(np.float32)
    dist -= 0.5
    # Leave a visible core even when the mask is narrower than the chosen width.
    t = np.clip(dist / min(float(radius), float(dist.max())), 0, 1)
    if curve == "平滑":
        t = t * t * (3 - 2 * t)
    elif curve == "余弦":
        t = (1 - np.cos(np.pi * t)) * .5
    alpha = np.zeros(keep.shape, np.float32)
    alpha[region] = t
    return alpha


def composite(stitch, result, alpha):
    x, y, r, b = stitch["box"]
    out = torch.from_numpy(np.asarray(stitch["base"], dtype=np.float32) / 255.0)
    out = out.unsqueeze(0).expand(result.shape[0], -1, -1, -1).clone()
    patch = out[:, y:b, x:r]
    a = torch.from_numpy(alpha)[None, :, :, None]
    patch.copy_(torch.where(a > 0, torch.lerp(patch, result.clamp(0, 1), a), patch))
    return out


class TriRegionPaste:
    CATEGORY = "image/TriRegion"
    FUNCTION = "paste"
    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("result",)
    DESCRIPTION = "只写入编辑区内像素。向内羽化，0 表示硬边。接入羽化调试的 stitch 时优先使用调试参数。"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "stitch": ("TRIREGION",),
            "edited_image": ("IMAGE",),
            "feather_px": ("INT", {"default": 0, "min": 0, "max": 128}),
            "size_policy": (["严格等比例", "允许拉伸"],),
        }}

    def paste(self, stitch, edited_image, feather_px=0, size_policy="严格等比例"):
        result = self.align(stitch, edited_image, size_policy)
        alpha = stitch.get("alpha")
        if alpha is None:
            alpha = feather_alpha(stitch["edit"], feather_px)
        return (composite(stitch, result, alpha),)

    @staticmethod
    def align(stitch, edited_image, size_policy):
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
        return result[:, top:top + b - y, left:left + r - x]


class TriRegionFeather:
    CATEGORY = "image/TriRegion"
    FUNCTION = "preview"
    OUTPUT_NODE = True
    RETURN_TYPES = ("TRIREGION", "IMAGE", "MASK")
    RETURN_NAMES = ("stitch", "preview", "blend_mask")
    DESCRIPTION = ("只接 stitch 即可用取色或模拟色调试，左硬边、右羽化。"
                   "将输出 stitch 接到贴回节点即可应用。可选接完整 API 回图来查看实际效果。")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "stitch": ("TRIREGION",),
            "feather_px": ("INT", {"default": 12, "min": 0, "max": 256, "display": "slider"}),
            "curve": (["平滑", "线性", "余弦"],),
            "view": (["左硬边 · 右羽化", "局部效果", "局部遮罩", "整图效果"],),
        }, "optional": {"edited_image": ("IMAGE",)}}

    def preview(self, stitch, feather_px=12, curve="平滑", view="左硬边 · 右羽化", edited_image=None):
        from nodes import PreviewImage
        x, y, r, b = stitch["box"]
        keep = stitch["edit"]
        alpha = feather_alpha(keep, feather_px, curve)
        if edited_image is None:
            rgb = stitch.get("color") or (255, 72, 98)
            patch = (torch.tensor(rgb, dtype=torch.float32) / 255).expand(1, b-y, r-x, 3)
        else:
            patch = TriRegionPaste.align(stitch, edited_image, "严格等比例")
        out = composite(stitch, patch, alpha)
        mask = torch.zeros((1, *out.shape[1:3]), dtype=torch.float32)
        mask[0, y:b, x:r] = torch.from_numpy(alpha)
        # Limit the built-in preview to the first image, keeping full resolution on outputs.
        show = out[:1]
        if view != "整图效果":
            rows, cols = np.flatnonzero(keep.any(1)), np.flatnonzero(keep.any(0))
            margin = max(20, min(128, feather_px * 2))
            u, v = max(-x, cols[0]-margin), max(-y, rows[0]-margin)
            right, bottom = cols[-1]+1+margin, rows[-1]+1+margin
            roi = np.s_[:, y+v:y+bottom, x+u:x+right]
            show = show[roi]
            if view == "局部遮罩":
                show = mask[roi].unsqueeze(-1).expand(-1, -1, -1, 3)
            elif view == "左硬边 · 右羽化":
                hard = show.clone()
                a, c = max(0, u), max(0, v)
                zone = keep[c:bottom, a:right]
                dst = hard[0, c-v:c-v+zone.shape[0], a-u:a-u+zone.shape[1]]
                dst.copy_(torch.where(torch.from_numpy(zone)[..., None],
                                      patch[0, c:bottom, a:right].clamp(0, 1), dst))
                bar = show.new_full((1, show.shape[1], 4, 3), .16)
                show = torch.cat((hard, bar, show), dim=2)
        if max(show.shape[1:3]) > 2048:
            show = F.interpolate(show.movedim(-1, 1), size=tuple(max(1, round(n * 2048 / max(show.shape[1:3])))
                                 for n in show.shape[1:3]), mode="area").movedim(1, -1)
        ui = PreviewImage().save_images(show)["ui"]
        return {"ui": ui, "result": ({**stitch, "alpha": alpha}, out, mask)}


class TriRegionExternalEditor:
    """No local file picker, fallback or file-based cache key on this node."""
    CATEGORY = TriRegionEditor.CATEGORY
    FUNCTION = "prepare"
    RETURN_TYPES = TriRegionEditor.RETURN_TYPES + ("IMAGE",)
    RETURN_NAMES = TriRegionEditor.RETURN_NAMES + ("reference_crop",)
    DESCRIPTION = "只使用 image_in。本轮对比和调色请用未填色的 reference_crop。"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "image_in": ("IMAGE",),
            "mode": ([DUAL, SINGLE, RAW],),
            "prompt": ("STRING", {"multiline": True, "default": "", "dynamicPrompts": False}),
            "regions": ("STRING", {"default": "", "multiline": False, "dynamicPrompts": False}),
        }, "hidden": {"unique_id": "UNIQUE_ID"}}

    def prepare(self, image_in, mode, prompt, regions, unique_id=None):
        if image_in is None:
            raise ValueError("请连接本轮底图 image_in。")
        outputs = TriRegionEditor().prepare(None, mode, prompt, regions, image_in, unique_id)
        crop, plan = outputs[0], outputs[5]
        reference = crop
        if plan["color"] is not None:
            # Restore only the painted pixels, keeping non-blue areas white.
            x, y, right, bottom = plan["box"]
            top, left, _, _ = plan["pad"]
            reference = crop.clone()
            area = reference[0, top:top+bottom-y, left:left+right-x]
            edit = torch.from_numpy(plan["edit"])
            area[edit] = outputs[8][0, y:bottom, x:right][edit]
        reference._tri_reference_base = getattr(image_in, "_tri_source", None)
        return (*outputs, reference)
