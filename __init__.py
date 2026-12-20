from .regions import TriRegionEditor, TriRegionPaste, TriRegionFeather

WEB_DIRECTORY = "./web"
NODE_CLASS_MAPPINGS = {
    "TriRegionEditor": TriRegionEditor,
    "TriRegionPaste": TriRegionPaste,
    "TriRegionFeather": TriRegionFeather,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "TriRegionFeather": "三区域羽化调试 · TriRegion Feather",
    "TriRegionEditor": "三区域编辑器 · TriRegion",
    "TriRegionPaste": "三区域贴回 · TriRegion Paste",
}
__all__ = ["WEB_DIRECTORY", "NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"]
