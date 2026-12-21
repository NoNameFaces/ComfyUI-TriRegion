"""Run with ComfyUI's Python inside the plugin directory."""
import base64
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import regions as r


def png(mask):
    im = Image.new('RGBA', (mask.shape[1], mask.shape[0]))
    im.putalpha(Image.fromarray(mask.astype(np.uint8) * 255))
    data = io.BytesIO()
    im.save(data, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(data.getvalue()).decode()


class RegionTest(unittest.TestCase):
    def setUp(self):
        self.base = np.random.default_rng(1).integers(0, 255, (60, 80, 3), dtype=np.uint8)
        self.ctx = np.zeros((60, 80), bool)
        self.ctx[12:42, 22:57] = True
        self.edit = np.zeros_like(self.ctx)
        self.edit[15:35, 33:68] = True
        self.obj = dict(v=1, size=[80, 60], name='a.png', box=[10, 5, 70, 55],
                        context=png(self.ctx), edit=png(self.edit))
        self.expected = self.ctx & self.edit

    def prepare(self, mode=r.DUAL):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'a.png'
            Image.fromarray(self.base).save(path)
            with patch.object(r, 'image_path', return_value=path):
                return r.TriRegionEditor().prepare('a.png', mode, '测试', json.dumps(self.obj))

    def test_crop_and_guide(self):
        crop, guide, edit, ctx, text, plan, width, height = self.prepare()[:8]
        self.assertEqual((width, height), (60, 50))
        self.assertTrue(np.array_equal(crop[0].numpy(), self.base[5:55, 10:70].astype(np.float32)/255))
        self.assertTrue(torch.equal(crop[ctx == 0], guide[ctx == 0]))
        self.assertTrue(torch.all(edit <= ctx))
        self.assertTrue(torch.any(guide != crop))
        self.assertTrue(np.array_equal(plan['edit'], self.expected[5:55, 10:70]))
        self.assertIn('图二', text)
        self.assertIn('%', self.prepare(r.SINGLE)[4])
        self.assertEqual('测试', self.prepare(r.RAW)[4])

    def test_full_original_and_red_mask(self):
        self.obj.update(v=3, blue=png(self.ctx), square=True, canvas=[117,90], fill="#FF0099")
        data = self.prepare()
        self.assertEqual(r.TriRegionEditor.RETURN_NAMES[8:],("original_image","full_edit_mask"))
        self.assertTrue(torch.equal(data[8][0], torch.from_numpy(self.base).float()/255))
        self.assertTrue(np.array_equal(data[9][0].numpy(), self.expected))
        self.assertEqual(data[0].shape[1:3], (117,117))
        self.assertEqual(data[8].shape[1:3], (60,80))

    def test_stitch(self):
        plan = self.prepare()[5]
        src = torch.from_numpy(self.base).float() / 255.
        batch = torch.zeros(2, 100, 120, 4)
        batch[1] = 1.
        for feather in (0, 4):
            out, = r.TriRegionPaste().paste(plan, batch, feather)
            for i in range(2):
                self.assertTrue(torch.equal(out[i][~self.expected], src[~self.expected]))
                self.assertAlmostEqual(float(out[i, 23, 44, 0]), i, places=5)
        with self.assertRaises(ValueError):
            r.TriRegionPaste().paste(plan, batch[:, :50])
        out, = r.TriRegionPaste().paste(plan, batch[:, :50], 0, '允许拉伸')
        self.assertEqual(tuple(out.shape), (2, 60, 80, 3))

    def test_irregular_tight_bounds_and_holes(self):
        blue = np.zeros_like(self.ctx)
        blue[3:40, 5:44] = True
        blue[30:43, 51:71] = True
        blue[19:25, 36:40] = False
        # Include two islands and a hole. The cached v1 box is deliberately stale.
        self.obj.update(v=2, blue=png(blue))
        crop, guide, edit, ctx, text, plan, width, height = self.prepare()[:8]
        self.assertEqual(plan['box'], (5, 3, 71, 43))
        self.assertEqual((width, height), (66, 40))
        self.assertIs(type(width), int)
        self.assertIs(type(height), int)
        local = blue[3:43, 5:71]
        for image in (crop, guide):
            self.assertTrue(torch.all(image[0][~local] == 1))
        self.assertTrue(np.array_equal(crop[0][local].numpy(),
                                       self.base[blue].astype(np.float32)/255))
        self.assertTrue(np.array_equal(ctx[0], (blue & self.ctx)[3:43, 5:71]))
        self.assertTrue(np.array_equal(edit[0], (blue & self.expected)[3:43, 5:71]))
        self.assertIn("纯白", text)
        self.assertTrue(np.array_equal(plan["edit"], edit[0]))
        out, = r.TriRegionPaste().paste(plan, torch.zeros_like(crop))
        changed = self.expected & blue
        self.assertTrue(torch.equal(out[0][~changed], torch.from_numpy(self.base[~changed]).float()/255))
        self.assertTrue(torch.all(out[0][changed] == 0))

    def test_square_padding_no_shift(self):
        for box in [(6, 9, 70, 52), (24, 1, 51, 59)]:
            with self.subTest(box=box):
                x, y, rgt, b = box
                blue = np.zeros_like(self.ctx)
                blue[y:b, x:rgt] = True
                blue[22:25, 41:47] = False
                self.obj.update(v=2, blue=png(blue), square=True)
                crop, guide, edit, ctx, text, plan, width, height = self.prepare(r.SINGLE)[:8]
                w, h = rgt-x, b-y
                d = max(w, h)
                self.assertEqual((width, height), (d, d))
                top, left = (d-h)//2, (d-w)//2
                mask = np.zeros((d, d), bool)
                mask[top:top+h, left:left+w] = blue[y:b, x:rgt]
                self.assertEqual(tuple(crop.shape), (1, d, d, 3))
                self.assertTrue(torch.all(crop[0][~mask] == 1))
                self.assertTrue(torch.all(guide[0][~mask] == 1))
                self.assertFalse(ctx[0][~mask].any())
                self.assertFalse(edit[0][~mask].any())
                self.assertIn(r.bounds(edit[0].numpy()), text)
                result, = r.TriRegionPaste().paste(plan, 1-crop)
                target = torch.from_numpy(self.base).float()/255
                changed = self.expected & blue
                target[changed] = 1-target[changed]
                self.assertTrue(torch.equal(result[0], target))

    def test_invalid_blue_is_never_sent(self):
        self.obj.update(v=2)
        for blue in (None, png(np.zeros_like(self.ctx)), png(~self.ctx)):
            self.obj.update(blue=blue)
            with self.assertRaises(ValueError):
                self.prepare()

    def test_output_order(self):
        self.assertEqual(r.TriRegionEditor.RETURN_NAMES[5:8], ("stitch", "api_width", "api_height"))
        self.assertEqual(r.TriRegionEditor.RETURN_TYPES[5:8], ("TRIREGION", "INT", "INT"))
        self.assertEqual(len(self.prepare()), len(r.TriRegionEditor.RETURN_TYPES))

    def test_input_alias_and_errors(self):
        self.obj["name"] = r"folder\a.png [input]"
        r.read_regions(json.dumps(self.obj), "folder/a.png", (80, 60))
        for update, reason in [({"v": 4}, "版本"), ({"name": "new/a.png"}, "文件"),
                               ({"size": [80, 61]}, "尺寸")]:
            with self.assertRaisesRegex(ValueError, reason):
                r.read_regions(json.dumps({**self.obj, **update}), "folder/a.png", (80, 60))

    def test_canvas_and_fill(self):
        blue = np.zeros_like(self.ctx)
        blue[5:55, 10:70] = True
        blue[25:27, 37:39] = False
        self.obj.update(v=3, blue=png(blue), canvas=[105, 93], fill="#0AC0FF")
        im, guide, mask, ctx, text, plan, w, h = self.prepare()[:8]
        self.assertEqual((w, h), (105, 93))
        self.assertEqual(plan["pad"], (21, 22, 43, 45))
        expected = np.full((93, 105, 3), 255, np.uint8)
        local = self.base.copy()
        local[~blue] = 255
        local[blue & self.expected] = (10, 192, 255)
        expected[21:71, 22:82] = local[5:55, 10:70]
        self.assertTrue(torch.equal(im[0], torch.from_numpy(expected).float()/255))
        self.assertIn("占位", text)
        self.assertTrue(torch.equal(guide[ctx == 0], im[ctx == 0]))
        self.assertTrue(np.array_equal(np.array(plan["base"]), self.base))
        self.assertTrue(np.array_equal(mask[0, 21:71, 22:82], (blue & self.expected)[5:55, 10:70]))
        restored, = r.TriRegionPaste().paste(plan, 1-im)
        dest = torch.from_numpy(self.base).float()/255
        dest[blue & self.expected] = 1 - torch.tensor([10, 192, 255]).float()/255
        self.assertTrue(torch.equal(restored[0], dest))

    def test_canvas_clamp_and_validation(self):
        self.obj.update(v=3, blue=png(np.ones_like(self.ctx)), canvas=[12, 99])
        self.assertEqual(self.prepare()[6:8], (80, 99))
        self.obj.update(square=True)
        self.assertEqual(self.prepare()[6:8], (99, 99))
        for target in ([8000,8000], [0,1], [1.1,2], [-3,10], [20], "bad"):
            self.obj.update(canvas=target)
            with self.assertRaises(ValueError):
                self.prepare()
        self.obj.update(canvas=None, fill="blue")
        with self.assertRaises(ValueError):
            self.prepare()

    def test_feather_distance(self):
        keep = np.ones((65, 67), dtype=bool)
        keep[30:34, 30:34] = False
        for curve in ("平滑", "线性", "余弦"):
            a = r.feather_alpha(keep, 8, curve)
            self.assertEqual(a[30, 30], 0)
            self.assertGreater(a[30, 29], 0)
            self.assertAlmostEqual(a[30, 29], a[0, 24])
            self.assertTrue((np.diff(a[:9, 24]) > 0).all())
            self.assertEqual(a[9, 24], 1)
            self.assertTrue(np.all(a[~keep] == 0))
        self.assertEqual(r.feather_alpha(keep[:1], 128).max(), 1)

    def test_feather_preview_and_stitch_agree(self):
        from types import SimpleNamespace
        previews = []
        def ui(images):
            previews.append(images)
            return {"ui": {"images": []}}
        fake_nodes = SimpleNamespace(PreviewImage=lambda: SimpleNamespace(save_images=ui))
        crop, *_, plan, width, height = self.prepare()[:8]
        src = torch.from_numpy(self.base).float()/255
        with patch.dict(sys.modules, {"nodes": fake_nodes}):
            for view in ("左硬边 · 右羽化", "局部效果", "局部遮罩", "整图效果"):
                debug = r.TriRegionFeather().preview(plan, 6, "线性", view, 1-crop)
                tuned, preview, mask = debug["result"]
                actual, = r.TriRegionPaste().paste(tuned, 1-crop, 0)
                self.assertTrue(torch.equal(actual, preview))
                self.assertTrue(torch.equal(preview[0, ~self.expected], src[~self.expected]))
                self.assertTrue(torch.all(mask[0, ~self.expected] == 0))
                self.assertTrue(torch.any((mask > 0) & (mask < 1)))
            self.assertNotIn("alpha", plan)
            self.assertEqual(len(previews), 4)
            fake = r.TriRegionFeather().preview(plan)["result"][1]
            self.assertEqual(fake.shape, (1, 60, 80, 3))

    def test_reject_invalid(self):
        for update in ({'box': [-1, 2, 60, 58]}, {'name': 'other.png'},
                       {'edit': png(~self.ctx)}, {'size': [100, 100]}):
            with self.assertRaises(ValueError):
                r.read_regions(json.dumps({**self.obj, **update}), 'a.png', (80, 60))


if __name__ == '__main__':
    unittest.main()
