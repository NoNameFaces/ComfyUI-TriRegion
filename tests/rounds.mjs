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
