import {readFileSync} from "node:fs";
import assert from "node:assert/strict";

const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const graph=JSON.parse(read("../examples/TriRegion-Seedream-Canvas.json"));
assert.equal(graph.groups.length,6);
const nodes=new Map();
graph._nodes=graph.nodes;
for(const n of graph.nodes){
  const [x,y]=n.pos,[w,h]=n.size;
  assert.equal(graph.groups.filter(({bounding:[a,b,c,d]})=>a<x&&b<y&&a+c>x+w&&b+d>y+h).length,1);
  assert.ok(n.properties.triWorkspace.role);
  n.widgets=Object.entries(n.widgets_values_named||{}).map(([name,value])=>({name,value}));
  n.graph=graph;
  nodes.set(n.id,n);
}
const control=nodes.get(23);
let root,ext,selected;
const events={};
const app={graph,registerExtension:e=>ext=e,canvas:{selectNode:n=>selected=n.id}};
const api={addEventListener:(k,fn)=>events[k]=fn};
const document={createElement:()=>({style:{},children:[],append(...ns){this.children.push(...ns)},replaceChildren(){this.children=[]}})};
control.addDOMWidget=(k,t,r)=>{root=r;return {}};
const src=read("../web/workspaces.js").replace(/^import .*$/gm,"");
const {refresh,status}=Function("app","api","document","setInterval",src+";return {refresh,status}")(app,api,document,()=>{});
await ext.setup();
ext.afterConfigureGraph();
const state=i=>status(nodes.get(i),refresh());
const send=(k,d)=>events[k]({detail:d});
const op=control.widgets[0],mode=nodes.get(14).widgets[0];
assert.equal(op.value,"原图直通");
assert.equal(mode.value,"仅调试");
assert.equal(state(1),"未启用");
const [top,,list,footer]=root.children;
for(const name of ["原图直通","局部重绘","整图高清","扩图高清"]){
  for(const m of ["仅调试","预览","正式"]){
    op.value=name;mode.value=m;
    const local=name==="局部重绘",api=m!=="仅调试"&&name!=="原图直通";
    assert.equal(state(1)==="预计使用",api&&local);
    assert.equal(state(24)==="预计使用",api&&!local);
    assert.equal(state(2)==="预计使用",local);
    assert.equal(top.textContent.includes("预计请求"),api);
  }
}
list.children.find(b=>b.textContent==="整图 API").onclick();
assert.equal(selected,24);
send("execution_start",{prompt_id:"p"});
send("execution_cached",{nodes:[19,1]});
send("executed",{node:19,output:{}});
assert.equal(state(19),"缓存");assert.equal(state(1),"未启用");
send("executing",23);
assert.equal(state(23),"执行中");
send("executed",{node:"13",output:{tri_compare:[{inactive:true}]}});
assert.equal(state(13),"未启用");
send("executing",{node:24});
assert.equal(state(23),"已执行");assert.equal(state(24),"执行中");
send("execution_error",{prompt_id:"other",node_id:24});
assert.equal(state(24),"执行中");
send("execution_success",{prompt_id:"p"});
assert.equal(state(24),"已执行");
let strokes=0;
const ctx={save(){},restore(){},beginPath(){},rect(){},stroke(){strokes++},fillRect(){},fillText(){}};
nodes.get(24).onDrawForeground(ctx);
footer.children[0].onclick();
nodes.get(24).onDrawForeground(ctx);
assert.equal(strokes,1);
for(const [kind,text] of [["execution_error","出错"],["execution_interrupted","中断"]]){
  send("execution_start",{});send("executing",24);send(kind,{node_id:24});
  assert.equal(state(24),text);
}
footer.children[2].onclick();
assert.equal(state(24),"预计使用");
console.log("workspace routing, groups, highlights, navigation and events OK");
