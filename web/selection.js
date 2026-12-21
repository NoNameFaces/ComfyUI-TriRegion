import { lastTool, rememberTool } from "./toolPrefs.js";

export const bar = `
<nav class="action">
  <button id="selectMode" class="on">调色选区</button><button id="sampleMode">取样框</button>
  <span class="sep"></span><button id="inherit">恢复整个红区</button>
  <button id="undo" title="Ctrl + Z">撤销</button><button id="redo" title="Ctrl + Y">重做</button>
  <i></i><span id="coverage"></span><button id="edge">隐藏轮廓</button>
</nav>
<nav id="selectTools">
  <button data-tool="rect" title="R">矩形</button><button data-tool="lasso" title="L">自由套索</button><button data-tool="poly" title="P · 双击或回车闭合">多边形</button><button data-tool="brush" title="B">画笔</button><button data-tool="erase" title="E">橡皮</button>
  <span id="radius"><input aria-label="笔刷直径" type="range" id="size" min="1" max="350" value="24"><small id="px"></small></span>
  <span class="sep"></span><button data-op="set">替换</button><button data-op="add">加选</button><button data-op="sub">减选</button>
  <i></i><small id="guide"></small>
</nav>
<nav id="sampleTools" hidden><span>在左侧原图、右侧回图各框一处颜色。取样框不改变调色范围。</span><i></i><button id="clear">恢复自动取样</button></nav>`;

export const selectStyles = `
[hidden]{display:none!important}
nav{border-bottom:1px solid #303842;gap:6px;padding:9px 18px;min-height:52px}
nav button,.title button{font-size:13px;padding:5px 10px}
.sep{width:1px;height:21px;margin:0 6px;background:#424d5e}
#radius{display:inline-flex;align-items:center;gap:6px}#size{width:80px}#px{width:45px}
#coverage{font-variant-numeric:tabular-nums;color:#e3c69e;margin-right:6px}
#ref{cursor:default}#guide{color:#a6b6ca}
#selectTools [data-op].on{border-color:#e4ac68;background:#604532;color:#ffe4c2}
#sampleMode.on{background:#26453e;color:#93e7cc;border-color:#78dcbf}
@media(max-width:1180px){#guide,.title small{display:none}}
`;

function surface(w, h) {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  return cv.getContext("2d", { willReadFrequently: true });
}
function path(ctx, q) {
  const a = q.points,
    first = a[0],
    end = a.at(-1);
  ctx.beginPath();
  if (q.tool === "rect")
    ctx.rect(...first, end[0] - first[0], end[1] - first[1]);
  else {
    ctx.moveTo(...first);
    for (const p of a.slice(1)) ctx.lineTo(...p);
    if (q.tool === "brush" || q.tool === "erase") {
      if (a.length === 1) ctx.lineTo(first[0] + 0.05, first[1]);
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.lineWidth = q.width;
      return true;
    }
    ctx.closePath();
  }
  return false;
}
function paint(ctx, q, w, h) {
  ctx.save();
  if (q.op === "set") ctx.clearRect(0, 0, w, h);
  if (q.op === "sub") ctx.globalCompositeOperation = "destination-out";
  ctx.fillStyle = ctx.strokeStyle = "#fff";
  if (q.tool === "all") ctx.fillRect(0, 0, w, h);
  else if (path(ctx, q)) ctx.stroke();
  else ctx.fill();
  ctx.restore();
}

export async function buildSelection({ doc, $, info, packed, record, redraw }) {
  const cv = $("#target"),
    w = packed.width,
    h = packed.height,
    m = packed.data;
  const [W, H] = info.size;
  const bound = info.independent ? (info.masked ? "输入蒙版" : "全图") : "红区";
  if (info.independent) {
    $("#inherit").textContent = "恢复" + bound;
    $("#sampleTools span").textContent =
      "左图选参考颜色，右图选需要校正的颜色。取样不改变调色范围。";
  }
  const bitmap = surface(w, h),
    border = surface(w, h);
  const chosen = new Uint8Array(w * h);
  const all = (s) => doc.querySelectorAll(s);
  const edits = [],
    future = [];
  let sampling = false,
    tool = lastTool(3),
    op = "set",
    pending = null,
    mouse = null,
    outline = true;
  let saved;
  if (record.selection) {
    if (!record.selection.startsWith("data:image/png;base64,"))
      throw Error("调色选区格式错误");
    saved = new Image();
    saved.src = record.selection;
    await saved.decode();
    if (saved.width !== W || saved.height !== H) throw Error("选区尺寸已变化");
  }
  const baseline = { op: "set", tool: "all" };
  const custom = () => (edits.length ? edits.at(-1).tool !== "all" : !!saved);
  function replay(ctx) {
    ctx.save();
    ctx.scale(ctx.canvas.width / w, ctx.canvas.height / h);
    ctx.clearRect(0, 0, w, h);
    if (saved) ctx.drawImage(saved, 0, 0, w, h);
    else paint(ctx, baseline, w, h);
    for (const q of edits) paint(ctx, q, w, h);
    ctx.restore();
  }
  function serialize() {
    if (!custom()) return null;
    if (!edits.length) return record.selection;
    // Replay at the original ROI size. Python intersects this alpha with the exact red mask.
    const ctx = surface(W, H);
    if (!ctx) throw Error("原尺寸画布过大，请减小编辑范围。");
    replay(ctx);
    const url = ctx.canvas.toDataURL("image/png");
    ctx.canvas.width = 1;
    if (!url.startsWith("data:image/png;base64,") || url.length > 32000000)
      throw Error("无法保存调色选区，请减小编辑范围。");
    return url;
  }
  const inside = (i) => m[i * 4 + 2] > 0;
  function updateMask() {
    const alpha = bitmap.getImageData(0, 0, w, h).data;
    const lines = border.createImageData(w, h);
    let total = 0,
      count = 0;
    for (let i = 0; i < chosen.length; i++) {
      chosen[i] = inside(i) && alpha[i * 4 + 3] >= 128 ? 1 : 0;
      if (inside(i)) total++;
      count += chosen[i];
    }
    for (let i = 0; i < chosen.length; i++) {
      if (!inside(i)) continue;
      const edge =
        i % w === 0 ||
        i % w === w - 1 ||
        i < w ||
        i >= w * (h - 1) ||
        !inside(i - 1) ||
        !inside(i + 1) ||
        !inside(i - w) ||
        !inside(i + w);
      if (edge) lines.data.set([255, 74, 100, 255], i * 4);
      else if (
        chosen[i] &&
        (!chosen[i - 1] || !chosen[i + 1] || !chosen[i - w] || !chosen[i + w])
      )
        lines.data.set([30, 242, 228, 255], i * 4);
      else if (!chosen[i]) lines.data.set([18, 22, 32, 95], i * 4);
    }
    border.putImageData(lines, 0, 0);
    $("#coverage").textContent = !custom()
      ? info.independent
        ? "当前范围 · " + bound
        : "继承整个红区"
      : !count
        ? info.independent
          ? "选区为空 · 保留输入图"
          : "选区为空 · 仅贴回"
        : "已选" +
          bound +
          "的 " +
          ((100 * count) / Math.max(1, total)).toFixed(1) +
          "%";
  }
  function sync() {
    $("#selectMode").classList.toggle("on", !sampling);
    $("#sampleMode").classList.toggle("on", sampling);
    $("#selectTools").hidden = sampling;
    $("#sampleTools").hidden = !sampling;
    $("#ref").style.cursor = sampling ? "crosshair" : "default";
    $("#refHint").textContent = sampling
      ? "框选参考色"
      : info.independent
        ? "用于取色"
        : "参考原图";
    $("#targetHint").textContent = sampling
      ? "框选目标色"
      : "在" + bound + "内细选";
    for (const b of all("[data-tool]"))
      b.classList.toggle("on", b.dataset.tool === tool);
    for (const b of all("[data-op]")) {
      b.classList.toggle(
        "on",
        b.dataset.op === (tool === "erase" ? "sub" : op),
      );
      b.disabled = tool === "erase";
    }
    $("#radius").hidden = tool !== "brush" && tool !== "erase";
    $("#px").textContent = $("#size").value + " px";
    $("#guide").textContent =
      tool === "poly" ? "双击或回车闭合 · Esc 取消" : "Shift 加选 · Alt 减选";
    $("#undo").disabled = !pending && !edits.length;
    $("#redo").disabled = !future.length || !!pending;
    $("#edge").textContent = outline ? "隐藏轮廓" : "显示轮廓";
    redraw();
  }
  function changeMode(value) {
    sampling = value;
    pending = mouse = null;
    sync();
  }
  function changeTool(t) {
    pending = mouse = null;
    tool = t;
    rememberTool(3, t);
    sync();
  }
  function commit(q) {
    pending = null;
    future.length = 0;
    edits.push(q);
    paint(bitmap, q, w, h);
    if (q.tool === "brush" && q.op === "set") op = "add";
    updateMask();
    sync();
  }
  function undo() {
    if (pending) {
      if (pending.tool !== "poly" || pending.points.length <= 1) pending = null;
      else pending.points.pop();
    } else if (edits.length) {
      future.push(edits.pop());
      replay(bitmap);
      updateMask();
    }
    sync();
  }
  function redo() {
    if (!pending && future.length) {
      const q = future.pop();
      edits.push(q);
      paint(bitmap, q, w, h);
      updateMask();
      sync();
    }
  }
  function finish() {
    if (!pending) return;
    const q = pending;
    pending = null;
    const points = q.points;
    if (
      q.tool === "rect" &&
      (Math.abs(points[0][0] - points.at(-1)[0]) < 0.5 ||
        Math.abs(points[0][1] - points.at(-1)[1]) < 0.5)
    )
      return sync();
    if (["lasso", "poly"].includes(q.tool)) {
      if (points.length < 3) return sync();
      const [x, y] = points[0];
      if (
        !points.some(([a, b]) => Math.abs(a - x) > 0.5) ||
        !points.some(([a, b]) => Math.abs(b - y) > 0.5)
      )
        return sync();
    }
    commit(q);
  }
  const point = (e) => {
    const r = cv.getBoundingClientRect();
    return [
      Math.max(0, Math.min(w, ((e.clientX - r.left) * w) / r.width)),
      Math.max(0, Math.min(h, ((e.clientY - r.top) * h) / r.height)),
    ];
  };
  function begin(e) {
    if (e.button !== 0 || !e.isPrimary) return;
    const p = point(e);
    if (tool === "poly" && pending) {
      const [x, y] = pending.points[0];
      if (
        pending.points.length >= 3 &&
        (Math.hypot(x - p[0], y - p[1]) * cv.getBoundingClientRect().width) /
          w <
          8
      )
        return finish();
      pending.points.push(p);
    } else {
      pending = {
        tool,
        op: tool === "erase" || e.altKey ? "sub" : e.shiftKey ? "add" : op,
        width: (+$("#size").value * w) / W,
        points: [p],
      };
      if (tool !== "poly") cv.setPointerCapture(e.pointerId);
    }
    mouse = p;
    sync();
  }
  function move(e) {
    if (!e.isPrimary) return;
    mouse = point(e);
    if (pending && tool !== "poly") {
      if (tool === "rect") pending.points[1] = mouse;
      else if (
        pending.points.at(-1)[0] !== mouse[0] ||
        pending.points.at(-1)[1] !== mouse[1]
      )
        pending.points.push(mouse);
    }
    if (pending || tool === "brush" || tool === "erase") redraw(true);
  }
  function end(e) {
    if (!e.isPrimary || !pending || tool === "poly") return;
    move(e);
    finish();
  }
  function overlay(ctx) {
    if (sampling) return;
    ctx.save();
    const ratio = w / Math.max(cv.getBoundingClientRect().width, 1);
    if (outline) ctx.drawImage(border.canvas, 0, 0);
    if (pending) {
      const q =
        tool === "poly" && mouse
          ? { ...pending, points: [...pending.points, mouse] }
          : pending;
      ctx.strokeStyle = pending.op === "sub" ? "#ff6688" : "#19eee4";
      if (path(ctx, q)) {
        ctx.globalAlpha = 0.55;
        ctx.stroke();
      } else {
        ctx.lineWidth = ratio * 1.6;
        ctx.setLineDash([5 * ratio, 3 * ratio]);
        ctx.stroke();
      }
    }
    if (mouse && (tool === "brush" || tool === "erase")) {
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = ratio;
      ctx.shadowColor = "black";
      ctx.shadowBlur = 2;
      ctx.beginPath();
      ctx.arc(...mouse, (+$("#size").value * w) / W / 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  $("#selectMode").onclick = () => changeMode(false);
  $("#sampleMode").onclick = () => changeMode(true);
  $("#inherit").onclick = () => {
    changeMode(false);
    commit(baseline);
    op = "set";
    sync();
  };
  $("#undo").onclick = undo;
  $("#redo").onclick = redo;
  $("#edge").onclick = () => {
    outline = !outline;
    sync();
  };
  $("#size").oninput = sync;
  for (const b of all("[data-tool]"))
    b.onclick = () => changeTool(b.dataset.tool);
  for (const b of all("[data-op]"))
    b.onclick = () => {
      pending = null;
      op = b.dataset.op;
      sync();
    };
  cv.ondblclick = () => {
    if (!sampling && pending?.tool === "poly") finish();
  };
  cv.onpointerleave = () => {
    mouse = null;
    redraw();
  };
  doc.addEventListener(
    "keydown",
    (e) => {
      const k = e.key.toLowerCase(),
        ctrl = e.ctrlKey || e.metaKey;
      if (k === "escape" && pending) {
        e.preventDefault();
        pending = null;
        sync();
        return;
      }
      if (sampling) return;
      if (ctrl && k === "z") e.shiftKey ? redo() : undo();
      else if (ctrl && k === "y") redo();
      else if (k === "enter" && pending?.tool === "poly") finish();
      else if (ctrl && k === "a") $("#inherit").click();
      else if (!ctrl && !e.altKey && ["l", "p", "b", "e", "r"].includes(k))
        changeTool(
          { l: "lasso", p: "poly", b: "brush", e: "erase", r: "rect" }[k],
        );
      else return;
      e.preventDefault();
    },
    true,
  );
  replay(bitmap);
  updateMask();
  sync();
  return {
    chosen,
    overlay,
    serialize,
    begin,
    move,
    end,
    stop: () => {
      pending = mouse = null;
      sync();
    },
    sampling: () => sampling,
    unfinished: () => !!pending,
  };
}
