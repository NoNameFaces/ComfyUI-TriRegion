import {app} from "../../scripts/app.js";
import {api} from "../../scripts/api.js";

// Only workflows with explicit role metadata opt in. Never change a node's
// saved title, color, bypass state or links to draw an execution indicator.
const color={
  "预计使用":"#5eb6ff","执行中":"#ffc562","已执行":"#52deb3","缓存":"#b598ff",
  "出错":"#ff7d82","中断":"#ff9b72","未启用":"#64748b","等待":"#86beee"
};
const meta=n=>n?.properties?.triWorkspace;
const widget=(n,key)=>n?.widgets?.find(w=>w.name===key);
const id=n=>String(n.id);
const states=new WeakMap(),installed=new WeakSet(),panels=new WeakMap();
let active=null,show=true;
try{show=localStorage.getItem("tri.workspace.highlight")!=="off";}catch{}

function predicted(role,op,mode){
  const local=op==="局部重绘",gen=mode==="预览"||mode==="正式";
  switch(role){
    case "local": return local;
    case "localApi": return gen&&local;
    case "fullApi": return gen&&(op==="整图高清"||op==="扩图高清");
    default: return role==="common";
  }
}
function status(n,s){
  const planned=predicted(meta(n)?.role,s.op,s.mode);
  const seen=s.marks.get(id(n));
  if(seen && (seen!=="缓存"||planned))return seen;
  return planned?(s.busy?"等待":"预计使用"):"未启用";
}
function setExecuting(s,key){
  if(s.last && s.last!==key && s.marks.get(s.last)==="执行中")s.marks.set(s.last,"已执行");
  if(key!=null)s.marks.set(key,"执行中");
  s.last=key;
}
function decorate(node){
  if(installed.has(node))return;
  installed.add(node);
  const original=node.onDrawForeground;
  node.onDrawForeground=function(ctx,...args){
    original?.call(this,ctx,...args);
    const s=states.get(this.graph);
    if(!show||!s||!meta(this)||this.flags?.collapsed)return;
    const text=status(this,s);
    if(text==="未启用")return;
    ctx.save();
    const [w,h]=this.size;
    ctx.strokeStyle=color[text];
    ctx.lineWidth=text==="执行中"?6:3;
    ctx.beginPath();
    if(ctx.roundRect)ctx.roundRect(-4,-34,w+8,h+38,10);
    else ctx.rect(-4,-34,w+8,h+38);
    ctx.stroke();
    const y=(this.type==="FKSmartResolution"||this.type==="TriRegionCanvas")?-96:-60;
    ctx.fillStyle=color[text];ctx.fillRect(w-86,y,88,24);
    ctx.fillStyle="#0e1928";ctx.font="bold 14px sans-serif";ctx.textAlign="center";
    ctx.fillText(text,w-42,y+17);
    ctx.restore();
  };
}
function popup(title,content){
  const d=document.createElement("dialog");
  d.style.cssText="max-width:min(650px,85vw);max-height:75vh;padding:22px;border-radius:12px;background:#16212e;color:#e5eef8;border:1px solid #597185";
  const heading=document.createElement("strong"),body=document.createElement("div"),close=document.createElement("button");
  heading.textContent=title;body.textContent=content;body.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;margin:18px 0;user-select:text";
  close.textContent="关闭";close.onclick=()=>d.close();d.onclose=()=>d.remove();
  d.append(heading,body,close);document.body.append(d);d.showModal();
}
function panel(node){
  const root=document.createElement("div");
  root.style.cssText="font:14px/1.5 system-ui;color:#dbeafa;display:flex;flex-direction:column;gap:7px;min-width:0;width:100%;height:100%;padding:9px;box-sizing:border-box;background:#111c29;border-radius:10px;overflow:auto";
  const top=document.createElement("div"),legend=document.createElement("div"),list=document.createElement("div"),footer=document.createElement("div");
  top.style.fontWeight="600";
  legend.style.cssText="font-size:12px;color:#acbdcf";
  legend.textContent="蓝 · 预计使用　黄 · 执行中　绿 · 已执行　紫 · 缓存　红 · 出错";
  list.style.cssText="display:flex;flex-wrap:wrap;gap:5px";
  footer.style.cssText="display:flex;flex-wrap:wrap;gap:6px";
  function button(parent,text,fn){
    const b=document.createElement("button");
    b.type="button";b.textContent=text;b.onclick=fn;
    b.style.cssText="color:#e7eff8;background:#223347;cursor:pointer;border:1px solid #41556e;border-radius:6px;padding:5px 8px;font-size:13px";
    parent.append(b);return b;
  }
  const toggle=button(footer,"节点高亮",()=>{
    show=!show;try{localStorage.setItem("tri.workspace.highlight",show?"on":"off");}catch{}
    refresh(true);
  });
  button(footer,"查看上次整图 / 扩图提示词",()=>popup("上次计算的提示词",node._triPrompt?
    (node._report||"")+"\n\n"+node._triPrompt:"请选整图高清或扩图高清，用仅调试运行一次。"));
  button(footer,"清除执行标记",()=>{
    const s=states.get(node.graph);
    if(s&&!s.busy){s.marks.clear();s.phase="";refresh(true);}
  });
  root.append(top,legend,list,footer);
  const w=node.addDOMWidget("tri_workspace","tri-workspace",root,{serialize:false,hideOnZoom:false,getMinHeight:()=>205,
    surfaces:{panel:"never",canvas:"shown",vueNode:"shown"}});
  w.serialize=false;w.serializeValue=()=>undefined;
  panels.set(node,(s,nodes)=>{
    toggle.textContent=show?"关闭高亮":"打开高亮";
    const paid=nodes.some(n=>meta(n).role.endsWith("Api")&&predicted(meta(n).role,s.op,s.mode));
    top.textContent=[s.op,s.mode,paid?"预计请求 Seedream":"不走生成路径",s.phase].filter(Boolean).join("  ·  ");
    top.style.color=paid?"#ffd394":"#80e5c4";
    list.replaceChildren();
    for(const n of nodes){
      const text=status(n,s);
      if(text==="未启用")continue;
      const b=button(list,meta(n).label,()=>{
        if(app.graph!==node.graph)return;
        app.canvas?.centerOnNode?.(n);app.canvas?.selectNode?.(n);
      });
      b.title=text+" · "+n.title+" · 点击定位";
      b.style.borderColor=color[text];b.style.color=color[text];
    }
  });
}
function refresh(force=false){
  const graph=app.graph;
  if(!graph)return;
  const nodes=(graph._nodes||[]).filter(n=>meta(n)?.role).sort((a,b)=>meta(a).order-meta(b).order);
  const control=nodes.find(n=>n.type==="TriRegionCanvas");
  if(!control)return;
  const op=widget(control,"operation")?.value;
  const mode=widget(nodes.find(n=>n.type==="FKRenderMode"),"mode")?.value;
  if(!op||!mode)return;
  if(!panels.has(control))panel(control);
  let s=states.get(graph);
  const signature=nodes.map(n=>n.id).join(",")+"|"+String(graph.id);
  if(!s||s.control!==control||s.signature!==signature){
    s={control,signature,op,mode,marks:new Map(),busy:false,last:null,phase:""};
    states.set(graph,s);
    nodes.forEach(decorate);
  }else if(!s.busy&&(s.op!==op||s.mode!==mode)){
    s.op=op;s.mode=mode;s.marks.clear();s.phase="";
  }else if(!force)return s;
  panels.get(control)?.(s,nodes);
  graph.setDirtyCanvas?.(true,true);
  return s;
}
function listen(){
  api.addEventListener("execution_start",({detail})=>{
    if(active)active.s.busy=false;
    const s=refresh();
    active=null;
    if(!s)return;
    s.busy=true;s.last=null;s.marks.clear();s.phase="本轮运行中";
    active={graph:app.graph,s,prompt:detail?.prompt_id};
    refresh(true);
  });
  for(const event of ["execution_cached","executing","executed","execution_error","execution_interrupted","execution_success"]){
    api.addEventListener(event,({detail:d})=>{
      if(!active||(d?.prompt_id&&active.prompt&&active.prompt!==d.prompt_id))return;
      const {s,graph}=active;
      if(states.get(graph)!==s)return;
      const key=typeof d==="object"?d?.display_node??d?.node??d?.node_id:d;
      if(event==="execution_cached"){
        for(const k of d?.nodes||[])s.marks.set(String(k),"缓存");
      }else if(event==="executing"){
        if(graph!==app.graph&&typeof d!=="object")return;
        if(key!=null)setExecuting(s,String(key));
      }else if(event==="executed"){
        if(key!=null){
          const k=String(key);
          if(d?.output?.tri_compare?.[0]?.inactive)s.marks.set(k,"未启用");
          else if(s.marks.get(k)!=="缓存")s.marks.set(k,"已执行");
        }
        const route=d?.output?.tri_mode;
        if(route?.length===2)[s.op,s.mode]=route;
      }else{
        if(event==="execution_success"){
          setExecuting(s,null);s.phase="已完成";
        }else{
          s.phase=event==="execution_error"?"出错":"中断";
          const target=key??s.last;
          if(target!=null)s.marks.set(String(target),s.phase);
        }
        s.busy=false;active=null;
      }
      if(app.graph===graph)refresh(true);
    });
  }
}
app.registerExtension({
  name:"TriRegion.Workspaces",
  async setup(){listen();setInterval(()=>refresh(),250);},
  afterConfigureGraph(){refresh(true);}
});
