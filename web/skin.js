import { bar, buildSelection, selectStyles } from "./selection.js";
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const styles = `
*{box-sizing:border-box}
dialog{font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif;color:#eef2f6;background:#15191e;border:1px solid #434b57;border-radius:17px;width:min(1360px,96vw);max-width:98vw;height:min(880px,94vh);padding:0;box-shadow:0 24px 100px #0009;color-scheme:dark}
dialog[open]{display:flex;flex-direction:column}dialog::backdrop{background:#05080bde}
header,footer,nav,.title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,footer{padding:14px 20px;border-bottom:1px solid #313842}
footer{border-bottom:none;border-top:1px solid #313842}
strong{font-size:17px}small,span{color:#aab5c2;font-size:13px}
i{margin-left:auto}
button{font:inherit;border:1px solid #404956;border-radius:8px;color:#e7efff;background:#272d36;cursor:pointer;padding:6px 13px}
button:hover,button.on{background:#334760;border-color:#7cb8ff}
#save{background:#93c5ff;color:#111a27;font-weight:650;border:none;padding:8px 20px}
button:disabled{opacity:.45;cursor:default}
main{display:flex;flex:1;min-height:0;gap:12px;padding:14px 18px;overflow:auto}
section{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px}
.title{height:34px;font-weight:600}b{color:#90e2cd}section+section b{color:#ffbb80}
.stage{background:#0b0e12;flex:1;min-height:160px;display:grid;place-items:center;overflow:hidden;border-radius:9px;position:relative}
canvas{position:absolute;touch-action:none;cursor:crosshair}
aside{width:246px;padding:14px 15px;background:#20262e;border-radius:10px;overflow:auto}
label{display:block;margin:14px 0 2px}output{float:right;font-variant-numeric:tabular-nums;color:#aad2ff}
input{accent-color:#8cc2ff;width:100%;margin:4px 0}
hr{border:0;border-top:1px solid #39424d;margin:16px 0}
#delta{font:13px/2 monospace;color:#bbe4ff}#note{flex:1;min-width:180px}#note.warn{color:#ffc484}
@media(max-width:900px){main{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:minmax(260px,1fr) auto}aside{grid-column:1/-1;width:100%;overflow:visible}.title{height:auto}small{display:none}}
`;
const fields = [
  ["strength", "自动匹配颜色", 0, 1, 0.01, 0.85],
  ["lightness", "自动匹配亮度", 0, 1, 0.01, 0],
  ["L_shift", "亮度　暗 ↔ 亮", -20, 20, 0.1, 0],
  ["a_shift", "色调　绿 ↔ 红", -20, 20, 0.1, 0],
  ["b_shift", "色温　蓝 ↔ 黄", -20, 20, 0.1, 0],
];
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const linear = Float32Array.from({ length: 256 }, (_, i) =>
  i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
);
const srgb = Uint8ClampedArray.from(
  { length: 4097 },
  (_, i) =>
    255 *
    (i / 4096 <= 0.0031308
      ? (12.92 * i) / 4096
      : 1.055 * (i / 4096) ** (1 / 2.4) - 0.055),
);
const encode = (v) => srgb[Math.round(clamp(v) * 4096)];
const f = (t) => (t > 0.00885645 ? Math.cbrt(t) : 7.787037 * t + 16 / 116);
const inv = (t) => (t > 6 / 29 ? t * t * t : (t - 16 / 116) / 7.787037);

function colors(data) {
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const r = linear[data[i]],
      g = linear[data[i + 1]],
      b = linear[data[i + 2]];
    const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
    const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
    const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
    out[i] = 116 * y - 16;
    out[i + 1] = 500 * (x - y);
    out[i + 2] = 200 * (y - z);
  }
  return out;
}
async function load(file) {
  const img = new Image();
  img.src = api.apiURL(
    "/view?" +
      new URLSearchParams({
        filename: file.filename,
        type: file.type,
        subfolder: file.subfolder || "",
      }),
  );
  await img.decode();
  const cv = document.createElement("canvas");
  cv.width = img.width;
  cv.height = img.height;
  const ctx = cv.getContext("2d");
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, img.width, img.height);
}
function median(data, w, h, box, mask) {
  const [x, y, r, b] = box;
  const pts = [[], [], []];
  const step = Math.max(
    1,
    Math.floor(Math.sqrt(((r - x) * w * (b - y) * h) / 30000)),
  );
  for (let j = Math.floor(y * h); j < Math.ceil(b * h); j += step)
    for (let k = Math.floor(x * w); k < Math.ceil(r * w); k += step) {
      const i = (j * w + k) * 4;
      if (!mask || mask[i + 2] > 127)
        for (let t = 0; t < 3; t++) pts[t].push(data[i + t]);
    }
  if (pts[0].length < 4) return null;
  return pts.map((a) => {
    a.sort((x, y) => x - y);
    return (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2;
  });
}
async function openPanel(node, info, get, job = null) {
  const [base, patch, packed] = await Promise.all(info.files.map(load));
  if (job?.ended) return;
  const solo = info.independent;
  const { width: w, height: h } = base;
  const root = document.createElement("iframe");
  root.title = "TriRegion Skin";
  root.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;border:none;z-index:2147483647;background:transparent";
  document.body.append(root);
  const doc = root.contentDocument,
    sh = doc.body;
  sh.style.cssText = "margin:0;background:transparent";
  try {
    const $ = (s) => sh.querySelector(s);
    sh.innerHTML = `<style>${styles}${selectStyles}</style><dialog aria-label="肤色匹配">
    <header><strong>${solo ? "独立调色" : "肤色匹配"}</strong>${job ? '<b style="color:#ffca85">等待确认</b>' : ""}<span>${solo ? "整图预览" : "局部预览"} · ${info.batch > 1 ? "首张预览，同一设置应用到 " + Number(info.batch) + " 张" : "单张"} · ${info.scope === "优先肤色" ? "优先肤色" : "整个选区"}</span><i></i>
    <button id="reset">重置滑块</button></header>
    ${bar}
    <main>
    <section><div class="title"><b>01　${solo ? (info.hasReference ? "参考图" : "输入图") : "原图"}</b><small id="refHint"></small></div><div class="stage"><canvas id="ref"></canvas></div></section>
    <section><div class="title"><b>02　${solo ? "调色效果" : "回图"}</b><small id="targetHint"></small><i></i><button id="before">看校正前</button><button id="mask">范围</button></div><div class="stage"><canvas id="target"></canvas></div></section>
    <aside><strong>匹配强度</strong><div id="ranges"></div><hr><span>本次校正量</span><div id="delta"></div><small>偏黄时将色温向左调。</small><hr><small style="color:#ff859c">红线　${solo ? (info.masked ? "蒙版范围" : "整图范围") : "原贴回范围"}</small><br><small style="color:#61dfd5">青线　细选边界</small><br><small>${solo ? "暗区保留输入图原色。" : "暗区只贴回，不调色。"}可隐藏轮廓核对效果。</small></aside>
    </main>
    <footer><span id="note"></span><button id="cancel">${job ? "停止本次" : "取消"}</button>${job ? '<button id="skip">跳过调色</button>' : ""}<button id="save">${job ? "确认并继续" : "应用到节点"}</button></footer></dialog>`;
    const dlg = $("dialog"),
      a = base.data,
      p = patch.data,
      mask = packed.data,
      c = colors(p),
      original = colors(a);
    const out = new ImageData(w, h),
      data = out.data;
    const record = JSON.parse(get("samples").value || "{}");
    const changed = !!record.region && record.region !== info.region;
    const boxes = changed ? {} : { ...record };
    const initial = changed ? {} : record;
    delete boxes.selection;
    delete boxes.region;
    let mode = "after",
      auto,
      valid,
      frame = 0;
    const sliders = {};
    for (const [name, label, min, max, step] of fields) {
      if (name === "L_shift")
        $("#ranges").insertAdjacentHTML(
          "beforeend",
          "<hr><strong>手动微调</strong>",
        );
      $("#ranges").insertAdjacentHTML(
        "beforeend",
        `<label for="${name}">${label}<output id="v${name}"></output></label><input id="${name}" type="range" min="${min}" max="${max}" step="${step}">`,
      );
      const el = (sliders[name] = $("#" + name));
      el.value = get(name).value;
      el.oninput = redraw;
    }
    let fresh = false;
    const selection = await buildSelection({
      doc,
      $,
      info,
      packed,
      record: initial,
      redraw,
    });
    function compute() {
      let note = info.fallbackNote,
        warn = false;
      auto = info.fallback;
      if (solo && !info.hasReference && info.source.startsWith("同位置"))
        note = "直接拖动滑块，或切到取样框在同图选择参考色和目标色。";
      valid = true;
      if (boxes.ref || boxes.target) {
        const src = boxes.ref && median(original, w, h, boxes.ref);
        const dst = boxes.target && median(c, w, h, boxes.target, mask);
        if (!src || !dst) {
          note = "请在两张图各框一块皮肤。右框须包含至少 4 个编辑区像素。";
          valid = false;
          warn = true;
        } else {
          auto = src.map((v, i) => clamp(v - dst[i], -24, 24));
          note = "已手动取样 · 取样框只确定颜色，作用范围由蒙版控制";
        }
      }
      if (!mask.some((v, i) => i % 4 === 1 && v > 0)) {
        warn = true;
        note = "没有可校色的像素。请检查蒙版，或切换到「整个选区」后再运行。";
      }
      if (changed) {
        note = "作用范围已变更，已忽略原取样框和细选范围。" + note;
        warn = true;
      }
      $("#note").textContent =
        note +
        (job
          ? "　·　确认后继续当前任务"
          : "　·　应用后请运行工作流输出原尺寸结果");
      $("#note").classList.toggle("warn", warn || note.includes("不足"));
      $("#save").disabled = !valid;
      redraw();
    }
    function drawBox(id, img) {
      const ctx = $("#" + id).getContext("2d");
      ctx.putImageData(img, 0, 0);
      if (!selection.sampling()) {
        if (id === "target" && mode === "after") selection.overlay(ctx);
        return;
      }
      if (!boxes[id]) return;
      ctx.save();
      const [x, y, r, b] = boxes[id];
      ctx.strokeStyle = id === "ref" ? "#52f8c8" : "#ffae66";
      ctx.lineWidth = Math.max(1, w / 260);
      ctx.shadowColor = "black";
      ctx.shadowBlur = 4;
      ctx.strokeRect(x * w, y * h, (r - x) * w, (b - y) * h);
      ctx.restore();
    }
    function redraw(onlyOutline = false) {
      if (onlyOutline !== true) fresh = true;
      if (!frame)
        frame = requestAnimationFrame(() => {
          if (fresh) {
            fresh = false;
            render();
          } else {
            frame = 0;
            drawBox("target", out);
          }
        });
    }
    function render() {
      frame = 0;
      const val = (k) => +sliders[k].value;
      for (const [key] of fields)
        $("#v" + key).textContent = val(key).toFixed(
          key.endsWith("shift") ? 1 : 2,
        );
      const dl = auto[0] * val("lightness") + val("L_shift"),
        da = auto[1] * val("strength") + val("a_shift"),
        db = auto[2] * val("strength") + val("b_shift");
      $("#delta").textContent =
        `L ${dl.toFixed(1)}　a ${da.toFixed(1)}　b ${db.toFixed(1)}`;
      for (let i = 0; i < data.length; i += 4) {
        data[i + 3] = 255;
        const effective = selection.chosen[i >> 2] ? mask[i + 1] : 0;
        if (mode === "mask") {
          data[i] = data[i + 1] = data[i + 2] = effective;
          continue;
        }
        const alpha = mask[i] / 255,
          weight = mode === "after" ? effective / 255 : 0;
        for (let j = i; j < i + 3; j++)
          data[j] = solo ? p[j] : a[j] + alpha * (p[j] - a[j]);
        if (weight) {
          const t = (c[i] + dl + 16) / 116,
            x = 0.95047 * inv(t + (c[i + 1] + da) / 500),
            y = inv(t),
            z = 1.08883 * inv(t - (c[i + 2] + db) / 200);
          data[i] +=
            weight *
            (encode(3.2404542 * x - 1.5371385 * y - 0.4985314 * z) - p[i]);
          data[i + 1] +=
            weight *
            (encode(-0.969266 * x + 1.8760108 * y + 0.041556 * z) - p[i + 1]);
          data[i + 2] +=
            weight *
            (encode(0.0556434 * x - 0.2040259 * y + 1.0572252 * z) - p[i + 2]);
        }
      }
      drawBox("ref", base);
      drawBox("target", out);
    }
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const cv = e.target.firstChild,
          scale = Math.min(e.contentRect.width / w, e.contentRect.height / h);
        cv.style.width = w * scale + "px";
        cv.style.height = h * scale + "px";
      }
    });
    for (const id of ["ref", "target"]) {
      const cv = $("#" + id);
      cv.width = w;
      cv.height = h;
      ro.observe(cv.parentElement);
      let start;
      const point = (e) => {
        const r = cv.getBoundingClientRect();
        return [
          clamp((e.clientX - r.left) / r.width),
          clamp((e.clientY - r.top) / r.height),
        ];
      };
      cv.onpointerdown = (e) => {
        if (!selection.sampling()) {
          if (id === "target") {
            if (mode !== "after") $("#" + mode).click();
            selection.begin(e);
          }
          return;
        }
        if (e.button !== 0) return;
        cv.setPointerCapture(e.pointerId);
        start = point(e);
      };
      cv.onpointermove = (e) => {
        if (!selection.sampling()) return id === "target" && selection.move(e);
        if (!start) return;
        const [x, y] = point(e),
          [u, v] = start;
        boxes[id] = [
          Math.min(x, u),
          Math.min(y, v),
          Math.max(x, u),
          Math.max(y, v),
        ];
        drawBox(id, id === "ref" ? base : out);
      };
      cv.onpointerup = (e) => {
        if (!selection.sampling()) return id === "target" && selection.end(e);
        if (!start) return;
        cv.onpointermove(e);
        start = null;
        const [x, y, r, b] = boxes[id];
        if (r === x || y === b) delete boxes[id];
        compute();
      };
      cv.onpointercancel = () => {
        if (!selection.sampling()) return selection.stop();
        start = null;
        delete boxes[id];
        compute();
      };
    }
    for (const id of ["before", "mask"])
      $("#" + id).onclick = () => {
        mode = mode === id ? "after" : id;
        for (const k of ["before", "mask"])
          $("#" + k).classList.toggle("on", mode === k);
        $("#before").textContent = mode === "before" ? "看校正后" : "看校正前";
        redraw();
      };
    $("#clear").onclick = () => {
      delete boxes.ref;
      delete boxes.target;
      compute();
    };
    $("#reset").onclick = () => {
      for (const [name, , , , d] of fields) sliders[name].value = d;
      redraw();
    };
    const submit = async (action) => {
      if (job?.ended || job?.sending) return;
      let values = {};
      if (action === "apply") {
        if (!valid || (!job && !node?.graph)) return;
        if (selection.unfinished())
          return alert("请先完成当前选区，或按 Esc 取消绘制。");
        let area;
        try {
          area = selection.serialize();
        } catch (e) {
          return alert(e.message);
        }
        const next = { ...boxes, region: info.region };
        if (area) next.selection = area;
        for (const [name] of fields) values[name] = +sliders[name].value;
        values.samples = boxes.ref || area ? JSON.stringify(next) : "";
      }
      if (job) {
        if (
          action === "cancel" &&
          !confirm("停止当前任务？下游不会保存本次结果。")
        )
          return;
        job.sending = true;
        try {
          await reply(job, action, values);
        } catch (e) {
          job.sending = false;
          $("#note").classList.add("warn");
          $("#note").textContent = e.message;
          return;
        }
      }
      try {
        if (action === "apply" && node?.graph) {
          node.graph.beforeChange?.();
          for (const [key, v] of Object.entries(values)) {
            const item = node.widgets?.find((w) => w.name === key);
            if (!item) continue;
            item.value = v;
            item.callback?.(v);
          }
          node.graph.afterChange?.();
          node.setDirtyCanvas(true, true);
        }
      } finally {
        dlg.close();
      }
    };
    $("#cancel").onclick = () => (job ? submit("cancel") : dlg.close());
    $("#save").onclick = () => submit("apply");
    if (job) {
      $("#skip").onclick = () => submit("skip");
      job.close = () => dlg.close();
      dlg.oncancel = (e) => {
        e.preventDefault();
        if (!selection.unfinished())
          $("#note").textContent =
            "当前任务等待确认。请点击确认、跳过或停止本次。";
      };
    }
    dlg.onclose = () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      root.remove();
    };
    if (job?.ended) {
      ro.disconnect();
      cancelAnimationFrame(frame);
      root.remove();
      return;
    }
    dlg.showModal();
    root.contentWindow.focus();
    compute();
  } catch (e) {
    root.remove();
    throw e;
  }
}

const reviews = new Map();
async function reply(job, action, values = {}) {
  const res = await api.fetchApi("/triregion/v1/review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: job.token, action, ...values }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Error(data.error || "ComfyUI 未收到操作，请检查连接。");
  }
}
api.addEventListener("triregion.review_end", ({ detail }) => {
  const active = reviews.get(detail.token);
  if (active) {
    active.ended = true;
    active.close?.();
    reviews.delete(detail.token);
  }
});
api.addEventListener("triregion.review", async ({ detail }) => {
  if (detail?.info?.regions || !detail?.token || reviews.has(detail.token)) return;
  const job = { ...detail, ended: false };
  reviews.set(job.token, job);
  try {
    const expected = job.info.independent
      ? "TriRegionColor"
      : "TriRegionSkinMatch";
    const live = app.graph?.getNodeById?.(job.node);
    const sameGraph =
      !job.info.workflowId ||
      !app.graph?.id ||
      app.graph.id === job.info.workflowId;
    const node = sameGraph && (live?.comfyClass === expected || (job.info.independent && live?.comfyClass==="TriRegionBranchColor")) ? live : null;
    const read = (k) => ({
      value: k === "samples" ? job.info.samples : job.settings[k],
    });
    await openPanel(node, job.info, read, job);
    if (!job.ended) await reply(job, "ready");
  } catch (e) {
    if (!job.ended && !job.close) {
      reviews.delete(job.token);
      console.error("TriRegion 调色预览载入失败，正在等待重新连接。", e);
    }
  }
});

app.registerExtension({
  name: "TriRegion.SkinMatch",
  nodeCreated(node) {
    if (!["TriRegionSkinMatch", "TriRegionColor", "TriRegionBranchColor"].includes(node.comfyClass))
      return;
    const get = (name) => node.widgets?.find((w) => w.name === name);
    const state = get("samples");
    if (!state) return;
    state.type = "hidden";
    state.computeSize = () => [0, -4];
    function currentReference(info){
      if(!info?.referenceBase)return true;
      const port=(n,key)=>n?.getInputNode?.(n.inputs?.findIndex(x=>x.name===key));
      const entry=port(port(node,"reference"),"image_in");
      const name=entry?.widgets?.find(w=>w.name==="image")?.value;
      return name===info.referenceBase;
    }
    let latest,invalidated=false;
    node._triClear=()=>{
      latest=undefined;
      invalidated=true;
      node.imgs=[];
      node.images=[];
      node.setDirtyCanvas?.(true,true);
    };
    const prev = node.onExecuted;
    node.onExecuted = function (msg) {
      prev?.apply(this, arguments);
      latest = msg?.tri_skin?.[0];
      invalidated=!latest||!currentReference(latest);
    };
    const btn = node.addWidget(
      "button",
      "取样与实时调色",
      null,
      async () => {
        const info = invalidated ? null : (latest || app.nodeOutputs?.[node.id]?.tri_skin?.[0]);
        if (!info?.size||!currentReference(info)) return alert("请先运行本轮，载入当前底图和回图。");
        if (
          info.source !== get("source").value ||
          info.scope !== get("scope").value
        )
          return alert("参考来源或作用范围已改变，请先运行一次工作流。");
        try {
          await openPanel(node, info, get);
        } catch (e) {
          alert("无法载入临时预览，请重新运行节点。" + e.message);
        }
      },
      { serialize: false },
    );
    btn.serialize = false;
    const reset = node.addWidget(
      "button",
      "清空取样框",
      null,
      () => {
        node.graph?.beforeChange?.();
        let stored = {};
        try {
          stored = JSON.parse(state.value || "{}");
        } catch {}
        delete stored.ref;
        delete stored.target;
        state.value = stored.selection ? JSON.stringify(stored) : "";
        state.callback?.(state.value);
        node.graph?.afterChange?.();
        node.setDirtyCanvas(true, true);
      },
      { serialize: false },
    );
    reset.serialize = false;
    const inherit = node.addWidget(
      "button",
      node.comfyClass !== "TriRegionSkinMatch" ? "恢复初始范围" : "恢复整个红区",
      null,
      () => {
        node.graph?.beforeChange?.();
        let stored = {};
        try {
          stored = JSON.parse(state.value || "{}");
        } catch {}
        delete stored.selection;
        state.value = stored.ref && stored.target ? JSON.stringify(stored) : "";
        state.callback?.(state.value);
        node.graph?.afterChange?.();
        node.setDirtyCanvas(true, true);
      },
      { serialize: false },
    );
    inherit.serialize = false;
    node.setSize([Math.max(node.size[0], 410), Math.max(node.size[1], 645)]);
  },
});
