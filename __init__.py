from .regions import TriRegionEditor, TriRegionFeather, TriRegionPaste
from .review import install
from .skin import TriRegionColor, TriRegionSkinMatch

install()

WEB_DIRECTORY = "./web"
NODE_CLASS_MAPPINGS = {
    "TriRegionSkinMatch": TriRegionSkinMatch,
    "TriRegionColor": TriRegionColor,
    "TriRegionEditor": TriRegionEditor,
    "TriRegionPaste": TriRegionPaste,
    "TriRegionFeather": TriRegionFeather,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "TriRegionColor": "独立调色 · TriRegion Color",
    "TriRegionSkinMatch": "肤色匹配与贴回 · TriRegion Skin Match",
    "TriRegionFeather": "三区域羽化调试 · TriRegion Feather",
    "TriRegionEditor": "三区域编辑器 · TriRegion",
    "TriRegionPaste": "三区域贴回 · TriRegion Paste",
}
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]

from .rounds import TriRegionRoundInput, TriRegionRoundResult, TriRegionUpscalePlaceholder
for cls, label in (
    (TriRegionRoundInput,"循环编辑 · 底图与历史"),
    (TriRegionRoundResult,"循环编辑 · 本轮结果"),
    (TriRegionUpscalePlaceholder,"超分占位 · 原尺寸透传"),
):
    NODE_CLASS_MAPPINGS[cls.__name__]=cls
    NODE_DISPLAY_NAME_MAPPINGS[cls.__name__]=label

from .regions import TriRegionExternalEditor
from .rounds import TriRegionRoundCompare
NODE_CLASS_MAPPINGS.update(TriRegionExternalEditor=TriRegionExternalEditor,
                           TriRegionRoundCompare=TriRegionRoundCompare)
NODE_DISPLAY_NAME_MAPPINGS.update(TriRegionExternalEditor="三区域编辑器 · 仅外接图片",
                                  TriRegionRoundCompare="循环编辑 · 本轮对比")
