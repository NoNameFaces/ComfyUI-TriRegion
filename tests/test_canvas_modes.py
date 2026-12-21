import json
import unittest
from pathlib import Path

import torch
from test_rounds import pkg

c=pkg.canvas_modes
class Modes(unittest.TestCase):
    def setUp(self):
        self.source=torch.rand(1,96,160,3)
        self.build=c.TriRegionCanvas().build
        self.select=c.TriRegionCanvasResult()
        self.args=dict(image=self.source,render="预览",operation=c.EXPAND,
            preview_size="1 MP",final_size="4 MP",custom_mp=2.5,expand_ratio="21:9",width=2560,height=1080,
            anchor="居中",preserve_center=False,instruction="Test")

    def get(self,**kw):
        return self.build(**(self.args|kw))["result"]
    def test_presets(self):
        for ratio in [1,9/16,16/9,21/9,4/3,1/10,10]:
            for mp in (1,2,4):
                w,h=c.target_size(ratio,str(mp)+" MP",2,1,1)
                self.assertTrue(c.valid(w,h))
                self.assertLess(abs(w*h/mp/1e6-1),.015)
                self.assertLess(abs(w/h/ratio-1),.005)
        self.assertEqual(c.target_size(1,"指定宽高",0,2560,1080),(2560,1080))
        self.assertEqual(c.target_size(1,"指定宽高",0,3840,2160),(3840,2160))
        for w,h in [(3840,2160),(2160,3840),(2880,2880)]:
            self.assertEqual(c.target_size(w/h,c.UHD,0,0,0),(w,h))
            self.assertEqual(c.target_size(w/h,"自定义 MP",8.2944,0,0),(w,h))
        self.assertRaises(ValueError,c.target_size,1,"指定宽高",0,3842,2160)
        self.assertRaises(ValueError,c.target_size,1,"指定宽高",0,1279,720)
    def test_prompts(self):
        self.assertEqual(self.get(operation=c.FULL)[4],c.FULL_TEMPLATE+"\nTest")
        self.assertEqual(self.get(operation=c.FULL,full_template="base",prompt_mode=c.DEFAULT)[4],"base")
        self.assertEqual(self.get(prompt_mode=c.CUSTOM,instruction="{x}\nTest")[4],"{x}\nTest")
        self.assertRaises(ValueError,self.get,prompt_mode=c.CUSTOM,instruction=" ")
        result=self.get(expand_template="{width}×{height} {x} {y} {iw} {ih} {center}")
        plan,_,w,h,prompt,_=result
        self.assertEqual(prompt,f"{w}×{h} "+" ".join(map(str,plan["rect"]))+" 同时高清修复原图细节。\nTest")
        for op in (c.DIRECT,c.LOCAL):
            self.assertFalse(self.get(operation=op,prompt_mode=c.CUSTOM,instruction="")[4])
    def test_bypass_all_render_levels(self):
        for render in ("仅调试","预览","正式"):
            plan,canvas,*_=self.get(operation=c.DIRECT,render=render)
            self.assertEqual(self.select.check_lazy_status(plan,canvas),[])
            self.assertIs(self.source,self.select.choose(plan,canvas)[0])
            self.assertEqual(pkg.TriRegionRoundCompare().check_lazy_status({},local_plan=plan),[])
    def test_debug(self):
        plan,canvas,w,h,*_=self.get(render=c.DEBUG)
        self.assertEqual(self.select.check_lazy_status(plan,canvas),[])
        self.assertEqual([h,w],plan["size"])
        self.assertTrue(w*h>3900000)
        self.assertTrue(torch.all(canvas[:,0,0]==1))
        result=pkg.TriRegionRoundResult().collect(canvas,{"enabled":True,"size":[96,160]},plan)
        self.assertFalse(result["ui"]["tri_round"][0]["enabled"])
    def test_expand(self):
        plan,image,w,h,*_=self.get(anchor="靠左",preserve_center=True,preview_size="指定宽高")
        self.assertEqual((w,h),(2560,1080))
        x,y,iw,ih=plan["rect"]
        self.assertEqual((x,y,iw,ih),(0,0,1800,1080))
        self.assertTrue(torch.all(image[:,:,1800:]==1))
        self.assertEqual(self.select.check_lazy_status(plan,image),["seedream_result"])
        out=self.select.choose(plan,image,seedream_result=torch.zeros_like(image))[0]
        self.assertTrue(torch.equal(out[:,:,:1800],image[:,:,:1800]))
        self.assertTrue(torch.all(out[:,:,1800:]==0))
        self.assertRaises(ValueError,self.select.choose,plan,image,seedream_result=self.source)
        plan,image,*_=self.get(anchor="靠下",expand_ratio="9:16")
        self.assertGreater(plan['rect'][1],0)
        self.assertFalse(plan['preserve'])
    def test_full(self):
        plan,canvas,w,h,*_=self.get(operation=c.FULL,preview_size="自定义 MP")
        self.assertLess(abs(w*h-2500000),12000)
        self.assertEqual(self.select.check_lazy_status(plan,canvas),["seedream_result"])
        self.assertRaises(ValueError,self.get,operation=c.FULL,preview_size="指定宽高")
    def test_local(self):
        plan,canvas,*_=self.get(operation=c.LOCAL)
        self.assertEqual(self.select.check_lazy_status(plan,canvas),["local_result"])
        self.assertFalse(pkg.TriRegionBranchColor.OUTPUT_NODE)
        self.assertTrue(pkg.TriRegionColor.OUTPUT_NODE)
        self.assertEqual(pkg.TriRegionRoundCompare().check_lazy_status({},local_plan=plan),["before","after"])

    def test_chosen_api_paths(self):
        graph=json.loads((Path(__file__).resolve().parents[1]/"examples/TriRegion-Seedream-Canvas.json").read_text())
        nodes={n['id']:n for n in graph['nodes']}
        edges={e[0]:e for e in graph['links']}
        roots=[5]
        for n in nodes.values():
            cls=pkg.NODE_CLASS_MAPPINGS.get(n['type'])
            if cls and getattr(cls,"OUTPUT_NODE",False):roots.append(n['id'])
        for op in (c.LOCAL,c.DIRECT,c.EXPAND,c.FULL):
            for render in ("仅调试","预览","正式"):
                plan={"op":op,"render":render}
                used=set()
                def visit(i):
                    if i in used:return
                    used.add(i)
                    for a in nodes[i]['inputs']:
                        key=a['name']
                        if i==25 and key.endswith('_result') and key!=self.select.branch(plan):continue
                        if i==16 and key!=('original' if render==c.DEBUG else 'api_result') and key!='mode':continue
                        if i==13 and key in ('before','after') and key not in pkg.TriRegionRoundCompare().check_lazy_status({},local_plan=plan):continue
                        if a['link']: visit(edges[a['link']][1])
                for i in roots: visit(i)
                wanted=set() if (op==c.DIRECT or render==c.DEBUG) else {1 if op==c.LOCAL else 24}
                self.assertEqual(used&{1,24},wanted)
                self.assertEqual(2 in used,op==c.LOCAL)
                self.assertEqual(18 in used,op==c.LOCAL)
