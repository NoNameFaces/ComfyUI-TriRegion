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
        crop, guide, edit, ctx, text, plan = self.prepare()
        self.assertTrue(np.array_equal(crop[0].numpy(), self.base[5:55, 10:70].astype(np.float32)/255))
        self.assertTrue(torch.equal(crop[ctx == 0], guide[ctx == 0]))
        self.assertTrue(torch.all(edit <= ctx))
        self.assertTrue(torch.any(guide != crop))
        self.assertTrue(np.array_equal(plan['edit'], self.expected[5:55, 10:70]))
        self.assertIn('图二', text)
        self.assertIn('%', self.prepare(r.SINGLE)[4])
        self.assertEqual('测试', self.prepare(r.RAW)[4])

    def test_stitch(self):
        *_, plan = self.prepare()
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

    def test_reject_invalid(self):
        for update in ({'box': [-1, 2, 60, 58]}, {'name': 'other.png'},
                       {'edit': png(~self.ctx)}, {'size': [100, 100]}):
            with self.assertRaises(ValueError):
                r.read_regions(json.dumps({**self.obj, **update}), 'a.png', (80, 60))


if __name__ == '__main__':
    unittest.main()
