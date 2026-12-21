import importlib.util,sys,unittest,tempfile,json,types,io,base64
from unittest.mock import patch
from pathlib import Path
import torch
import numpy as np
from PIL import Image

path=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("tri_rounds_test",path/"__init__.py")
pkg=importlib.util.module_from_spec(spec)
sys.modules[spec.name]=pkg
spec.loader.exec_module(pkg)
src=pkg.TriRegionRoundInput()
result=pkg.TriRegionRoundResult()

def make_regions(name,x):
    im=Image.new("RGBA",(88,64))
    im.paste((255,0,0,255),(x,14,x+20,42))
    buf=io.BytesIO()
    im.save(buf,format="PNG")
    data="data:image/png;base64,"+base64.b64encode(buf.getvalue()).decode()
    return json.dumps(dict(v=3,name=name,size=[88,64],blue=data,context=data,edit=data))

class Rounds(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        Image.new("RGB",(88,64),(48,127,191)).save(self.root/"start.png")
        (self.root/"TriRegionRounds").mkdir()
        def write(img):
            Image.fromarray((img[0].numpy()*255).astype("uint8")).save(self.root/"preview.png")
            return {"ui":{"images":[{"filename":"preview.png","type":"temp","subfolder":""}]}}
        repl=patch.dict(sys.modules,folder_paths=types.SimpleNamespace(get_input_directory=lambda:str(self.root),
            get_annotated_filepath=lambda f:self.root/f),nodes=types.SimpleNamespace(PreviewImage=lambda:types.SimpleNamespace(save_images=write)))
        repl.start()
        self.addCleanup(repl.stop)

    def test_two_edits(self):
        name="start.png"
        for j,x in enumerate((10,54)):
            image,meta=src.load(name,True,"19")
            crop,*rest=pkg.TriRegionEditor().prepare("ignored.png","", "",make_regions(name,x),image)
            patch_img=torch.zeros_like(crop)
            patch_img[...,j]=1
            pasted=pkg.TriRegionPaste().paste(rest[4],patch_img,0)[0]
            out=result.collect(pasted,meta)
            self.assertIs(out["result"][0],pasted)
            self.assertIs(pkg.TriRegionUpscalePlaceholder().passthrough(pasted)[0],pasted)
            name="TriRegionRounds/result%d.png"%j
            (self.root/"preview.png").rename(self.root/name)
            self.assertIn(name,src.INPUT_TYPES()["required"]["image"][0])
        image,_=src.load(name,True,"19")
        self.assertEqual(image[0,20,12].tolist(),[1,0,0])
        self.assertEqual(image[0,20,62].tolist(),[0,1,0])
        self.assertEqual((image[0,20,40]*255).round().tolist(),[48,127,191])
        self.assertEqual(Image.open(self.root/"start.png").getpixel((12,20)),(48,127,191))
        with self.assertRaises(ValueError):
            pkg.TriRegionEditor().prepare("start.png","","",make_regions("start.png",10),image)
    def test_disabled(self):
        image,meta=src.load("start.png",False,"19")
        self.assertNotIn("tri_round_png",result.collect(image,meta)["ui"])
        self.assertFalse((self.root/"preview.png").exists())
    def test_mismatched_size(self):
        image,meta=src.load("start.png",True,"19")
        with self.assertRaises(ValueError):result.collect(image[:,:32],meta)
    def test_any_image(self):
        rgb=torch.ones(1,64,88,3)
        with patch.object(pkg.review,'wait_for_edit',return_value={"regions":make_regions("preview.png",10)}):
            got=pkg.TriRegionEditor().prepare("ignored.png","","","",rgb)
        self.assertTrue(torch.equal(got[8],rgb))
        with self.assertRaises(ValueError):
            pkg.TriRegionEditor().prepare("ignored.png","","","",rgb.expand(2,-1,-1,-1))
