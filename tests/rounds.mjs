import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const path=new URL('../web/tri.js',import.meta.url);
const script=readFileSync(path,'utf8');
const controls=script.slice(script.indexOf('const triWidget='),script.indexOf('const externalJobs='));
let calls=0;
const api={async fetchApi(url,opt){
 if(url.startsWith('/view?'))return {ok:true,blob:async()=>new Blob(['x'],{type:'image/png'})};
 assert.equal(url,'/upload/image');
 assert.equal(opt.body.get('subfolder'),'TriRegionRounds');
 return {ok:true,json:async()=>({type:'input',name:++calls+'.png',subfolder:'TriRegionRounds'})}
}};
const {loopControls,collectResult}=Function('api','alert',controls+';return {loopControls,collectResult}')(api,m=>{throw Error(m)});
const file={name:"image",value:"orig.png",options:{values:["orig.png"]}};
const buttons=[];
const n={id:19,type:"TriRegionRoundInput",widgets:[file,{name:'loop_enabled',value:true}],size:[400,400],setSize(){},properties:{},addWidget(t,k,v,cb){buttons.push(cb);return {}},setDirtyCanvas(){}};
const editor={type:'TriRegionEditor',inputs:[{name:'image_in'}],getInputNode:()=>n,widgets:[{name:'regions',value:"mask"}],setDirtyCanvas(){}};
const end={type:'TriRegionRoundResult',inputs:[{name:'round'}],getInputNode:()=>n};
n.graph={_nodes:[n,editor,end]};
loopControls(n);collectResult(end);
const publish=()=>end.onExecuted({tri_round:[{source:"19",enabled:true,base:file.value}],tri_round_png:[{type:"temp",filename:"abc.png"}]});
for(let i=1;i<4;i++){
 publish();
 assert.equal(calls,i-1);
 await buttons[0]();
 assert.equal(editor.widgets[0].value,"");
 assert.equal(file.value,"TriRegionRounds/"+i+".png");
 assert.equal(n._triCandidate,null);
}
buttons[1]();assert.equal(file.value,"TriRegionRounds/2.png");
buttons[2]();assert.equal(file.value,"orig.png");
n.widgets[1].value=false;
await assert.rejects(buttons[0](),/打开循环/);
assert.equal(calls,3);
console.log("round controls OK");

// The old pair may arrive after the next base has been selected.
const doc={createElement:()=>({style:{},setAttribute(){},append(...children){this.children=children},replaceChildren(...children){this.children=children}})};
const deferred=[];
const load=url=>new Promise(resolve=>deferred.push(()=>resolve({style:{},url,naturalWidth:88,naturalHeight:64})));
api.apiURL=u=>u;
const {installCompare,invalidateRound,currentImage}=Function('api','document','loadImage',controls+';return {installCompare,invalidateRound,currentImage}')(api,doc,load);
let wrap;
const compare={type:"TriRegionRoundCompare",inputs:[{name:"round"}],getInputNode:()=>n,
  size:[475,320],setSize(){},addDOMWidget(k,t,w){wrap=w;return {}}};
editor.type="TriRegionExternalEditor";
n.graph._nodes.push(compare);
installCompare(compare);
const [stage,slider]=wrap.children;
const event=base=>({tri_compare:[{base,source:"19",files:[{filename:base},{filename:"after.png"}]}]});
const first=compare.onExecuted(event("orig.png"));
file.value="TriRegionRounds/test.png";
invalidateRound(n);
assert.equal(currentImage(editor,undefined),file.value);
assert.equal(slider.disabled,true);
const second=compare.onExecuted(event(file.value));
deferred[2]();deferred[3]();await second;
assert.equal(slider.disabled,false);
const correct=stage.children[1];
assert.ok(correct.url.includes("test.png"));
deferred[0]();deferred[1]();await first;
await compare.onExecuted(event("orig.png"));
assert.equal(stage.children[1],correct);
stage.getBoundingClientRect=()=>({left:100,width:400});
let capture;
stage.hasPointerCapture=i=>capture===i;
stage.setPointerCapture=i=>{capture=i};
stage.onpointerenter({pointerType:"mouse",buttons:0,clientX:200});
assert.equal(slider.value,"25");
stage.onpointermove({pointerType:"mouse",buttons:0,clientX:400});
assert.equal(correct.style.clipPath,"inset(0 25% 0 0)");
const finger={pointerType:"touch",button:0,pointerId:3,clientX:300};
stage.onpointermove(finger);assert.equal(slider.value,"75");
stage.onpointerdown(finger);assert.equal(slider.value,"50");
stage.onpointermove({...finger,clientX:600});assert.equal(slider.value,"100");
slider.value="17";slider.oninput();assert.equal(correct.style.clipPath,"inset(0 83% 0 0)");
invalidateRound(n);assert.equal(stage.children.length,0);
stage.onpointermove({pointerType:"mouse",clientX:400});assert.equal(slider.value,"17");
console.log("round compare and delayed preview OK");
