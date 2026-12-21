import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const s=readFileSync(new URL('../web/tri.js',import.meta.url),'utf8');
assert.match(s,/id="cancel">取消<\/button><button id="clearAll"[^>]*>清空所有遮罩<\/button><button id="save"/);
const fit=new Function('surface','canvas',s.slice(s.indexOf('  function fitPreview()'),s.indexOf('  surface.append(canvas)'))+';fitPreview();');
for(const [width,height] of [[3840,2160],[2560,1080],[500,4000],[1920,1920],[4000,500]]){
 for(const [clientWidth,clientHeight] of [[600,145],[182,762],[300,300],[1024,111]]){
  const canvas={width,height,style:{}};
  fit({clientWidth,clientHeight},canvas);
  const w=parseInt(canvas.style.width),h=parseInt(canvas.style.height);
  assert.ok(w<=clientWidth&&h<=clientHeight&&w>0&&h>0);
  assert.ok(Math.abs(w*height-h*width)<=Math.max(height,width));
 }
}
const fn=s.slice(s.indexOf('  function apply(q)'),s.indexOf('  function sync()'));
const onclick=s.slice(s.indexOf('  $("#clearAll").onclick'),s.indexOf('  modal.oncancel'));
const scenario=new Function('assert',`
let W=120,H=60,box,solid,fill,op,layer,tool,origin,drag,poly,resizing,hover,frame,picking,proof;
const masks=[1,2,3].map(()=>({clearRect(x,y,w,h){this.full=false;assert.equal(w,W);assert.equal(h,H)}}));
const history=[],future=[],btn={},$=()=>btn,sync=()=>{},notify=()=>{},lastTool=()=>"rect";
function reset(){for(const m of masks)m.full=true;box=[1,2,3,4];solid=true;fill="#ff0000"}
${fn}
${onclick}
reset();btn.onclick();
assert.equal(history.length,1);assert.ok(masks.every(m=>!m.full));assert.equal(fill,null);assert.equal(layer,0);
undo();assert.ok(masks.every(m=>m.full));assert.equal(fill,"#ff0000");
redo();assert.ok(masks.every(m=>!m.full));
`);
scenario(assert);
console.log('preview bounds + clear all / undo / redo OK');
