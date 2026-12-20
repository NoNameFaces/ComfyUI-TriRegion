from .regions import TriRegionEditor, TriRegionPaste

WEB_DIRECTORY = "./web"
NODE_CLASS_MAPPINGS = {
    "TriRegionEditor": TriRegionEditor,
    "TriRegionPaste": TriRegionPaste,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "TriRegionEditor": "三区域编辑器 · TriRegion",
    "TriRegionPaste": "三区域贴回 · TriRegion Paste",
}
__all__ = ["WEB_DIRECTORY", "NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"]
