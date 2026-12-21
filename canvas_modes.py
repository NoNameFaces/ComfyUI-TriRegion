"""Whole-frame Seedream and outpainting paths; no API calls inside these nodes."""
import math
import torch
import torch.nn.functional as F
from .skin import TriRegionColor

LOCAL, DIRECT, FULL, EXPAND = "局部重绘", "原图直通", "整图高清", "扩图高清"
DEBUG = "仅调试"
MAX_PIXELS = 3840 * 2160
UHD = "4K · 按比例 (8.2944 MP)"
SIZES = ["1 MP", "2 MP", "4 MP", "8 MP", UHD, "自定义 MP", "指定宽高"]
DEFAULT, APPEND, CUSTOM = "默认提示词", "追加提示词", "完全自定义"
FULL_TEMPLATE = "整图高清修复。保持构图、人物身份、比例、色调和光影，改善细节，去除模糊和压缩噪点，不裁切、不改变主体。"
EXPAND_TEMPLATE = ("画布尺寸 {width}×{height}。原图左上角位于 ({x},{y})，内容宽 {iw} 高 {ih}。"
                   "将四周新增的空白区域自然延展为原场景，消除留白和接缝。延续原图透视、光照和纹理，"
                   "保持原有主体的位置、比例与身份，不要拉伸或裁切，不添加边框。{center}")


def compose_prompt(operation, mode, instruction, full_template, expand_template, plan, w, h):
    if mode == CUSTOM:
        if not instruction.strip():
            raise ValueError("完全自定义模式请先填写 instruction，未请求生成。")
        return instruction
    if mode not in (DEFAULT, APPEND):
        raise ValueError("未知提示词模式。")
    base = full_template if operation == FULL else expand_template
    if not base.strip():
        base = FULL_TEMPLATE if operation == FULL else EXPAND_TEMPLATE
    values = {"width": w, "height": h}
    if operation == EXPAND:
        values.update(zip(("x","y","iw","ih"),plan["rect"]))
        values["center"] = "原图内容保持原样。" if plan["preserve"] else "同时高清修复原图细节。"
    for key, value in values.items():
        base = base.replace("{" + key + "}", str(value))
    extra = instruction.strip() if mode == APPEND else ""
    return base.strip() + ("\n" + extra if extra else "")

RATIOS = ["21:9","16:9","3:2","4:3","1:1","3:4","2:3","9:16","9:21","自定义比例"]

def valid(w,h):
    return (240 <= min(w,h) and max(w,h) <= 11520 and 921600 <= w*h <= MAX_PIXELS
            and max(w,h) <= 16*min(w,h) and w%2==0 and h%2==0)

def target_size(aspect, choice, mp, width, height):
    if choice == "指定宽高":
        if not valid(width,height):
            raise ValueError("请用偶数宽高，每边 240–11520，比例不超过 16:1，总像素 0.9216–8.2944 MP。")
        return width,height
    if not 1/16 <= aspect <= 16:
        raise ValueError("请将画布比例调整至 1:16 和 16:1 之间。")
    area = MAX_PIXELS if choice == UHD else (mp if choice=="自定义 MP" else float(choice.split()[0])) * 1e6
    if not 921600 <= area <= MAX_PIXELS:
        raise ValueError("自定义像素量需在 0.9216–8.2944 MP 之间。")
    # Approximate the requested area on the even-pixel grid, preferring the target aspect.
    best = None
    for w in range(240,11521,2):
        lo=max(240,2*math.ceil(921600/(2*w)),2*math.ceil(w/32))
        hi=min(11520,2*(MAX_PIXELS//(2*w)),w*16)
        if lo>hi: continue
        for target in (area/w,w/aspect):
            h=min(hi,max(lo,2*round(target/2)))
            score=abs(math.log(w*h/area))+4*abs(math.log(w/h/aspect))
            candidate=(score,w,h)
            if best is None or candidate<best:best=candidate
    if best is None: raise ValueError("未找到可用尺寸。")
    return best[1:]

def resize(image,w,h):
    if image.shape[1:3]==(h,w):return image
    return F.interpolate(image.movedim(-1,1).float(),size=(h,w),mode="bicubic",
                         align_corners=False,antialias=True).movedim(1,-1).clamp(0,1).contiguous()

class TriRegionCanvas:
    CATEGORY="image/TriRegion"
    FUNCTION="build"
    RETURN_TYPES=("TRI_CANVAS","IMAGE","INT","INT","STRING","STRING")
    RETURN_NAMES=("plan","canvas","width","height","prompt","report")
    @classmethod
    def INPUT_TYPES(cls):
        return {"required":{
            "image":("IMAGE",),"render":("FK_MODE",),
            "operation":([LOCAL,DIRECT,FULL,EXPAND],),
            "preview_size":(SIZES,{"default":"1 MP"}),
            "final_size":(SIZES,{"default":"4 MP"}),
            "custom_mp":("FLOAT",{"default":3.0,"min":0.9216,"max":8.2944,"step":0.0001,"round":0.0001}),
            "expand_ratio":(RATIOS,),
            "width":("INT",{"default":2560,"min":1,"max":11520}),
            "height":("INT",{"default":1080,"min":1,"max":11520}),
            "anchor":(["居中","靠左","靠右","靠上","靠下"],),
            "preserve_center":("BOOLEAN",{"default":False}),
            "instruction":("STRING",{"default":"","multiline":True,"dynamicPrompts":False})},
            "optional":{
                "prompt_mode":([DEFAULT,APPEND,CUSTOM],{"default":APPEND}),
                "full_template":("STRING",{"default":FULL_TEMPLATE,"multiline":True,"dynamicPrompts":False}),
                "expand_template":("STRING",{"default":EXPAND_TEMPLATE,"multiline":True,"dynamicPrompts":False}),
            }}

    def build(self,image,render,operation,preview_size,final_size,custom_mp,
              expand_ratio,width,height,anchor,preserve_center,instruction,
              prompt_mode=APPEND,full_template=FULL_TEMPLATE,expand_template=EXPAND_TEMPLATE):
        if image.ndim!=4 or image.shape[0]!=1 or image.shape[-1]!=3:
            raise ValueError("请连接循环入口的单张 RGB 底图。")
        if render not in (DEBUG,"预览","正式") or operation not in (LOCAL,DIRECT,FULL,EXPAND):
            raise ValueError("无法识别渲染或工作模式。")
        sh,sw=image.shape[1:3]
        plan={"op":operation,"render":render,"preserve":False}
        canvas=image
        w,h=sw,sh
        prompt=""
        note="由局部送图节点控制" if operation==LOCAL else "原始尺寸，跳过 API"
        if operation in (FULL,EXPAND):
            aspect=sw/sh
            if operation==EXPAND:
                if expand_ratio=="自定义比例":aspect=width/height
                else:
                    a,b=map(int,expand_ratio.split(":"))
                    aspect=a/b
            # Debug shows an offline preview of the final canvas, without generation.
            choice=preview_size if render=="预览" else final_size
            w,h=target_size(aspect,choice,custom_mp,width,height)
            if operation==FULL:
                if abs((w/h)/(sw/sh)-1)>.005:
                    raise ValueError("整图高清需保持原比例。改变比例请改选扩图高清。")
                canvas=resize(image,w,h)
            else:
                k=min(w/sw,h/sh)
                iw,ih=max(1,round(sw*k)),max(1,round(sh*k))
                if max(w-iw,h-ih)<=2:
                    raise ValueError("目标比例与底图相同，扩图请换一个比例；只增强细节请选择整图高清。")
                x={"靠左":0,"靠右":w-iw}.get(anchor,(w-iw)//2)
                y={"靠上":0,"靠下":h-ih}.get(anchor,(h-ih)//2)
                canvas=image.new_ones((1,h,w,3))
                canvas[:,y:y+ih,x:x+iw]=resize(image,iw,ih)
                plan.update(rect=(x,y,iw,ih),preserve=preserve_center)
            prompt=compose_prompt(operation,prompt_mode,instruction,full_template,expand_template,plan,w,h)
            note=("仅看正式画布，未调用 API" if render==DEBUG else choice+" · 单图送入 Seedream")
        plan["size"]=[h,w]
        report=f"{operation} · {w}×{h} · {w*h/1e6:.3f} MP · {note}"
        return {"ui":{"tri_report":[report],"tri_prompt":[prompt],"tri_mode":[operation,render]},"result":(plan,canvas,w,h,prompt,report)}

class TriRegionCanvasResult:
    CATEGORY="image/TriRegion"
    RETURN_TYPES=("IMAGE",)
    FUNCTION="choose"
    @classmethod
    def INPUT_TYPES(cls):
        return {"required":{"plan":("TRI_CANVAS",),"canvas":("IMAGE",),
            "local_result":("IMAGE",{"lazy":True}),"seedream_result":("IMAGE",{"lazy":True})}}

    @staticmethod
    def branch(plan):
        if plan["op"]==LOCAL:return "local_result"
        if plan["op"]==DIRECT or plan["render"]==DEBUG:return None
        return "seedream_result"

    def check_lazy_status(self,plan,canvas,**kw):
        key=self.branch(plan)
        return [key] if key and kw.get(key) is None else []

    def choose(self,plan,canvas,**kw):
        key=self.branch(plan)
        if key is None:return (canvas,)
        result=kw[key]
        if key=="local_result":return (result,)
        h,w=plan["size"]
        rh,rw=result.shape[1:3]
        if result.shape[0]!=1 or result.shape[-1]<3 or abs(rw*h/(rh*w)-1)>.005:
            raise ValueError("Seedream 回图比例与目标画布不符，请检查 Custom 尺寸。")
        result=resize(result[...,:3],w,h)
        if plan["preserve"]:
            x,y,iw,ih=plan["rect"]
            result=result.clone()
            result[:,y:y+ih,x:x+iw]=canvas[:,y:y+ih,x:x+iw].to(result)
        return (result,)

class TriRegionBranchColor(TriRegionColor):
    # The graph's lazy selector is the only consumer outside the local branch.
    OUTPUT_NODE=False
