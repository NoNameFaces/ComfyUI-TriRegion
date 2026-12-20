import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const dimensions = ["api_width", "api_height"];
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
<button id="cancel">取消</button><button id="save">保存选区</button>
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
<div id="stage"><canvas tabindex="0"></canvas><div id="notice" role="status"></div></div>
<footer><label title="按长边补成正方形，短边两侧填白"><input type="checkbox" id="square">1:1 补白</label><button id="proof" title="检查实际送出的主图，隐藏所有彩色标记">预览送图</button><span id="info"></span><hr><span id="hint"></span><span class="gap"></span>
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
function outputSize(bounds, square) {
  const [, , w, h] = dims(bounds);
  return square ? [Math.max(w, h), Math.max(w, h)] : [w, h];
}
function loadLayers(saved) {
  return Promise.all([
    saved.v === 2 ? loadImage(saved.blue) : null,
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

function installPreview(node, file, state) {
  const wrapper = document.createElement("div");
  wrapper.style.cssText =
    "width:100%;height:100%;display:grid;grid-template-rows:minmax(0,1fr) 18px;overflow:hidden;color:#abb7ca;text-align:center;font:12px/18px sans-serif;";
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "width:100%;height:100%;object-fit:contain;min-height:0;min-width:0;";
  const caption = document.createElement("div");
  wrapper.append(canvas, caption);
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
    const name = file.value,
      raw = state.value;
    if (!force && name === lastFile && raw === lastState) return;
    const token = ++revision;
    lastFile = name;
    lastState = raw;
    canvas.width = 1;
    caption.textContent = name ? "载入预览…" : "请选择图片";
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
      if (token !== revision || file.value !== name || state.value !== raw) return;
      const ratio = Math.min(1, 2048 / Math.max(W, H));
      canvas.width = Math.max(1, Math.round(W * ratio));
      canvas.height = Math.max(1, Math.round(H * ratio));
      const ctx = canvas.getContext("2d");
      ctx.scale(canvas.width / W, canvas.height / H);
      ctx.drawImage(img, 0, 0);
      if (valid) {
        paintOverlay(ctx, W, H, saved.box, ...layers, Math.max(2 / ratio, Math.max(W, H) / 300));
        const [w, h] = outputSize(saved.box, saved.square);
        caption.textContent = "送图 " + w + " × " + h + "  ·  蓝外补白  /  绿：参考  /  红：编辑";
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
    getMinHeight: () => Math.min(360, Math.max(165, node.size[0] * 0.48)),
    surfaces: { panel: "never", canvas: "shown", vueNode: "shown" },
  });
  preview.serialize = false;
  preview.serializeValue = () => undefined;
  node.onDrawBackground = () => {
    if (file.value !== lastFile || state.value !== lastState) refresh();
  };
  const oldCallback = file.callback;
  file.callback = function (...args) {
    const result = oldCallback?.apply(this, args);
    refresh(true);
    return result;
  };
  const oldConfigure = node.onConfigure;
  node.onConfigure = function (...args) {
    const result = oldConfigure?.apply(this, args);
    // Older workflows may replace the registered outputs with their six saved slots.
    if (backendReady && this.outputs?.length === 6 && this.outputs[5].name === "stitch") {
      for (const name of dimensions) this.addOutput(name, "INT");
    }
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
      (saved?.v === 2 &&
        typeof saved.blue === "string" &&
        saved.blue.startsWith("data:image/png;base64,"))) &&
    inputName(saved.name) === inputName(name) &&
    saved.size?.join() === [W, H].join() &&
    [saved.context, saved.edit].every(
      (s) => typeof s === "string" && s.startsWith("data:image/png;base64,"),
    )
  );
}
async function edit(name, json, done) {
  const img = await loadImage(sourceURL(name));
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
  $("#square").checked = !!(initial && saved.v === 2 && saved.square);
  let box,
    layer = initial ? 2 : 0,
    tool = "lasso",
    op = "add";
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
    const [w, h] = outputSize(box, $("#square").checked);
    $("#info").textContent = w ? "送图 " + w + " × " + h : "蓝区为空";
    if (!w) proof = false;
    $("#proof").disabled = !w;
    $("#proof").classList.toggle("on", proof);
    $("#proof").textContent = proof ? "返回编辑" : "预览送图";
    $("#hint").textContent = proof
      ? "仅预览 API 主图 · 点击画面返回"
      : tool === "poly"
        ? "逐点单击，双击或 Enter 闭合 · Esc 取消"
        : !layer
          ? "圈内保留，圈外填白 · Shift 加选 · Alt 减选 · I 反选"
          : "Shift 加选 · Alt 减选 · I 反选 · 空格拖动 · 滚轮缩放";
    render();
  }
  function changeLayer(i) {
    if (i > 0 && !hasMask(0)) return notify("请先画蓝色送图范围，或点击整张送图。");
    if (i === 2 && !hasMask(1)) return notify("请先在绿色上下文层画出参考范围。");
    poly = drag = null;
    origin = false;
    layer = i;
    proof = false;
    tool = "lasso";
    op = !i && hasMask(0) ? "set" : "add";
    sync();
  }
  function changeTool(t) {
    proof = false;
    poly = drag = null;
    tool = t;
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
        [ow, oh] = outputSize(box, $("#square").checked);
      const ratio = Math.min((vw - 44) / ow, (vh - 42) / oh);
      const dx = Math.floor((ow - w) / 2),
        dy = Math.floor((oh - h) / 2);
      g.save();
      g.translate((vw - ow * ratio) / 2, (vh - oh * ratio) / 2);
      g.scale(ratio, ratio);
      g.fillStyle = "#fff";
      g.fillRect(0, 0, ow, oh);
      g.translate(dx - x, dy - y);
      g.drawImage(img, x, y, w, h, x, y, w, h);
      whiten(g, box, masks[0].canvas);
      g.restore();
      $("#zoom").textContent = Math.round(ratio * 100) + "%";
      return;
    }
    g.translate(ox, oy);
    g.scale(scale, scale);
    g.drawImage(img, 0, 0);
    $("#zoom").textContent = Math.round(scale * 100) + "%";
    if (origin) return;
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
    if (drag || e.button === 2) return;
    if (proof) {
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
      const [w, h] = outputSize(drag.box, $("#square").checked);
      $("#info").textContent = "送图 " + w + " × " + h;
    }
    if (drag || poly || tool === "brush" || tool === "erase") render();
  }
  canvas.onpointermove = update;
  canvas.onpointerup = (e) => {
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
        tool = "lasso";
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
    proof = !proof;
    origin = false;
    sync();
  };
  $("#square").onchange = sync;
  $("#view").onclick = () => {
    proof = false;
    origin = !origin;
    sync();
  };
  const observer = new ResizeObserver(fit);
  function close() {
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
  modal.oncancel = (e) => {
    e.preventDefault();
    cancel();
  };
  $("#save").onclick = () => {
    if (poly) return notify("请先双击或按 Enter 闭合多边形。");
    if (!hasMask(0)) return notify("蓝色送图区为空，请圈选后再保存。");
    const square = $("#square").checked;
    if (square && outputSize(box, true)[0] > 6000)
      return notify("补白后图片过大，请关闭 1:1 或缩小蓝区。");
    if (!hasMask(1)) return notify("上下文为空，请在第 2 层框选参考区。");
    if (!hasMask(2)) return notify("编辑区为空，请在绿色范围内圈选需要修改的部分。");
    try {
      const blue = masks[0].canvas.toDataURL(),
        context = masks[1].canvas.toDataURL(),
        edit = masks[2].canvas.toDataURL();
      if ([blue, context, edit].some((s) => s.length > 32000000 || !s.startsWith("data:image/png;")))
        throw Error("遮罩过大，请缩小图片或简化选区。");
      done(JSON.stringify({ v: 2, name, size: [W, H], box, blue, solid, square, context, edit }), {
        img,
        layers: masks.map((c) => c.canvas),
      });
      close();
    } catch (e) {
      notify(e.message);
    }
  };
  function blur() {
    space = false;
    drag = null;
    render();
  }
  function key(e) {
    e.stopImmediatePropagation();
    const k = e.key.toLowerCase(),
      ctrl = e.ctrlKey || e.metaKey;
    if (k === " ") space = e.type === "keydown";
    if (e.type === "keyup" || k === "tab") return;
    if (k === "enter" && host.contentDocument.activeElement?.tagName === "BUTTON" && !poly) return;
    e.preventDefault();
    if (e.repeat && !["[", "]", "z"].includes(k)) return;
    if (k === "escape") {
      if (proof) {
        proof = false;
        sync();
        return;
      }
      if (drag || poly) {
        drag = poly = null;
        sync();
      } else cancel();
    } else if (drag) return;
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
      backendReady = dimensions.every((name, i) => data.output_name[6 + i] === name);
  },
  nodeCreated(node) {
    if (node.comfyClass !== "TriRegionEditor") return;
    const get = (n) => node.widgets?.find((w) => w.name === n);
    const state = get("regions"),
      file = get("image");
    if (!state || !file) return;
    state.type = "hidden";
    state.computeSize = () => [0, -4];
    const btn = node.addWidget(
      "button",
      "编辑三区域",
      null,
      async () => {
        if (backendReady === false) return alert(restartHint);
        const name = file.value;
        if (!name || typeof name !== "string") return alert("请先上传或选择一张图片。");
        try {
          await edit(name, state.value, (raw, ready) => {
            if (!node.graph) throw Error("工作流发生变化，请重新打开编辑器。");
            if (file.value !== name) throw Error("底图已改变，请重新打开编辑器。");
            node.graph?.beforeChange?.();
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
    const refresh = installPreview(node, file, state);
    node.setSize([Math.max(node.size[0], 350), Math.max(node.size[1], 500)]);
  },
});
