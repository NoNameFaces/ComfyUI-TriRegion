"""Run directly with ComfyUI's Python. The preview file writer is stubbed."""

import base64
import importlib.util
import io
import json
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import torch
from PIL import Image

root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("tri_test", root / "__init__.py")
pkg = importlib.util.module_from_spec(spec)
sys.modules["tri_test"] = pkg
spec.loader.exec_module(pkg)
s = pkg.skin


class PreviewImage:
    def save_images(self, images):
        assert (
            images.ndim == 4 and images.shape[-1] == 3 and torch.isfinite(images).all()
        )
        return {"ui": {"images": [{} for _ in images]}}


class SkinTest(unittest.TestCase):
    def setUp(self):
        self.node = s.TriRegionSkinMatch()
        self.orig = torch.tensor([231, 197, 187]).float().expand(1, 64, 80, 3) / 255
        self.gen = torch.tensor([231, 197, 149]).float().expand(1, 64, 80, 3) / 255
        self.mask = torch.zeros((1, 64, 80))
        self.mask[:, 8:56, 14:66] = 1
        self.mask[:, 20:24, 21:37] = 0
        mock = patch.dict(
            sys.modules, {"nodes": types.SimpleNamespace(PreviewImage=PreviewImage)}
        )
        mock.start()
        self.addCleanup(mock.stop)

    def run_node(self, **kw):
        return self.node.match(
            **dict(
                {
                    "edited_image": self.gen,
                    "original": self.orig,
                    "mask": self.mask,
                    "feather_px": 0,
                },
                **kw,
            )
        )["result"]

    def test_lab(self):
        x = np.random.default_rng(4).random((631, 3), dtype=np.float32)
        self.assertLess(np.max(np.abs(s.rgb(s.lab(x)) - x)), 0.00002)
        np.testing.assert_allclose(
            s.lab(np.array([[1, 0, 0]], np.float32)), [[53.24, 80.09, 67.2]], atol=0.03
        )

    def test_yellow(self):
        out, mask, note = self.run_node(strength=1)
        self.assertTrue(torch.equal(out[self.mask == 0], self.orig[self.mask == 0]))
        self.assertTrue(torch.equal(mask, self.mask))
        actual = s.lab(out[0, 30, 30].numpy())
        ref = s.lab(self.orig[0, 30, 30].numpy())
        inp = s.lab(self.gen[0, 30, 30].numpy())
        self.assertGreater(inp[2] - ref[2], 10)
        self.assertAlmostEqual(actual[0], inp[0], places=3)
        np.testing.assert_allclose(actual[1:], ref[1:], atol=0.0002)
        self.assertIn("Δb -", note)

    def test_texture(self):
        noise = torch.linspace(-0.04, 0.04, 80)[None, None, :, None]
        out, _, _ = self.run_node(edited_image=self.gen + noise)
        before = s.lab((self.gen + noise).numpy())[self.mask.numpy() > 0, 0]
        after = s.lab(out.numpy())[self.mask.numpy() > 0, 0]
        np.testing.assert_allclose(before, after, atol=0.001)

    def test_protect(self):
        g = self.gen.clone()
        g[0, 30, 30] = torch.tensor([0.08, 0.16, 0.9])
        out, w, _ = self.run_node(edited_image=g, scope=s.SKIN)
        self.assertEqual(w[0, 30, 30].item(), 0)
        self.assertTrue(torch.allclose(out[0, 30, 30], g[0, 30, 30]))

    def test_manual(self):
        boxes = json.dumps(
            {"ref": [0.1, 0.1, 0.3, 0.4], "target": [0.3, 0.4, 0.6, 0.6]}
        )
        out, _, note = self.run_node(samples=boxes, strength=0, b_shift=-4)
        self.assertIn("原图框选", note)
        d = s.lab(out[0, 30, 30].numpy()) - s.lab(self.gen[0, 30, 30].numpy())
        np.testing.assert_allclose(d, [0, 0, -4], atol=0.001)
        with self.assertRaises(ValueError):
            self.run_node(samples='{"target":[0,0,3,1]}')

    def test_ring_and_empty_reference(self):
        orig = self.orig.clone()
        orig[self.mask > 0] = 1
        out, _, note = self.run_node(original=orig, scope=s.SKIN)
        self.assertIn("周围", note)
        self.assertGreater(out[0, 30, 30, 2], self.gen[0, 30, 30, 2])
        out, _, note = self.run_node(original=torch.ones_like(orig), scope=s.SKIN)
        self.assertIn("不足", note)
        self.assertTrue(torch.allclose(out[self.mask > 0], self.gen[self.mask > 0]))

    def test_batch_and_soft_mask(self):
        out, w, _ = self.run_node(
            edited_image=self.gen.repeat(2, 1, 1, 1), mask=self.mask * 0.5, strength=0
        )
        torch.testing.assert_close(
            out[1, 30, 30], (self.orig[0, 30, 30] + self.gen[0, 30, 30]) / 2
        )
        self.assertTrue(torch.equal(out[0], out[1]))
        self.assertEqual(w[1, 30, 30], 0.5)

    def test_stitch_and_padding(self):
        base = Image.fromarray((self.orig[0] * 255).round().byte().numpy())
        zone = self.mask[0, 4:60, 10:70].numpy().astype(bool)
        st = {
            "base": base,
            "box": (10, 4, 70, 60),
            "edit": zone,
            "pad": (17, 15, 35, 31),
            "color": (0, 0, 0),
        }
        edited = torch.ones(2, 91, 91, 3)
        edited[:, 17:73, 15:75] = self.gen[:, 4:60, 10:70]
        out, _, _ = self.node.match(
            edited, stitch=st, feather_px=0, strength=1, lightness=1
        )["result"]
        torch.testing.assert_close(out[1], self.orig[0], atol=0.00002, rtol=0)
        st["alpha"] = s.feather_alpha(zone, 8)
        out, _, _ = self.node.match(edited, stitch=st, feather_px=40, strength=0)[
            "result"
        ]
        (expected,) = pkg.TriRegionPaste().paste(st, edited, 0)
        torch.testing.assert_close(out, expected)
        with self.assertRaises(ValueError):
            self.node.match(edited[:, :, :50], stitch=st)

    def selection(self, area, **state):
        img = Image.new("RGBA", (area.shape[1], area.shape[0]))
        img.putalpha(Image.fromarray(area.astype(np.uint8) * 255))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        state["selection"] = (
            "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
        )
        return json.dumps(state)

    def test_default_inherits_all_colors(self):
        self.assertEqual(self.node.INPUT_TYPES()["required"]["scope"][0][0], s.ALL)
        blue = self.gen.clone()
        blue[0, 26:34, 26:34] = torch.tensor([0.09, 0.12, 0.8])
        out, w, _ = self.run_node(edited_image=blue, strength=0, b_shift=-3)
        self.assertTrue(torch.equal(w, self.mask))
        self.assertFalse(torch.allclose(out[0, 30, 30], blue[0, 30, 30]))

    def test_restrict_preserves_paste_and_holes(self):
        area = np.ones((64, 80), bool)
        area[:, 40:] = False
        area[28:32, 25:33] = False
        state = self.selection(area)
        out, w, _ = self.run_node(samples=state, b_shift=-2, feather_px=6)
        full, full_w, _ = self.run_node(b_shift=-2, feather_px=6)
        pasted, _, _ = self.run_node(strength=0, feather_px=6)
        sel = torch.from_numpy(area)[None] & (self.mask > 0)
        self.assertTrue(torch.equal(out[sel], full[sel]))
        self.assertTrue(torch.equal(out[~sel], pasted[~sel]))
        self.assertTrue(torch.equal(w, full_w * sel))
        self.assertTrue(torch.equal(out[self.mask == 0], self.orig[self.mask == 0]))
        self.assertTrue(torch.allclose(out[0, 30, 50], self.gen[0, 30, 50]))

    def test_empty_only_pastes(self):
        samples = self.selection(np.zeros((64, 80), bool))
        out, w, note = self.run_node(samples=samples, b_shift=10)
        self.assertIn("仅贴回", note)
        self.assertFalse(w.any())
        torch.testing.assert_close(out[self.mask > 0], self.gen[self.mask > 0])

    def test_batch_key_and_new_geometry(self):
        key = s.region_key(self.mask[0].numpy() > 0, 0, 0)
        area = np.zeros((64, 80), bool)
        area[:, :40] = True
        samples = self.selection(area, region=key)
        masks = self.mask.repeat(2, 1, 1)
        masks[1, 15, 15] = 0
        _, w, note = self.run_node(
            edited_image=self.gen.repeat(2, 1, 1, 1), mask=masks, samples=samples
        )
        self.assertTrue(torch.equal(w[0], self.mask[0] * torch.from_numpy(area)))
        self.assertTrue(torch.equal(w[1], masks[1]))
        self.assertIn("已变化", note)

    def test_stitch_selection_offset_and_existing_alpha(self):
        base = Image.new("RGB", (580, 440), (231, 197, 187))
        keep = np.zeros((100, 140), bool)
        keep[10:90, 15:125] = True
        alpha = s.feather_alpha(keep, 7)
        st = {
            "base": base,
            "box": (230, 150, 370, 250),
            "edit": keep,
            "alpha": alpha,
            "pad": (6, 12, 12, 24),
        }
        patch = self.gen[0, 0, 0].expand(1, 112, 164, 3)
        m = np.zeros((440, 580), bool)
        m[150:250, 230:370] = keep
        x, y, r, b = s.focus(m)
        area = np.zeros((b - y, r - x), bool)
        area[:, : 300 - x] = True
        out, w, _ = self.node.match(patch, stitch=st, samples=self.selection(area))[
            "result"
        ]
        (expected,) = pkg.TriRegionPaste().paste(st, patch)
        torch.testing.assert_close(out[:, :, 300:], expected[:, :, 300:])
        torch.testing.assert_close(
            w[0, 150:250, 230:300], torch.from_numpy(alpha[:, :70])
        )
        self.assertFalse(w[:, :, 300:].any())
        self.assertFalse(torch.allclose(out[0, 190, 270], expected[0, 190, 270]))

    def test_preview_keeps_original_weight_for_reselection(self):
        keep = self.mask[0].numpy() > 0
        _, w, pack = s.adjust(
            self.orig[0].numpy(),
            self.gen[0].numpy(),
            self.mask[0].numpy(),
            keep,
            np.zeros(3),
            False,
            True,
            np.zeros_like(keep),
        )
        self.assertFalse(w.any())
        self.assertTrue(torch.equal(pack[2, :, :, 1], self.mask[0]))
        self.assertTrue(torch.equal(pack[2, :, :, 2], self.mask[0]))

    def test_invalid_area(self):
        for state in ('{"selection":"bad"}', self.selection(np.ones((32, 40), bool))):
            with self.assertRaises(ValueError):
                self.run_node(samples=state)

    def test_color_single_image_and_custom_mask(self):
        node = s.TriRegionColor()
        res = node.execute(self.gen, review=s.gate.AUTO)
        self.assertTrue(torch.equal(res["result"][0], self.gen))
        self.assertFalse(res["ui"]["tri_skin"][0]["masked"])
        selection = np.zeros((64, 80), bool)
        selection[0:10, :8] = True
        out, w, _ = node.execute(
            self.gen, review=s.gate.AUTO, samples=self.selection(selection), b_shift=-6
        )["result"]
        self.assertTrue(torch.equal(w[0], torch.from_numpy(selection).float()))
        self.assertGreater(out[0, 2, 2, 2], self.gen[0, 2, 2, 2])
        self.assertTrue(torch.equal(out[w == 0], self.gen[w == 0]))

    def test_reference_does_not_replace_unmasked_pixels(self):
        node = s.TriRegionColor()
        ref = self.orig[:, :28, :30]
        out, w, _ = node.execute(
            self.gen,
            reference=ref,
            mask=self.mask,
            review=s.gate.AUTO,
            strength=1,
            lightness=1,
        )["result"]
        self.assertTrue(torch.equal(w, self.mask))
        self.assertTrue(torch.equal(out[w == 0], self.gen[w == 0]))
        torch.testing.assert_close(out[w > 0], self.orig[w > 0], atol=1e-5, rtol=0)
        with self.assertRaises(ValueError):
            node.execute(self.gen, mask=self.mask[:, :10], review=s.gate.AUTO)
        unmodified, w, _ = node.execute(
            self.gen, mask=self.mask * 0, review=s.gate.AUTO, L_shift=10
        )["result"]
        self.assertTrue(torch.equal(unmodified, self.gen))
        self.assertFalse(w.any())

    def test_pause_once_for_batch_and_skip(self):
        node = s.TriRegionColor()
        imgs = self.gen.repeat(2, 1, 1, 1)
        confirm = {
            "action": "apply",
            "samples": "",
            "L_shift": 0,
            "b_shift": -5,
            "a_shift": 0,
            "strength": 0,
            "lightness": 0,
        }
        with patch.object(s.gate, "wait_for_edit", return_value=confirm) as wait:
            out, _, _ = node.execute(imgs, unique_id="14")["result"]
            self.assertEqual(wait.call_count, 1)
            self.assertEqual(wait.call_args[0][0]["batch"], 2)
            self.assertGreater(out[1, 6, 8, 2], imgs[1, 6, 8, 2])
            torch.testing.assert_close(out[0], out[1])
        with patch.object(s.gate, "wait_for_edit", return_value={"action": "skip"}):
            out, _, _ = node.execute(imgs, L_shift=18, reference=self.orig)["result"]
            self.assertTrue(torch.equal(imgs, out))
        self.assertTrue(np.isnan(node.IS_CHANGED(review=s.gate.WAIT)))
        self.assertFalse(node.IS_CHANGED(review=s.gate.AUTO))
        self.assertFalse(self.node.IS_CHANGED())

    def test_gate_one_shot_and_validation(self):
        import threading

        item = {"done": threading.Event(), "ready": False}
        with patch.dict(s.gate._pending, {"one": item}):
            self.assertFalse(s.gate.resolve("old", {"action": "cancel"}))
            self.assertTrue(s.gate.resolve("one", {"action": "ready"}))
            self.assertFalse(item["done"].is_set())
            with self.assertRaises(ValueError):
                s.gate.resolve("one", {"action": "apply", "strength": 2})
            self.assertTrue(s.gate.resolve("one", {"action": "skip"}))
            self.assertFalse(s.gate.resolve("one", {"action": "cancel"}))
            self.assertEqual(item["reply"]["action"], "skip")

    def test_invalid(self):
        for kwargs in (
            {"mask": None},
            {"mask": self.mask[:, :, :15]},
            {"mask": 0 * self.mask},
        ):
            with self.assertRaises(ValueError):
                self.run_node(**kwargs)


if __name__ == "__main__":
    unittest.main()
