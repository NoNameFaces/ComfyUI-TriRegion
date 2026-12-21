"""User-accepted round inputs. Files stay local to ComfyUI."""

import numpy as np
import torch
from PIL import Image, ImageOps
from .regions import image_path, input_files, LIMIT

class TriRegionRoundInput:
    CATEGORY="image/TriRegion"
    FUNCTION="load"
    RETURN_TYPES=("IMAGE","TRI_ROUND")
    RETURN_NAMES=("image","round")
    @classmethod
    def INPUT_TYPES(cls):
        return {"required":{
            "image":(input_files(),{"image_upload":True}),
            "loop_enabled":("BOOLEAN",{"default":False,"label_on":"循环编辑 · 开","label_off":"循环编辑 · 关"})},
            "hidden":{"unique_id":"UNIQUE_ID"}}

    @classmethod
    def IS_CHANGED(cls,image,**kwargs):
        stat=image_path(image).stat()
        return stat.st_mtime_ns,stat.st_size

    def load(self,image,loop_enabled,unique_id=None):
        with Image.open(image_path(image)) as raw:
            if raw.width*raw.height>LIMIT or getattr(raw,"is_animated",False):
                raise ValueError("请选择 3600 万像素以内的单张图片")
            rgb=ImageOps.exif_transpose(raw).convert("RGB")
            x=torch.from_numpy(np.array(rgb,dtype=np.float32)/255).unsqueeze(0)
        x._tri_source=image
        return x,{"source":str(unique_id),"base":image,"enabled":loop_enabled,"size":list(x.shape[1:3])}

class TriRegionRoundResult:
    CATEGORY="image/TriRegion"
    FUNCTION="collect"
    RETURN_TYPES=("IMAGE",)
    RETURN_NAMES=("result",)
    OUTPUT_NODE=True
    @classmethod
    def INPUT_TYPES(cls):
        return {"required":{"image":("IMAGE",),"round":("TRI_ROUND",)},"optional":{"plan":("TRI_CANVAS",)}}

    def collect(self,image,round,plan=None):
        if plan is not None:
            round=dict(round,size=plan["size"])
            if plan["op"]=="原图直通" or (plan["render"]=="仅调试" and plan["op"]!="局部重绘"):
                round["enabled"]=False
        if image.ndim!=4 or image.shape[0]!=1 or list(image.shape[1:3])!=round["size"]:
            raise ValueError("循环结果须为贴回后的单张整图，超分请接在本节点之后。")
        ui={"tri_round":[round]}
        if round["enabled"]:
            from nodes import PreviewImage
            # Round to the nearest 8-bit value before ComfyUI's truncating PNG writer.
            png=(image.detach().float().clamp(0,1)*255).round()/255
            ui["tri_round_png"]=PreviewImage().save_images(png)["ui"]["images"]
        return {"ui":ui,"result":(image,)}

class TriRegionUpscalePlaceholder:
    CATEGORY="image/TriRegion"
    FUNCTION="passthrough"
    RETURN_TYPES=("IMAGE",)
    DESCRIPTION="仅传递原始图像。日后可直接替换为超分节点。"
    @classmethod
    def INPUT_TYPES(cls):
        return {"required":{"image":("IMAGE",)}}
    def passthrough(self,image):
        return (image,)


class TriRegionRoundCompare:
    """Create one matched pair tagged with the input that produced it."""
    CATEGORY = "image/TriRegion"
    FUNCTION = "compare"
    OUTPUT_NODE = True
    RETURN_TYPES = ()

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"before": ("IMAGE",{"lazy":True}), "after": ("IMAGE",{"lazy":True}),
                             "round": ("TRI_ROUND",)}, "optional":{"local_plan":("TRI_CANVAS",)}}

    def check_lazy_status(self,round,before=None,after=None,local_plan=None):
        if local_plan and local_plan["op"]!="局部重绘":return []
        return [k for k,v in (("before",before),("after",after)) if v is None]

    def compare(self, before=None, after=None, round=None, local_plan=None):
        if local_plan and local_plan["op"]!="局部重绘":
            return {"ui":{"tri_compare":[{"inactive":True}]},"result":()}
        from nodes import PreviewImage
        if before.ndim != 4 or before.shape != after.shape or before.shape[0] != 1:
            raise ValueError("本轮对比需要两张同尺寸的单图。")
        base_name = getattr(before, "_tri_reference_base", None) or getattr(before, "_tri_source", None)
        if base_name and base_name != round["base"]:
            raise ValueError("对比底图与循环入口不匹配。")
        files = []
        for image in (before, after):
            preview = PreviewImage().save_images(image.detach().cpu())["ui"]["images"]
            files.append(preview[0])
        return {"ui": {"tri_compare": [{"source": round["source"], "base": round["base"],
                                       "files": files}]}, "result": ()}
