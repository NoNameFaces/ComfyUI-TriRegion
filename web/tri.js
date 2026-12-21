import { lastTool, rememberTool } from "./toolPrefs.js";
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const dimensions = ["api_width", "api_height", "original_image", "full_edit_mask"];
let backendReady = null;
const restartHint =
  "TriRegion 后台版本过旧。请先保存工作流，完全退出并重启 ComfyUI，再按 Ctrl + F5 刷新。";

const ui = `
<style>
*{box-sizing:border-box}
dialog{width:96vw;height:93vh;max-width:1820px;max-height:98vh;border:1px solid #38404b;padding:0;overflow:hidden;border-radius:15px;background:#181c23;color:#e6ebf2;font:14px/1.45 "Segoe UI","Microsoft YaHei",sans-serif;box-shadow:0 24px 100px #0009;color-scheme:dark}
dialog[open]{display:flex;flex-direction:column}
dialog::backdrop{background:#06090edb}
header,footer,.bar,.row{display:flex;gap:8px;align-items:center}
header,footer,.bar{padding:12px 18px;flex-wrap:wrap}
header{border-bottom:1px solid #303640}
strong{font-size:17px;letter-spacing:.2px}
.logo{width:23px;height:23px;border:2px solid #64abff;border-radius:5px;display:grid;place-items:center;margin-right:3px}
.logo:before{content:"";border:2px solid #39d5a1;width:11px;height:11px;border-radius:3px;background:#ff6079;box-shadow:inset 0 0 0 3px #181c23}
small,#hint,#info{font-size:13px;color:#a3adbb}
#file{max-width:26vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gap{flex:1}
button{font:inherit;color:#dae1ec;background:#272e38;border:1px solid #343d4b;padding:7px 12px;border-radius:7px;cursor:pointer;white-space:nowrap}
button:disabled{opacity:.32;cursor:default}
button:enabled:hover{border-color:#8294ad;background:#343f50}
button.on{background:#2b415b;color:#aad4ff;border-color:#5278a4}
button:focus-visible{outline:2px solid #a3cfff}
#save{background:#88bcff;color:#0b1b30;border-color:transparent;font-weight:650;padding-inline:19px}
#save:hover{background:#bad9ff}
#layers{display:flex;gap:8px;margin-left:20px}
#layers button{color:var(--color);background:transparent;padding:8px 14px}
#layers button.on{background:color-mix(in srgb,var(--color) 13%,transparent);border-color:var(--color)}
#layers b{font:bold 12px monospace;margin-right:9px}
.bar{padding-block:10px;gap:7px}
.bar button{padding:6px 10px;font-size:13px}
hr{height:21px;border:0;border-left:1px solid #424958;margin:0 3px}
#stage{position:relative;flex:1;min-height:120px;background-color:#0e1117;background-image:radial-gradient(#303642 0.7px,transparent .8px);background-size:17px 17px;border-block:1px solid #333945;overflow:hidden}
canvas{position:absolute;inset:0;width:100%;height:100%;cursor:crosshair;touch-action:none;outline:none}
#notice{position:absolute;bottom:18px;left:50%;transform:translateX(-50%);background:#36252a;color:#ffd5db;border:1px solid #955465;border-radius:9px;padding:9px 16px;pointer-events:none}
#notice:empty{display:none}
#settings{display:flex;gap:10px;align-items:center;padding:7px 18px 10px;flex-wrap:wrap;font-size:13px}
#settings button{padding:5px 10px}
#settings input[type=number]{font:14px monospace;color:#edf4ff;background:#10151e;width:84px;border:1px solid #3d4a5e;border-radius:6px;padding:5px 7px}
#settings input:focus{outline:1px solid #67a6f0}
#swatch{display:inline-block;width:18px;height:18px;border-radius:5px;border:1px solid #ffffff66}
#hex{font:13px monospace;color:#d3deeb}
#fillbar{margin-left:auto}
#pick{color:#ff9da8}
#square{width:auto;margin:0 4px 0 0}label{display:flex;align-items:center;white-space:nowrap;color:#c1cddd}input{accent-color:#86bbff;width:90px}
#px,#zoom,#info{font-variant-numeric:tabular-nums}
#zoom{min-width:55px;text-align:center}
#px{min-width:43px}
#right{margin-left:auto}
footer button{padding:4px 9px}
[hidden]{display:none!important}
@media(max-width:1000px){#file,.logo,header strong{display:none}#layers{margin:0}.bar,header,footer{padding:7px}#hint{font-size:12px}}
</style>
<dialog aria-label="三区域编辑器">
<header>
<span class="logo"></span><strong>三区域编辑</strong>
<div id="layers">
<button style="--color:#6cafff" data-layer="0"><b>01</b>API 送图</button>
<button style="--color:#45daa2" data-layer="1"><b>02</b>上下文</button>
<button style="--color:#ff7789" data-layer="2"><b>03</b>编辑区</button>
</div>
<span class="gap"></span><small id="file"></small>
<button id="cancel">取消</button><button id="clearAll" style="color:#ffadb6" title="同时清除蓝、绿、红遮罩，可撤销">清空所有遮罩</button><button id="save">保存选区</button>
</header>
<div class="bar">
<div id="tools" class="row">
<button data-tool="rect" title="R">矩形</button>
<button data-tool="lasso" title="L · 松开自动闭合">自由套索</button>
<button data-tool="poly" title="P · 双击或回车闭合">多边形</button>
<button data-tool="brush" title="B · 方括号调整粗细">画笔</button>
<button data-tool="erase" title="E">橡皮</button>
</div>
<div id="brush" class="row" hidden><input type="range" id="size" min="1" max="350" value="32"><small id="px">32 px</small></div>
<hr>
<div id="ops" class="row">
<button data-op="set">替换</button><button data-op="add">加选</button><button data-op="sub">减选</button>
</div>
<button id="invert" title="I · 蓝色在全图反选，绿和红只在各自上级内反选">反选</button>
<button id="all">全选</button><button id="clear">清空</button>
<span class="gap"></span>
<div id="right" class="row">
<button id="undo" title="Ctrl + Z">撤销</button><button id="redo" title="Ctrl + Y">重做</button>
<button id="view" title="V · 切换原图和叠加显示">看原图</button>
</div>
</div>
<div id="settings">
<strong style="font-size:13px;color:#88bdff">送图画布</strong>
<div class="row"><label>宽&nbsp;<input type="number" id="cw" min="1" step="1" placeholder="自动"></label>×
<label>高&nbsp;<input type="number" id="ch" min="1" step="1" placeholder="自动"></label></div>
<label title="按较长的一边补成正方形"><input type="checkbox" id="square">1:1 补白</label>
<button id="autoSize" title="取消自定义尺寸和正方形补白">贴合蓝区</button>
<button id="minSize" title="按当前比例扩至至少 100 万像素，宽高向上取偶数">补至 1 MP</button>
<div id="fillbar" class="row" hidden><button id="pick" title="在原图上单击取色，填充送图的红色选区">取色填充</button>
<span id="swatch"></span><span id="hex">未填色</span><button id="noFill">取消填色</button></div>
</div>
<div id="stage"><canvas tabindex="0"></canvas><div id="notice" role="status"></div></div>
<footer><button id="proof" title="检查实际送出的主图，隐藏所有彩色标记">预览送图</button><span id="info"></span><hr><span id="hint"></span><span class="gap"></span>
<button id="minus">−</button><span id="zoom"></span><button id="plus">＋</button><button id="fit">适应画布</button></footer>
</dialog>`;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片加载失败，请重新选择图片。"));
    img.src = url;
  });
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const colors = ["#54a7ff", "#10d58d", "#ff3653"];
const rectOf = (a, b) => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[0], b[0]),
  Math.max(a[1], b[1]),
];
const dims = ([x, y, r, b]) => [x, y, r - x, b - y];

// The modal and the node use the same image-space overlay. No base image or
// composite preview is written to the workflow, the input file or the API.
function outputSize(bounds, square, target) {
  let [, , w, h] = dims(bounds);
  if (!w || !h) return [0, 0];
  if (target) {
    w = Math.max(w, target[0]);
    h = Math.max(h, target[1]);
  }
  return square ? [Math.max(w, h), Math.max(w, h)] : [w, h];
}
function loadLayers(saved) {
  return Promise.all([
    saved.v >= 2 ? loadImage(saved.blue) : null,
    loadImage(saved.context),
    loadImage(saved.edit),
  ]);
}
// The target canvas already holds the original image. Inside the bounding
// rectangle keep only the opaque blue pixels, then back them with white.
function whiten(g, bounds, blue) {
  if (!blue) return;
  g.save();
  g.beginPath();
  g.rect(...dims(bounds));
  g.clip();
  g.globalCompositeOperation = "destination-in";
  g.drawImage(blue, 0, 0);
  g.globalCompositeOperation = "destination-over";
  g.fillStyle = "#fff";
  g.fillRect(...dims(bounds));
  g.restore();
}
// Recolor a copy at display resolution. Never paint onto the editable mask.
function paintFill(g, mask, color, outline = false) {
  if (!color) return;
  const layer = document.createElement("canvas");
  layer.width = g.canvas.width;
  layer.height = g.canvas.height;
  const c = layer.getContext("2d");
  c.setTransform(g.getTransform());
  c.drawImage(mask, 0, 0);
  c.resetTransform();
  c.globalCompositeOperation = "source-in";
  c.fillStyle = color;
  c.fillRect(0, 0, layer.width, layer.height);
  g.save();
  g.resetTransform();
  if (outline) {
    g.shadowColor = colors[2];
    g.shadowBlur = 5;
  }
  g.drawImage(layer, 0, 0);
  g.restore();
  layer.width = 0;
}
function paintOverlay(g, W, H, bounds, blue, contextImage, editImage, lineWidth, tint = false) {
  const [x, y, w, h] = dims(bounds);
  if (!w || !h) return;
  whiten(g, bounds, blue);
  g.save();
  g.fillStyle = "rgba(6,10,17,.68)";
  g.beginPath();
  g.rect(0, 0, W, H);
  g.rect(x, y, w, h);
  g.fill("evenodd");
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  if (tint && blue) {
    g.globalAlpha = 0.16;
    g.drawImage(blue, 0, 0);
  }
  g.globalAlpha = 0.32;
  g.drawImage(contextImage, 0, 0);
  g.globalAlpha = 0.64;
  g.drawImage(editImage, 0, 0);
  g.restore();
  g.strokeStyle = colors[0];
  g.lineWidth = lineWidth;
  g.strokeRect(x, y, w, h);
  g.restore();
}

const triWidget=(n,name)=>n?.widgets?.find(w=>w.name===name);
const triClass=n=>n?.comfyClass||n?.type;
function upstream(node,port){
  const slot=node.inputs?.findIndex(i=>i.name===port);
  return slot>=0 ? node.getInputNode?.(slot) : null;
}
function currentImage(node,file){
  const source=upstream(node,"image_in");
  if (!source) return node.inputs?.some(i=>i.name==="image_in"&&i.link!=null) ? null : file?.value;
  return triClass(source)==="TriRegionRoundInput" ? triWidget(source,"image")?.value : null;
}
function addButton(n,label,cb){
  const w=n.addWidget("button",label,null,cb,{serialize:false});
  w.serialize=false;
  return w;
}
function isEditor(n){
  return ["TriRegionEditor","TriRegionExternalEditor"].includes(triClass(n));
}
function matchesRound(n, pair){
  const src=upstream(n,"round");
  return !!src && !!pair && String(src.id)===pair.source && triWidget(src,"image")?.value===pair.base;
}
function installCompare(node){
  const wrap=document.createElement("div"), stage=document.createElement("div");
  const label=document.createElement("div"), slider=document.createElement("input");
  wrap.style.cssText="height:100%;width:100%;display:grid;grid-template-rows:minmax(0,1fr) 22px 23px;overflow:hidden;color:#d5e1f2;font:12px/22px sans-serif;text-align:center";
  stage.style.cssText="position:relative;overflow:hidden;background:#13181f;cursor:ew-resize;touch-action:none;border-radius:6px";
  slider.type="range"; slider.min="0"; slider.max="100"; slider.step="0.1"; slider.value="50";
  slider.style.cssText="width:100%;margin:0;accent-color:#6dd9c1";
  slider.setAttribute("aria-label","左侧本轮底图，右侧处理结果");
  wrap.append(stage,slider,label);
  const w=node.addDOMWidget("tri_round_pair","tri-round-pair",wrap,{
    serialize:false,hideOnZoom:false,getMinHeight:()=>180,
    surfaces:{panel:"never",canvas:"shown",vueNode:"shown"},
  });
  w.serialize=false;w.serializeValue=()=>undefined;
  let version=0,current=null,overlay,line;
  function split(){
    if(!overlay)return;
    overlay.style.clipPath="inset(0 "+(100-slider.value)+"% 0 0)";
    line.style.left=slider.value+"%";
  }
  slider.oninput=split;
  stage.onpointerdown=e=>{
    if(e.button!==0||!overlay)return;
    stage.setPointerCapture(e.pointerId);
    move(e);
  };
  function move(e){
    const rect=stage.getBoundingClientRect();
    if(!rect.width)return;
    slider.value=String(Math.min(100,Math.max(0,100*(e.clientX-rect.left)/rect.width)));
    split();
  }
  stage.onpointerenter=stage.onpointermove=e=>{
    if(overlay&&(e.pointerType==="mouse"||e.pointerType==="pen"||stage.hasPointerCapture(e.pointerId)))move(e);
  };
  function reset(){
    version++;
    stage.replaceChildren();
    current=overlay=line=null;
    slider.disabled=true;
    label.textContent="等待本轮运行 · 左侧底图 / 右侧结果";
  }
  reset();
  node._triClear=reset;
  const prev=node.onExecuted;
  node.onExecuted=async function(msg){
    prev?.apply(this,arguments);
    const pair=msg?.tri_compare?.[0];
    if(pair?.inactive){reset();label.textContent="当前模式不使用局部对比";return;}
    if(!matchesRound(node,pair))return;
    reset();
    const id=version;
    current=pair;
    label.textContent="载入本轮对比…";
    try{
      const [left,right]=await Promise.all(pair.files.map(f=>loadImage(api.apiURL("/view?"+
        new URLSearchParams({type:"temp",subfolder:f.subfolder||"",filename:f.filename,t:Date.now()})))));
      if(version!==id || !matchesRound(node,pair))return;
      for(const img of [left,right]){
        img.draggable=false;
        img.style.cssText="position:absolute;inset:0;object-fit:contain;width:100%;height:100%;pointer-events:none";
      }
      line=document.createElement("div");
      line.style.cssText="position:absolute;inset:0 auto 0 50%;width:2px;background:#fff;box-shadow:0 0 3px #111;pointer-events:none";
      overlay=left;
      stage.replaceChildren(right,left,line);
      slider.disabled=false;
      split();
      label.textContent="本轮底图   ◂    "+left.naturalWidth+" × "+left.naturalHeight+"    ▸   处理结果";
    }catch{
      if(version===id)label.textContent="对比图已失效，请重新运行";
    }
  };
  const draw=node.onDrawForeground;
  node.onDrawForeground=function(...args){
    draw?.apply(this,args);
    if(current&&!matchesRound(node,current))reset();
  };
  node.setSize([Math.max(370,node.size[0]),Math.max(340,node.size[1])]);
}
function invalidateRound(source,clearRegions=true){
  const nodes=source.graph?._nodes||[];
  const editors=nodes.filter(n=>isEditor(n)&&upstream(n,"image_in")===source);
  for(const editor of editors){
    const state=triWidget(editor,"regions");
    if(clearRegions&&state){state.value="";state.callback?.("");}
    editor._triRefresh?.(true);
    editor.setDirtyCanvas(true,true);
  }
  for(const n of nodes){
    if(triClass(n)==="TriRegionRoundCompare"&&upstream(n,"round")===source)n._triClear?.();
    if(["TriRegionColor","TriRegionBranchColor"].includes(triClass(n))&&["mask","reference"].some(p=>editors.includes(upstream(n,p)))){
      const samples=triWidget(n,"samples");
      if(samples&&clearRegions){samples.value="";samples.callback?.("");}
      n._triClear?.();
    }
    if(triClass(n)==="ImageCompare"&&editors.includes(upstream(n,"image_a"))){
      n.imgs=[];n.images=[];n.setDirtyCanvas?.(true,true);
    }
  }
}

function loopControls(node){
  const file=triWidget(node,"image");
  const enabled=()=>triWidget(node,"loop_enabled")?.value;
  let pending=false,switching=false;
  function history(){
    const list=node.properties.tri_history;
    return Array.isArray(list)&&list.at(-1)===file.value ? list : [file.value];
  }
  function setBase(path,stack){
    const g=node.graph;
    if(!g)return;
    g.beforeChange?.();
    node.properties.tri_history=stack;
    node._triCandidate=null;
    const choices=file.options?.values;
    if(Array.isArray(choices)&&!choices.includes(path)) choices.push(path);
    file.value=path;
    switching=true;
    try{file.callback?.(path);}finally{switching=false;}
    invalidateRound(node);
    g.afterChange?.();
    g.change?.();
    node.setDirtyCanvas(true,true);
  }
  async function adopt(){
    if(pending)return;
    if(!enabled())return alert("请打开循环编辑，再运行一次。");
    const c=node._triCandidate;
    if(!c||c.base!==file.value)return alert("当前底图还没有可采用的本轮结果，请先运行一次。");
    const old=history(), graph=node.graph;
    pending=true;
    try{
      const params=new URLSearchParams({type:"temp",filename:c.png.filename,subfolder:c.png.subfolder||""});
      const r=await api.fetchApi("/view?"+params);
      if(!r.ok)throw Error("本轮临时图片不可用，请从已保存的成品中重新选择。");
      const blob=await r.blob();
      if(blob.type!=="image/png")throw Error("本轮图片不是 PNG，未更换底图。");
      const body=new FormData();
      const name="round_"+Date.now()+"_"+Math.random().toString(36).slice(2,10)+".png";
      body.append("image",blob,name);
      body.append("type","input");
      body.append("subfolder","TriRegionRounds");
      const reply=await api.fetchApi("/upload/image",{method:"POST",body});
      if(!reply.ok)throw Error("无法保存底图，请检查 ComfyUI 的 input 目录及上传限制。");
      const saved=await reply.json();
      if(saved.type!=="input"||saved.subfolder!=="TriRegionRounds"||!saved.name)throw Error("未收到有效的底图路径。");
      if(!enabled()||node.graph!==graph||file.value!==c.base||node._triCandidate!==c)
        throw Error("底图或本轮结果已变化，未切换。");
      const path=saved.subfolder+"/"+saved.name;
      setBase(path,[...old,path]);
    }catch(err){alert("TriRegion · "+err.message);}
    finally{pending=false;}
  }
  const take=addButton(node,"采用本轮 → 换底图",adopt);
  function back(reset){
    if(pending)return;
    const list=history();
    if(list.length<2)return alert("当前已经是最初的底图。");
    const next=reset?list.slice(0,1):list.slice(0,-1);
    setBase(next.at(-1),next);
  }
  addButton(node,"撤回一轮",()=>back(false));
  addButton(node,"回到原图",()=>back(true));
  const before=node.onDrawForeground;
  node.onDrawForeground=function(ctx){
    before?.call(this,ctx);
    const ready=node._triCandidate?.base===file.value;
    take.label=enabled()?"第 "+history().length+" 轮 · "+(pending?"保存中…":ready?"采用本轮 → 换底图":"等待本轮结果"):"循环关闭 · 单次编辑";
  };
  const old=file.callback;
  file.callback=function(...args){
    if(node._triCandidate?.base!==file.value)node._triCandidate=null;
    if(!switching&&node.graph&&node.properties.tri_history?.at(-1)!==file.value){
      // Preserve valid regions while LiteGraph restores widget values from a workflow.
      const linked=(node.graph._nodes||[]).filter(n=>isEditor(n)&&upstream(n,"image_in")===node);
      const changed=linked.some(n=>{
        const raw=triWidget(n,"regions")?.value;
        try{return !!raw&&JSON.parse(raw).name!==file.value;}catch{return true;}
      });
      invalidateRound(node,changed);
    }
    if(node.properties.tri_history?.at(-1)!==file.value)node.properties.tri_history=[file.value];
    return old?.apply(this,args);
  };
  node.setSize([Math.max(380,node.size[0]),Math.max(285,node.size[1])]);
}
function collectResult(n){
  const prev=n.onExecuted;
  n.onExecuted=function(msg){
    prev?.apply(this,arguments);
    const r=msg?.tri_round?.[0], png=msg?.tri_round_png?.[0], src=upstream(this,"round");
    if(!src||triClass(src)!=="TriRegionRoundInput"||!r||String(src.id)!==r.source)return;
    if(r.base!==triWidget(src,"image")?.value)return;
    src._triCandidate=r.enabled&&png?.type==="temp"?{base:r.base,png}:null;
    src.setDirtyCanvas(true,true);
  };
}

const externalJobs=new Map();
api.addEventListener("triregion.review_end",({detail})=>{
  const job=externalJobs.get(detail.token);
  if(job){job.finished=true;job.close?.();externalJobs.delete(detail.token);}
});
api.addEventListener("triregion.review",async({detail})=>{
  if(!detail?.info?.regions||externalJobs.has(detail.token))return;
  const {token,info}=detail,job={finished:false};
  externalJobs.set(token,job);
  const send=async(action,regions)=>{
    const r=await api.fetchApi("/triregion/v1/review",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({token,action,regions})});
    if(!r.ok)throw Error("选区提交失败，任务可能已结束。");
  };
  const f=info.file;
  try{
    await send("ready");
    job.url=api.apiURL("/view?"+new URLSearchParams({filename:f.filename,subfolder:f.subfolder||"",type:"temp"}));
    job.cancel=()=>send("cancel").catch(()=>{});
    await edit(f.filename,"",async raw=>{await send("regions",raw);},job);
  }catch(err){job.cancel?.();alert(err.message);}
});

function installPreview(node, file, state) {
  const wrapper = document.createElement("div");
  wrapper.style.cssText="display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) 18px;box-sizing:border-box;width:100%;height:100%;max-width:100%;max-height:100%;min-width:0;min-height:0;contain:strict;overflow:hidden;color:#abb7ca;text-align:center;font:12px/18px sans-serif;";
  const surface=document.createElement("div");
  surface.style.cssText="position:relative;min-width:0;min-height:0;overflow:hidden;";
  const canvas=document.createElement("canvas");
  canvas.style.cssText="position:absolute;inset:0;margin:auto;max-width:100%;max-height:100%;object-fit:contain;display:block;";
  function fitPreview(){
    const k=Math.min(surface.clientWidth/canvas.width,surface.clientHeight/canvas.height);
    if(!Number.isFinite(k)||k<=0)return;
    canvas.style.width=Math.floor(canvas.width*k)+"px";
    canvas.style.height=Math.floor(canvas.height*k)+"px";
  }
  surface.append(canvas);
  const caption=document.createElement("div");
  caption.style.cssText="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;";
  wrapper.append(surface,caption);
  const boundsObserver=new ResizeObserver(fitPreview);
  boundsObserver.observe(surface);
  const oldRemove=node.onRemoved;
  node.onRemoved=function(...args){
    boundsObserver.disconnect();
    return oldRemove?.apply(this,args);
  };
  if (backendReady === false) {
    const warning = document.createElement("div");
    warning.textContent = restartHint;
    warning.style.cssText = "color:#ffd6ad;white-space:normal;padding:6px 8px;background:#432920";
    wrapper.style.gridTemplateRows = "auto minmax(0,1fr) 18px";
    wrapper.prepend(warning);
  }
  // Replace only this node's ordinary input preview. Keep the native upload
  // control, drag-and-drop and all original widget values intact.
  node.hideOutputImages = true;
  let revision = 0,
    lastFile,
    lastState;
  const refresh = async (force = false, ready = null) => {
    const name = currentImage(node,file),
      raw = state.value;
    if (!force && name === lastFile && raw === lastState) return;
    const token = ++revision;
    lastFile = name;
    lastState = raw;
    canvas.width = 1;
    caption.textContent = name ? "载入预览…" : "外接图片 · 运行时框选";
    if (!name || typeof name !== "string") return;
    try {
      const img = ready?.img ?? (await loadImage(sourceURL(name)));
      if (token !== revision) return;
      const W = img.naturalWidth,
        H = img.naturalHeight;
      let saved,
        layers = ready?.layers;
      if (raw) {
        try {
          saved = JSON.parse(raw);
        } catch {}
      }
      const valid = matches(saved, name, W, H) && saved.box?.length === 4;
      if (valid && !layers) layers = await loadLayers(saved);
      if (token !== revision || currentImage(node,file) !== name || state.value !== raw) return;
      const ratio = Math.min(1, 2048 / Math.max(W, H));
      canvas.width = Math.max(1, Math.round(W * ratio));
      canvas.height = Math.max(1, Math.round(H * ratio));
      fitPreview();
      const ctx = canvas.getContext("2d");
      ctx.scale(canvas.width / W, canvas.height / H);
      ctx.drawImage(img, 0, 0);
      if (valid) {
        paintOverlay(ctx, W, H, saved.box, ...layers, Math.max(2 / ratio, Math.max(W, H) / 300));
        paintFill(ctx, layers[2], saved.fill, true);
        const [w, h] = outputSize(saved.box, saved.square, saved.canvas);
        caption.textContent =
          "送图 " +
          w +
          " × " +
          h +
          (saved.fill ? "  ·  红区填色 " + saved.fill : "  ·  蓝外补白  /  绿：参考  /  红：编辑");
      } else
        caption.textContent = W + " × " + H + "  ·  " + (raw ? "底图已改变，请重新框选" : "尚未框选");
      node.setDirtyCanvas(true, true);
    } catch (err) {
      if (token === revision) caption.textContent = "预览加载失败，请重新选择图片";
    }
  };
  const preview = node.addDOMWidget("tri_region_preview", "tri-region-preview", wrapper, {
    serialize: false,
    hideOnZoom: false,
    getMinHeight: () => 110,
    surfaces: { panel: "never", canvas: "shown", vueNode: "shown" },
  });
  preview.serialize = false;
  preview.serializeValue = () => undefined;
  node.onDrawBackground = () => {
    if (currentImage(node,file) !== lastFile || state.value !== lastState) refresh();
  };
  const oldCallback = file?.callback;
  if(file)file.callback = function (...args) {
    const result = oldCallback?.apply(this, args);
    refresh(true);
    return result;
  };
  const oldConfigure = node.onConfigure;
  node.onConfigure = function (...args) {
    const result = oldConfigure?.apply(this, args);
    // Older workflows may replace the registered outputs with their saved slots.
    if (backendReady && this.outputs?.length >= 6 && this.outputs.length < 10 && this.outputs[5].name === "stitch") {
      for (let i = this.outputs.length - 6; i < dimensions.length; i++)
        this.addOutput(dimensions[i], ["INT", "INT", "IMAGE", "MASK"][i]);
    }
    if(file&&backendReady&&!this.inputs?.some(x=>x.name==="image_in"))this.addInput("image_in","IMAGE",{shape:7});
    requestAnimationFrame(() => refresh());
    return result;
  };
  requestAnimationFrame(() => refresh());
  return refresh;
}

function inputName(name) {
  return name?.replace?.(/ \[input\]$/, "").replaceAll("\\", "/");
}
function sourceURL(name) {
  const parts = inputName(name).split("/");
  const query = new URLSearchParams({
    filename: parts.pop(),
    subfolder: parts.join("/"),
    type: "input",
    t: Date.now(),
  });
  return api.apiURL("/view?" + query);
}
function matches(saved, name, W, H) {
  return (
    (saved?.v === 1 ||
      ([2, 3].includes(saved?.v) &&
        typeof saved.blue === "string" &&
        saved.blue.startsWith("data:image/png;base64,"))) &&
    inputName(saved.name) === inputName(name) &&
    saved.size?.join() === [W, H].join() &&
    [saved.context, saved.edit].every(
      (s) => typeof s === "string" && s.startsWith("data:image/png;base64,"),
    )
  );
}
async function edit(name, json, done, job=null) {
  const img = await loadImage(job?.url||sourceURL(name));
  if(job?.finished)return;
  const W = img.naturalWidth,
    H = img.naturalHeight;
  if (W * H > 36000000) throw Error("请使用不超过 3600 万像素的图片。");
  let saved, initial;
  if (json) {
    try {
      saved = JSON.parse(json);
    } catch {}
    if (matches(saved, name, W, H)) {
      initial = await loadLayers(saved);
    }
  }
  // A dedicated document keeps ComfyUI's capture-phase shortcuts (notably
  // Ctrl+Z/Y) from acting on the workflow while the editor has focus.
  const host = document.createElement("iframe");
  host.title = "TriRegion";
  host.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;border:none;z-index:2147483647;background:transparent";
  document.body.append(host);
  const win = host.contentWindow;
  const root = host.contentDocument.body;
  root.style.cssText = "margin:0;background:transparent";
  root.innerHTML = ui;
  const $ = (s) => root.querySelector(s),
    buttons = (s) => Array.from(root.querySelectorAll(s));
  const modal = $("dialog"),
    canvas = $("canvas"),
    g = canvas.getContext("2d");
  const makeMask = () => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    return c.getContext("2d", { willReadFrequently: true });
  };
  const masks = [makeMask(), makeMask(), makeMask()];
  if (masks.some((c) => !c)) {
    host.remove();
    throw Error("画布过大，建议先缩小原图。");
  }
  let solid = false,
    proof = false;
  $("#square").checked = !!(initial && saved.v >= 2 && saved.square);
  const sample = document.createElement("canvas");
  sample.width = sample.height = 1;
  const pixel = sample.getContext("2d", { willReadFrequently: true });
  let target = null,
    fill = null,
    picking = false,
    frame = null,
    resizing = null;
  const sizeOf = (bounds) => outputSize(bounds, $("#square").checked, target);
  function swatch(color) {
    $("#swatch").style.background = color || "transparent";
    $("#hex").textContent = color || "未填色";
  }
  function sampleColor(e) {
    const r = canvas.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left - ox) / scale),
      y = Math.floor((e.clientY - r.top - oy) / scale);
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    pixel.clearRect(0, 0, 1, 1);
    pixel.drawImage(img, x, y, 1, 1, 0, 0, 1, 1);
    return (
      "#" +
      Array.from(pixel.getImageData(0, 0, 1, 1).data.slice(0, 3), (v) =>
        v.toString(16).padStart(2, "0"),
      )
        .join("")
        .toUpperCase()
    );
  }
  let box,
    layer = initial ? 2 : 0,
    tool = lastTool(layer),
    op = !layer && tool === "rect" ? "set" : "add";
  let vw,
    vh,
    scale = 1,
    ox = 0,
    oy = 0,
    origin = false,
    space = false;
  let drag = null,
    poly = null,
    hover = null,
    schedule = 0,
    timer;
  const history = [],
    future = [];
  function reset() {
    target = initial ? (saved.canvas ?? null) : null;
    fill = initial ? (saved.fill ?? null) : null;
    $("#square").checked = !!(initial && saved.square);
    for (const i of [0, 1, 2]) {
      const c = masks[i];
      c.clearRect(0, 0, W, H);
      if (initial?.[i]) c.drawImage(initial[i], 0, 0);
      else if (initial && i === 0) {
        c.fillStyle = colors[0];
        c.fillRect(...dims(saved.box));
      }
    }
    box = initial ? saved.box.slice() : [0, 0, 0, 0];
    solid = !!initial && (saved.v === 1 || saved.solid === true);
  }

  // Rasterize the blue selection at source resolution once per edit.
  // A hard threshold agrees with the Python mask decoder and prevents
  // antialiasing from revealing pixels around holes and cutouts.
  function blueBounds() {
    let left = W,
      top = H,
      right = 0,
      bottom = 0,
      count = 0;
    const c = masks[0];
    for (let y = 0; y < H; y += 128) {
      const h = Math.min(128, H - y);
      const tile = c.getImageData(0, y, W, h),
        a = tile.data;
      let changed = false;
      for (let j = 0, k = 3; j < h; j++) {
        let first = W,
          last = -1;
        for (let i = 0; i < W; i++, k += 4) {
          const alpha = a[k];
          if (alpha > 0 && alpha < 255) {
            a[k] = alpha >= 128 ? 255 : 0;
            changed = true;
          }
          if (alpha >= 128) {
            if (i < first) first = i;
            last = i;
            count++;
          }
        }
        if (last >= 0) {
          left = Math.min(left, first);
          right = Math.max(right, last + 1);
          top = Math.min(top, y + j);
          bottom = y + j + 1;
        }
      }
      if (changed) c.putImageData(tile, 0, y);
    }
    solid = count > 0 && count === (right - left) * (bottom - top);
    box = count ? [left, top, right, bottom] : [0, 0, 0, 0];
  }
  function notify(t) {
    clearTimeout(timer);
    $("#notice").textContent = t;
    timer = setTimeout(() => ($("#notice").textContent = ""), 3400);
  }
  function hasMask(i) {
    const [x, y, w, h] = dims(box);
    if (!w || !h) return false;
    if (i === 0) return true;
    for (let k = 0; k < h; k += 128) {
      const a = masks[i].getImageData(x, y + k, w, Math.min(128, h - k)).data;
      for (let j = 3; j < a.length; j += 4) if (a[j] >= 128) return true;
    }
    return false;
  }
  function path(c, q) {
    const p = q.points;
    c.beginPath();
    if (q.tool === "rect") c.rect(...dims(rectOf(p[0], p[p.length - 1])));
    else {
      c.moveTo(...p[0]);
      for (let i = 1; i < p.length; i++) c.lineTo(...p[i]);
      if (q.tool === "brush" || q.tool === "erase") {
        if (p.length === 1) c.lineTo(p[0][0] + 0.01, p[0][1]);
        c.lineCap = c.lineJoin = "round";
        c.lineWidth = q.size;
        return true;
      }
      c.closePath();
    }
    return false;
  }
  // Keep child pixels clipped even if a parent is shrunk and expanded later.
  function apply(q) {
    if(q.tool==="clearAll"){
      for(const c of masks)c.clearRect(0,0,W,H);
      box=[0,0,0,0];solid=false;fill=null;
      return;
    }
    if (q.tool === "fill") {
      fill = q.color;
      return;
    }
    if (q.tool === "frame") {
      target = q.target;
      $("#square").checked = q.square;
      return;
    }
    const c = masks[q.layer];
    c.save();
    if (q.op === "set" || q.tool === "clear") c.clearRect(0, 0, W, H);
    c.fillStyle = c.strokeStyle = colors[q.layer];
    if (q.tool === "invert") c.globalCompositeOperation = "xor";
    else if (q.op === "sub") c.globalCompositeOperation = "destination-out";
    if (q.tool === "invert" || q.tool === "all") c.fillRect(0, 0, W, H);
    else if (q.tool !== "clear") {
      if (q.box) c.fillRect(...dims(q.box));
      else if (path(c, q)) c.stroke();
      else c.fill();
    }
    c.restore();
    if (q.layer === 0) blueBounds();
    // A child is limited by actual parent pixels, including holes.
    for (let i = Math.max(1, q.layer); i <= 2; i++) {
      const child = masks[i];
      child.save();
      child.globalCompositeOperation = "destination-in";
      child.drawImage(masks[i - 1].canvas, 0, 0);
      child.restore();
    }
  }
  function commit(q) {
    apply(q);
    history.push(q);
    if (q.layer === 0 && q.op === "set") op = ["all", "rect"].includes(q.tool) ? "set" : "add";
    future.length = 0;
    origin = false;
    sync();
  }
  function undo() {
    if (poly) {
      poly.points.pop();
      if (!poly.points.length) poly = null;
      render();
      return;
    }
    if (!history.length) return;
    future.push(history.pop());
    reset();
    history.forEach(apply);
    sync();
  }
  function redo() {
    if (!future.length) return;
    const q = future.pop();
    apply(q);
    history.push(q);
    sync();
  }
  function sync() {
    for (const b of buttons("[data-layer]")) b.classList.toggle("on", +b.dataset.layer === layer);
    for (const b of buttons("[data-tool]")) {
      b.classList.toggle("on", b.dataset.tool === tool);
    }
    for (const b of buttons("[data-op]")) b.classList.toggle("on", b.dataset.op === op);
    $("#ops").hidden = tool === "erase";
    $("#brush").hidden = tool !== "brush" && tool !== "erase";

    $("#all").textContent = ["整张送图", "继承蓝区", "继承绿区"][layer];
    $("#all").title = layer
      ? "继承上一级的完整选区，替换当前层并切换到减选 · Ctrl + A"
      : "使用整张底图 · Ctrl + A";
    $("#all").style.color = colors[Math.max(0, layer - 1)];
    $("#undo").disabled = !history.length && !poly;
    $("#redo").disabled = !future.length;
    $("#view").textContent = origin ? "看选区" : "看原图";
    const [w, h] = sizeOf(box);
    $("#fillbar").hidden = layer !== 2;
    $("#noFill").disabled = !fill;
    $("#pick").textContent = picking ? "取消取色" : "取色填充";
    $("#pick").classList.toggle("on", picking);
    swatch(fill);
    for (const [i, id] of ["#cw", "#ch"].entries()) {
      const input = $(id);
      input.disabled = !w;
      input.min = dims(box)[2 + i] || 1;
      input.value = w ? [w, h][i] : "";
      input.title = "送图像素数，最小为蓝区尺寸 " + dims(box)[2] + " × " + dims(box)[3];
    }
    $("#autoSize").disabled = !target && !$("#square").checked;
    $("#minSize").disabled = !w;
    $("#info").style.color = w * h > 36000000 ? "#ff7589" : "";
    canvas.style.cursor = picking ? "copy" : "crosshair";
    $("#info").textContent = w ? "送图 " + w + " × " + h : "蓝区为空";
    if (!w) proof = false;
    $("#proof").disabled = !w;
    $("#proof").classList.toggle("on", proof);
    $("#proof").textContent = proof ? "返回编辑" : "预览送图";
    $("#hint").textContent = picking
      ? "点击原图取色并填充红区 · Esc 取消"
      : proof
        ? "拖角调整白边 · 点击画面返回"
        : tool === "poly"
          ? "逐点单击，双击或 Enter 闭合 · Esc 取消"
          : !layer
            ? "圈内保留，圈外填白 · Shift 加选 · Alt 减选 · I 反选"
            : "Shift 加选 · Alt 减选 · I 反选 · 空格拖动 · 滚轮缩放";
    render();
  }
  function changeLayer(i) {
    picking = false;
    if (i > 0 && !hasMask(0)) return notify("请先画蓝色送图范围，或点击整张送图。");
    if (i === 2 && !hasMask(1)) return notify("请先在绿色上下文层画出参考范围。");
    poly = drag = null;
    origin = false;
    layer = i;
    proof = false;
    tool = lastTool(i);
    op = !i && (hasMask(0) || tool === "rect") ? "set" : "add";
    sync();
  }
  function changeTool(t) {
    picking = false;
    proof = false;
    poly = drag = null;
    tool = t;
    rememberTool(layer, t);
    origin = false;
    sync();
  }
  function render() {
    if (!schedule) schedule = requestAnimationFrame(draw);
  }
  function handles([x, y, r, b]) {
    return [
      [x, y],
      [r, y],
      [r, b],
      [x, b],
    ];
  }
  function draw() {
    schedule = 0;
    g.setTransform(canvas.width / vw, 0, 0, canvas.height / vh, 0, 0);
    g.clearRect(0, 0, vw, vh);
    if (proof) {
      const [x, y, w, h] = dims(box),
        [ow, oh] = resizing?.size || sizeOf(box);
      const ratio = resizing?.ratio || Math.min((vw - 80) / ow, (vh - 80) / oh);
      frame = {
        ratio,
        corners: handles([
          (vw - ow * ratio) / 2,
          (vh - oh * ratio) / 2,
          (vw + ow * ratio) / 2,
          (vh + oh * ratio) / 2,
        ]),
      };
      const dx = Math.floor((ow - w) / 2),
        dy = Math.floor((oh - h) / 2);
      g.save();
      g.translate((vw - ow * ratio) / 2, (vh - oh * ratio) / 2);
      g.scale(ratio, ratio);
      g.translate(dx - x, dy - y);
      // Mask first so fractional zoom does not leave a seam at the tight box.
      g.drawImage(img, x, y, w, h, x, y, w, h);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(masks[0].canvas, 0, 0);
      g.globalCompositeOperation = "destination-over";
      g.fillStyle = "#fff";
      g.fillRect(x - dx, y - dy, ow, oh);
      g.globalCompositeOperation = "source-over";
      paintFill(g, masks[2].canvas, fill);
      g.restore();
      g.fillStyle = "#6cafff";
      g.strokeStyle = "#162944";
      g.lineWidth = 1.5;
      for (const [cx, cy] of frame.corners) {
        g.fillRect(cx - 5, cy - 5, 10, 10);
        g.strokeRect(cx - 5, cy - 5, 10, 10);
      }
      $("#zoom").textContent = Math.round(ratio * 100) + "%";
      return;
    }
    g.translate(ox, oy);
    g.scale(scale, scale);
    g.drawImage(img, 0, 0);
    $("#zoom").textContent = Math.round(scale * 100) + "%";
    if (origin || picking) return;
    const cur = drag?.box || box;
    const [x, y, w, h] = dims(cur);
    paintOverlay(
      g,
      W,
      H,
      cur,
      drag?.box ? null : masks[0].canvas,
      masks[1].canvas,
      masks[2].canvas,
      2 / scale,
      !layer,
    );
    if (!drag?.box) paintFill(g, masks[2].canvas, fill, true);
    g.fillStyle = colors[0];
    if (!layer && solid && tool === "rect" && op === "set")
      for (const [a, b] of handles(cur)) g.fillRect(a - 4 / scale, b - 4 / scale, 8 / scale, 8 / scale);
    const q = poly ? { ...poly, points: [...poly.points, hover || poly.points.at(-1)] } : drag;
    if (q?.points) {
      g.save();
      g.beginPath();
      if (layer) g.rect(x, y, w, h);
      else g.rect(0, 0, W, H);
      g.clip();
      g.strokeStyle = g.fillStyle = q.op === "sub" ? "#fff" : colors[layer];
      g.lineWidth = 1.8 / scale;
      if (path(g, q)) {
        g.globalAlpha = 0.62;
        g.stroke();
      } else {
        g.globalAlpha = 0.28;
        g.fill();
        g.globalAlpha = 1;
        g.stroke();
      }
      g.restore();
    }
    if (hover && (tool === "brush" || tool === "erase")) {
      g.beginPath();
      g.arc(...hover, +$("#size").value / 2, 0, Math.PI * 2);
      g.strokeStyle = "#101217";
      g.lineWidth = 3 / scale;
      g.stroke();
      g.strokeStyle = "white";
      g.lineWidth = 1.3 / scale;
      g.stroke();
    }
  }
  function fit() {
    vw = canvas.clientWidth;
    vh = canvas.clientHeight;
    if (!vw || !vh) return;
    const d = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(vw * d);
    canvas.height = Math.round(vh * d);
    scale = Math.min((vw - 48) / W, (vh - 42) / H);
    ox = (vw - W * scale) / 2;
    oy = (vh - H * scale) / 2;
    render();
  }
  function zoom(f, x = vw / 2, y = vh / 2) {
    const next = clamp(scale * f, Math.min(0.03, scale), Math.max(48, scale));
    ox = x - ((x - ox) * next) / scale;
    oy = y - ((y - oy) * next) / scale;
    scale = next;
    render();
  }
  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return [
      clamp(Math.round((e.clientX - r.left - ox) / scale), 0, W),
      clamp(Math.round((e.clientY - r.top - oy) / scale), 0, H),
    ];
  }
  function closePoly() {
    const p = poly;
    poly = null;
    if (p?.points.length >= 3) commit(p);
    else sync();
  }
  canvas.onwheel = (e) => {
    e.preventDefault();
    if (!drag && !proof) zoom(e.deltaY < 0 ? 1.16 : 1 / 1.16, e.offsetX, e.offsetY);
  };
  canvas.oncontextmenu = (e) => {
    e.preventDefault();
    poly = drag = null;
    sync();
  };
  canvas.onpointerdown = (e) => {
    if (drag || resizing || e.button === 2) return;
    if (proof) {
      if (frame?.corners.some(([cx, cy]) => Math.hypot(cx - e.offsetX, cy - e.offsetY) < 15)) {
        canvas.setPointerCapture(e.pointerId);
        resizing = { ratio: frame.ratio, size: sizeOf(box) };
        return;
      }
      proof = false;
      sync();
      return;
    }
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    const p = pos(e);
    hover = p;
    if (e.button === 1 || space) {
      drag = { pan: true, x: e.clientX - ox, y: e.clientY - oy };
      return;
    }
    if (picking) {
      const color = sampleColor(e);
      if (!color) return notify("请点击图片内的像素。");
      picking = false;
      commit({ tool: "fill", color });
      return;
    }
    origin = false;
    if (!layer && tool === "rect" && op === "set" && !e.shiftKey && !e.altKey) {
      const hs = solid ? handles(box) : [];
      const corner = hs.findIndex(([x, y]) => Math.hypot(x - p[0], y - p[1]) * scale < 11);
      drag = {
        layer,
        base: corner < 0 ? p : hs[(corner + 2) % 4],
        box: box.slice(),
        start: p,
        op: "set",
        tool: "rect",
        move: solid && (e.ctrlKey || e.metaKey),
      };
    } else {
      const q = {
        layer,
        tool,
        points: [p],
        size: +$("#size").value,
        op: tool === "erase" || e.altKey ? "sub" : e.shiftKey ? "add" : op,
      };
      if (tool === "poly") {
        if (!poly) poly = q;
        else if (
          poly.points.length > 2 &&
          Math.hypot(poly.points[0][0] - p[0], poly.points[0][1] - p[1]) * scale < 9
        )
          closePoly();
        else poly.points.push(p);
      } else drag = q;
    }
    sync();
  };
  function update(e) {
    if (resizing) {
      const w = Math.round((2 * Math.abs(e.offsetX - vw / 2)) / resizing.ratio);
      const h = Math.round((2 * Math.abs(e.offsetY - vh / 2)) / resizing.ratio);
      resizing.size = outputSize(box, $("#square").checked, [w, h]);
      [$("#cw").value, $("#ch").value] = resizing.size;
      $("#info").textContent = "送图 " + resizing.size.join(" × ");
      render();
      return;
    }
    if (proof) {
      canvas.style.cursor = frame?.corners.some(
        ([x, y]) => Math.hypot(x - e.offsetX, y - e.offsetY) < 15,
      )
        ? "move"
        : "pointer";
      return;
    }
    if (picking && !drag) {
      swatch(sampleColor(e));
      return;
    }
    const p = pos(e);
    hover = p;
    if (drag?.pan) {
      ox = e.clientX - drag.x;
      oy = e.clientY - drag.y;
    } else if (drag?.move) {
      const [x, y, r, b] = box;
      const dx = clamp(p[0] - drag.start[0], -x, W - r),
        dy = clamp(p[1] - drag.start[1], -y, H - b);
      drag.box = [x + dx, y + dy, r + dx, b + dy];
    } else if (drag?.base) drag.box = rectOf(drag.base, p);
    else if (drag?.points) {
      const list = drag.points;
      if (list.at(-1).join() !== p.join()) list.push(p);
    }
    if (drag?.box) {
      const [w, h] = sizeOf(drag.box);
      $("#info").textContent = "送图 " + w + " × " + h;
    }
    if (drag || poly || tool === "brush" || tool === "erase") render();
  }
  canvas.onpointermove = update;
  canvas.onpointerup = (e) => {
    if (resizing) {
      const next = resizing.size;
      resizing = null;
      setFrame(next);
      return;
    }
    if (!drag) return;
    update(e);
    const q = drag;
    drag = null;
    if (q.pan) return;
    if (q.box && (q.box[0] >= q.box[2] || q.box[1] >= q.box[3])) return sync();
    if (q.tool === "lasso" && q.points.length < 3) return sync();
    if (
      !q.box &&
      q.tool === "rect" &&
      dims(rectOf(q.points[0], q.points.at(-1)))
        .slice(2)
        .includes(0)
    )
      return sync();
    commit(q);
  };
  canvas.onpointercancel = () => {
    resizing = null;
    drag = null;
    sync();
  };
  canvas.onpointerleave = () => {
    hover = null;
    render();
  };
  canvas.ondblclick = () => {
    if (poly) closePoly();
  };
  buttons("[data-layer]").forEach((b) => (b.onclick = () => changeLayer(+b.dataset.layer)));
  buttons("[data-tool]").forEach((b) => (b.onclick = () => changeTool(b.dataset.tool)));
  buttons("[data-op]").forEach(
    (b) =>
      (b.onclick = () => {
        op = b.dataset.op;
        poly = null;
        sync();
      }),
  );
  for (const t of ["all", "invert", "clear"])
    $("#" + t).onclick = () => {
      poly = drag = null;
      proof = false;
      if (t === "all" && layer) {
        if (!hasMask(layer - 1)) return notify("请先画出上一级选区。");
        op = "sub";
        notify("已继承" + (layer === 1 ? "蓝区" : "绿区") + "，圈出想减去的部分即可");
      }
      commit({ layer, tool: t, op: t === "invert" ? "add" : "set" });
    };
  $("#size").oninput = () => {
    $("#px").textContent = $("#size").value + " px";
    render();
  };
  $("#undo").onclick = undo;
  $("#redo").onclick = redo;
  $("#fit").onclick = fit;
  $("#minus").onclick = () => zoom(0.8);
  $("#plus").onclick = () => zoom(1.25);
  $("#proof").onclick = () => {
    if (poly) return notify("请先闭合多边形。");
    picking = false;
    proof = !proof;
    origin = false;
    sync();
  };
  function setFrame(next, square = $("#square").checked) {
    const [w, h] = outputSize(box, square, next);
    if (w * h > 36000000) {
      sync();
      return notify("画布超过 3600 万像素，请减小尺寸。");
    }
    commit({ tool: "frame", target: next, square });
  }
  $("#square").onchange = () => {
    const next = $("#square").checked;
    $("#square").checked = !next;
    setFrame(target, next);
  };
  for (const [i, id] of ["#cw", "#ch"].entries()) {
    const input = $(id);
    input.onchange = () => {
      const value = input.valueAsNumber;
      if (!Number.isSafeInteger(value) || value < 1) {
        sync();
        return notify("请输入正整数。");
      }
      const next = sizeOf(box);
      if (value < +input.min) notify("画布不能裁掉蓝区，已保留完整范围。");
      next[i] = value;
      if ($("#square").checked) next[1 - i] = value;
      setFrame(outputSize(box, $("#square").checked, next));
    };
  }
  $("#autoSize").onclick = () => setFrame(null, false);
  $("#minSize").onclick = () => {
    const [w, h] = sizeOf(box);
    const k = Math.max(1, Math.sqrt(1000000 / (w * h)));
    setFrame([w, h].map((n) => 2 * Math.ceil((n * k) / 2)));
    picking = false;
    proof = true;
    sync();
  };
  $("#pick").onclick = () => {
    if (poly || drag) return notify("请先完成当前绘制。");
    if (!hasMask(2)) return notify("请先圈选红色编辑区。");
    picking = !picking;
    proof = origin = false;
    sync();
  };
  $("#noFill").onclick = () => {
    picking = false;
    commit({ tool: "fill", color: null });
  };
  $("#view").onclick = () => {
    picking = false;
    proof = false;
    origin = !origin;
    sync();
  };
  const observer = new ResizeObserver(fit);
  let closed=false;
  if(job)job.close=()=>close(true);
  function close(applied=false) {
    if(closed)return;
    closed=true;
    if(job&&!applied&&!job.finished)job.cancel();
    observer.disconnect();
    cancelAnimationFrame(schedule);
    clearTimeout(timer);
    win.removeEventListener("keydown", key, true);
    win.removeEventListener("keyup", key, true);
    win.removeEventListener("blur", blur);
    modal.close();
    host.remove();
    for (const c of masks) c.canvas.width = 0;
    canvas.width = 0;
  }
  function cancel() {
    if (
      (!history.length && $("#square").checked === !!(initial && saved.square)) ||
      confirm("放弃本次尚未保存的选区？")
    )
      close();
  }
  $("#cancel").onclick = cancel;
  $("#clearAll").onclick=()=>{
    drag=poly=resizing=hover=frame=null;
    picking=proof=false;
    layer=0;tool=lastTool(0);if(tool==="erase")tool="rect";
    op="set";
    commit({tool:"clearAll"});
    notify("已清空三层遮罩，Ctrl + Z 可恢复");
  };
  modal.oncancel = (e) => {
    e.preventDefault();
    cancel();
  };
  $("#save").onclick = async () => {
    if (poly) return notify("请先双击或按 Enter 闭合多边形。");
    if (!hasMask(0)){
      if(!job&&history.at(-1)?.tool==="clearAll"){
        try{await done("",{img});close(true);}catch(e){notify(e.message);}
        return;
      }
      return notify("蓝色送图区为空，请圈选后再保存。");
    }
    const square = $("#square").checked;
    const [w, h] = sizeOf(box);
    if (w * h > 36000000) return notify("画布超过 3600 万像素，请减小尺寸。");
    if (!hasMask(1)) return notify("上下文为空，请在第 2 层框选参考区。");
    if (!hasMask(2)) return notify("编辑区为空，请在绿色范围内圈选需要修改的部分。");
    try {
      const blue = masks[0].canvas.toDataURL(),
        context = masks[1].canvas.toDataURL(),
        edit = masks[2].canvas.toDataURL();
      if ([blue, context, edit].some((s) => s.length > 32000000 || !s.startsWith("data:image/png;")))
        throw Error("遮罩过大，请缩小图片或简化选区。");
      await done(
        JSON.stringify({
          v: 3,
          name,
          size: [W, H],
          box,
          blue,
          solid,
          square,
          canvas: target,
          fill,
          context,
          edit,
        }),
        {
          img,
          layers: masks.map((c) => c.canvas),
        },
      );
      close(true);
    } catch (e) {
      notify(e.message);
    }
  };
  function blur() {
    space = false;
    resizing = null;
    drag = null;
    render();
  }
  function key(e) {
    e.stopImmediatePropagation();
    const k = e.key.toLowerCase(),
      ctrl = e.ctrlKey || e.metaKey;
    if (e.target?.type === "number") {
      if (e.type === "keydown" && k === "s" && ctrl) {
        e.preventDefault();
        canvas.focus();
        $("#save").click();
        return;
      }
      if (e.type === "keydown" && (k === "escape" || k === "enter")) {
        e.preventDefault();
        if (k === "escape") sync();
        canvas.focus();
      }
      return;
    }
    if (k === " ") space = e.type === "keydown";
    if (e.type === "keyup" || k === "tab") return;
    if (k === "enter" && host.contentDocument.activeElement?.tagName === "BUTTON" && !poly) return;
    e.preventDefault();
    if (e.repeat && !["[", "]", "z"].includes(k)) return;
    if (k === "escape") {
      if (picking || resizing) {
        picking = false;
        resizing = null;
        sync();
        return;
      }
      if (proof) {
        proof = false;
        sync();
        return;
      }
      if (drag || poly) {
        drag = poly = null;
        sync();
      } else cancel();
    } else if (drag || resizing) return;
    else if (ctrl && k === "s") $("#save").click();
    else if (ctrl && k === "z") e.shiftKey ? redo() : undo();
    else if (ctrl && k === "y") redo();
    else if (k === "enter" && poly) closePoly();
    else if (k === "i") $("#invert").click();
    else if (k === "a" && ctrl) $("#all").click();
    else if (ctrl) return;
    else if (k === "q") $("#proof").click();
    else if (k === "v") $("#view").click();
    else if (k === "f") fit();
    else if (["1", "2", "3"].includes(k)) changeLayer(+k - 1);
    else if (k === "[" || k === "]") {
      $("#size").value = +$("#size").value + (k === "]" ? 4 : -4);
      $("#size").oninput();
    } else {
      const t = { l: "lasso", p: "poly", b: "brush", e: "erase", r: "rect" }[k];
      if (t) changeTool(t);
    }
  }
  reset();
  $("#file").textContent = name + "  ·  " + W + " × " + H;
  modal.showModal();
  canvas.focus();
  fit();
  sync();
  observer.observe($("#stage"));
  win.addEventListener("keydown", key, true);
  win.addEventListener("keyup", key, true);
  win.addEventListener("blur", blur);
  if (json && !initial) notify("底图已更换，本次从空选区开始。");
}

app.registerExtension({
  name: "TriRegion.Editor",
  beforeRegisterNodeDef(_nodeType, data) {
    if (data.name === "TriRegionEditor" && Array.isArray(data.output_name))
      backendReady =
        dimensions.every((name, i) => data.output_name[6 + i] === name) &&
        (!data.description || data.description.match(/TriRegion 1\.[789]/));
  },
  nodeCreated(node) {
    if (node.comfyClass==="TriRegionCanvas"){
      const prev=node.onExecuted, draw=node.onDrawForeground;
      node.onExecuted=function(msg){
        prev?.apply(this,arguments);this._report=msg?.tri_report?.[0];this._triPrompt=msg?.tri_prompt?.[0];this.setDirtyCanvas(true,true);
      };
      node.onDrawForeground=function(ctx){
        draw?.call(this,ctx);
        if(this.flags?.collapsed||!this._report)return;
        ctx.save();ctx.fillStyle="#8dddc7";ctx.font="13px sans-serif";
        ctx.fillText("上次运行 · "+this._report,0,-44,this.size[0]);ctx.restore();
      };
      return;
    }
    if (node.comfyClass === "TriRegionRoundInput") return loopControls(node);
    if (node.comfyClass === "TriRegionRoundResult") return collectResult(node);
    if (node.comfyClass === "TriRegionRoundCompare") return installCompare(node);
    if (!isEditor(node)) return;
    const get = (n) => node.widgets?.find((w) => w.name === n);
    const state = get("regions"),
      file = get("image");
    if (!state || (!file && node.comfyClass==="TriRegionEditor")) return;
    state.type = "hidden";
    state.computeSize = () => [0, -4];
    const btn = node.addWidget(
      "button",
      "编辑三区域",
      null,
      async () => {
        if (backendReady === false) return alert(restartHint);
        const name = currentImage(node,file);
        if (!name || typeof name !== "string") return alert("普通外接 IMAGE 请点击运行，图片就绪后自动打开编辑器。使用循环入口时请先选图。");
        try {
          await edit(name, state.value, (raw, ready) => {
            if (!node.graph) throw Error("工作流发生变化，请重新打开编辑器。");
            if (currentImage(node,file) !== name) throw Error("底图已改变，请重新打开编辑器。");
            node.graph?.beforeChange?.();
            const entry=upstream(node,"image_in");
            if(triClass(entry)==="TriRegionRoundInput"){
              entry._triCandidate=null;
              invalidateRound(entry,false);
            }
            state.value = raw;
            state.callback?.(raw);
            refresh(true, ready);
            node.graph?.afterChange?.();
            node.setDirtyCanvas(true, true);
          });
        } catch (e) {
          alert("TriRegion · " + e.message);
        }
      },
      { serialize: false },
    );
    btn.serialize = false;
    if(file)file.label="本地底图（仅未接线时）";
    const refresh = installPreview(node, file, state);
    node._triRefresh=refresh;
    node.setSize([Math.max(node.size[0], 350), Math.max(node.size[1], 500)]);
  },
});
