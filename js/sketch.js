/* =========================================================================
   sketch.js — a leather-bound doodle pad for sending hand-drawn messages
   -------------------------------------------------------------------------
   Very 2012: stitched leather, a sheet of yellow legal paper, a wooden tray
   of crayons. Pencil / marker / crayon / eraser, undo, and Send — the doodle
   goes out as a normal image message (so it's encrypted like any photo).
   ========================================================================= */

const COLORS = [
  ["Graphite", "#2b2b2e"], ["Cherry", "#d8262f"], ["Tangerine", "#f27a1a"], ["Lemon", "#f4c80f"],
  ["Grass", "#39a83a"], ["Sky", "#1e8bff"], ["Grape", "#7b43c2"], ["Bubblegum", "#ef6aa8"],
  ["Cocoa", "#7a4a26"], ["Snow", "#ffffff"],
];
const TOOLS = {
  pencil: { label: "Pencil", sizes: [2, 3.5, 6] },
  marker: { label: "Marker", sizes: [8, 14, 22] },
  crayon: { label: "Crayon", sizes: [7, 11, 16] },
  eraser: { label: "Eraser", sizes: [14, 26, 44] },
};
const W = 600, H = 450;          // logical canvas size (sent image is 2x)
const PAPER = "#fdf6c9";

const h = (tag, cls, props = {}) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, props);

/* paint the legal-pad paper: yellow sheet, blue rules, red margin */
function paintPaper(ctx) {
  ctx.save();
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(90,140,210,.35)"; ctx.lineWidth = 1;
  for (let y = 46; y < H; y += 26) { ctx.beginPath(); ctx.moveTo(0, y + .5); ctx.lineTo(W, y + .5); ctx.stroke(); }
  ctx.strokeStyle = "rgba(220,70,70,.45)";
  for (const x of [52, 56]) { ctx.beginPath(); ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, H); ctx.stroke(); }
  ctx.restore();
}

export function openSketch({ onSend, title = "Sketch" } = {}) {
  if (document.querySelector(".sketch-overlay")) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------------- DOM ---------------- */
  const overlay = h("div", "sketch-overlay");
  const pad = h("div", "sketch-pad");
  const head = h("div", "sketch-head");
  const cancel = h("button", "btn", { textContent: "Cancel", type: "button" });
  const send = h("button", "btn blue", { textContent: "Send", type: "button", disabled: true });
  head.append(cancel, h("div", "sketch-title", { textContent: title }), send);

  const paperWrap = h("div", "sketch-paper");
  const ink = h("canvas", "", { width: W * 2, height: H * 2 });     // drawing layer (transparent)
  const bg = h("canvas", "sketch-bg", { width: W * 2, height: H * 2 });
  paperWrap.append(bg, ink, h("div", "sketch-binding"));
  const bctx = bg.getContext("2d"); bctx.scale(2, 2); paintPaper(bctx);
  const ctx = ink.getContext("2d", { willReadFrequently: false }); ctx.scale(2, 2);
  ctx.lineCap = ctx.lineJoin = "round";

  const toolRow = h("div", "sketch-tools");
  const tray = h("div", "sketch-tray");
  const sizeRow = h("div", "sketch-sizes");
  const undoBtn = h("button", "btn", { textContent: "Undo", type: "button", disabled: true });
  const clearBtn = h("button", "btn", { textContent: "Clear", type: "button", disabled: true });
  toolRow.append(...Object.entries(TOOLS).map(([k, t]) => {
    const b = h("button", "sketch-tool tool-" + k, { type: "button", title: t.label, ariaLabel: t.label });
    b.append(h("span", "tip"), h("span", "lbl", { textContent: t.label }));
    b.dataset.tool = k; return b;
  }), h("div", "sketch-spacer"), sizeRow, undoBtn, clearBtn);

  for (const [name, hex] of COLORS) {
    const c = h("button", "sketch-crayon", { type: "button", title: name, ariaLabel: name });
    c.style.setProperty("--c", hex); c.dataset.color = hex; tray.append(c);
  }
  pad.append(head, paperWrap, toolRow, tray);
  overlay.append(pad);
  document.body.append(overlay);
  requestAnimationFrame(() => overlay.classList.add("open"));

  /* ---------------- state ---------------- */
  let tool = "pencil", color = COLORS[0][1], sizeIx = 1;
  const history = [];            // ImageData snapshots for undo
  let drawing = null;            // { last, mid, id }
  let dirty = false;

  function sync() {
    toolRow.querySelectorAll(".sketch-tool").forEach(b => b.classList.toggle("sel", b.dataset.tool === tool));
    tray.querySelectorAll(".sketch-crayon").forEach(b => b.classList.toggle("sel", b.dataset.color === color && tool !== "eraser"));
    sizeRow.innerHTML = "";
    TOOLS[tool].sizes.forEach((s, i) => {
      const b = h("button", "sketch-size" + (i === sizeIx ? " sel" : ""), { type: "button", title: ["Thin", "Medium", "Thick"][i] });
      const dot = h("i"); const d = Math.min(22, 4 + i * 7);
      dot.style.cssText = `width:${d}px;height:${d}px;background:${tool === "eraser" ? "#fff" : color}`;
      b.append(dot); b.onclick = () => { sizeIx = i; sync(); }; sizeRow.append(b);
    });
    undoBtn.disabled = !history.length; clearBtn.disabled = send.disabled = !dirty;
    pad.style.setProperty("--ink", color);
  }
  toolRow.addEventListener("click", e => { const b = e.target.closest(".sketch-tool"); if (b) { tool = b.dataset.tool; sync(); } });
  tray.addEventListener("click", e => {
    const b = e.target.closest(".sketch-crayon"); if (!b) return;
    color = b.dataset.color; if (tool === "eraser") tool = "pencil"; sync();
  });

  /* ---------------- drawing ---------------- */
  const pt = e => { const r = ink.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height, p: e.pressure || .5 }; };
  const width = p => TOOLS[tool].sizes[sizeIx] * (tool === "pencil" ? .7 + p * .6 : 1);

  // marker ink is translucent: redraw the whole stroke over the pre-stroke snapshot each move,
  // so overlapping segments don't stack up into dark beads
  function redrawMarker(pts) {
    ctx.putImageData(history[history.length - 1], 0, 0);
    ctx.save();
    ctx.globalAlpha = .55; ctx.globalCompositeOperation = "multiply";
    ctx.strokeStyle = color; ctx.lineWidth = TOOLS.marker.sizes[sizeIx];
    ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1]; ctx.lineTo(last.x + (pts.length === 1 ? .01 : 0), last.y);
    ctx.stroke(); ctx.restore();
  }

  function stamp(a, b) {        // the stroke segment from a → b in the current tool's style
    ctx.save();
    if (tool === "eraser") ctx.globalCompositeOperation = "destination-out";
    if (tool === "crayon") {
      // waxy: scatter of tiny flecks along the path, leaving paper showing through
      const w = width(b.p), dist = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.max(1, dist / 1.5);
      ctx.fillStyle = color;
      for (let s = 0; s < steps; s++) {
        const t = s / steps, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
        for (let k = 0; k < w * 1.6; k++) {
          const ang = Math.random() * Math.PI * 2, r = Math.random() * w / 2;
          ctx.globalAlpha = .35 + Math.random() * .5;
          ctx.fillRect(x + Math.cos(ang) * r, y + Math.sin(ang) * r, 1.3, 1.3);
        }
      }
    } else {
      ctx.strokeStyle = tool === "eraser" ? "#000" : color;
      ctx.globalAlpha = tool === "pencil" ? .92 : 1;
      ctx.lineWidth = width(b.p);
      ctx.beginPath(); ctx.moveTo(a.mx ?? a.x, a.my ?? a.y);
      // smooth: curve through the midpoints, using the raw point as control
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      ctx.quadraticCurveTo(a.x, a.y, mx, my); ctx.stroke();
      b.mx = mx; b.my = my;
    }
    ctx.restore();
  }

  ink.addEventListener("pointerdown", e => {
    if (drawing || e.button > 0) return;
    e.preventDefault(); ink.setPointerCapture(e.pointerId);
    history.push(ctx.getImageData(0, 0, ink.width, ink.height));
    if (history.length > 30) history.shift();
    const p = pt(e); p.mx = p.x; p.my = p.y;
    drawing = { id: e.pointerId, last: p, pts: [p] };
    if (tool === "marker") redrawMarker(drawing.pts);
    else stamp(p, { ...p, x: p.x + .01 });      // a tap makes a dot
    dirty = true; sync();
  });
  ink.addEventListener("pointermove", e => {
    if (!drawing || e.pointerId !== drawing.id) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs.length ? evs : [e]) {
      const p = pt(ev);
      if (tool === "marker") drawing.pts.push(p); else stamp(drawing.last, p);
      drawing.last = p;
    }
    if (tool === "marker") redrawMarker(drawing.pts);
  });
  const end = e => { if (drawing && e.pointerId === drawing.id) drawing = null; };
  ink.addEventListener("pointerup", end); ink.addEventListener("pointercancel", end);

  undoBtn.onclick = () => {
    const snap = history.pop(); if (!snap) return;
    ctx.putImageData(snap, 0, 0);
    dirty = hasInk(); sync();
  };
  clearBtn.onclick = () => {
    history.push(ctx.getImageData(0, 0, ink.width, ink.height));
    const wipe = () => { ctx.clearRect(0, 0, W, H); dirty = false; sync(); };
    if (reduce) return wipe();
    paperWrap.classList.add("tear"); setTimeout(() => { wipe(); paperWrap.classList.remove("tear"); }, 380);
  };
  function hasInk() {
    const d = ctx.getImageData(0, 0, ink.width, ink.height).data;
    for (let i = 3; i < d.length; i += 64) if (d[i]) return true;
    return false;
  }

  /* ---------------- send / close ---------------- */
  function close() {
    document.removeEventListener("keydown", onKey);
    overlay.classList.remove("open");
    setTimeout(() => overlay.remove(), reduce ? 0 : 220);
  }
  function onKey(e) {
    if (e.key === "Escape") { e.preventDefault(); tryClose(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undoBtn.onclick(); }
  }
  function tryClose() { if (!dirty || confirm("Throw away this sketch?")) close(); }
  document.addEventListener("keydown", onKey);
  cancel.onclick = tryClose;
  overlay.addEventListener("pointerdown", e => { if (e.target === overlay) tryClose(); });

  send.onclick = async () => {
    if (!dirty) return;
    send.disabled = true; send.textContent = "Sending…";
    // flatten paper + ink into one JPEG
    const out = h("canvas", "", { width: ink.width, height: ink.height });
    const o = out.getContext("2d"); o.drawImage(bg, 0, 0); o.drawImage(ink, 0, 0);
    const blob = await new Promise(r => out.toBlob(r, "image/jpeg", .88));
    const file = new File([blob], "sketch.jpg", { type: "image/jpeg" });
    try {
      await onSend?.(file);
      if (!reduce) { paperWrap.classList.add("fly"); await new Promise(r => setTimeout(r, 360)); }
      close();
    } catch (err) {
      alert(err?.message || "Couldn’t send that sketch.");
      send.disabled = false; send.textContent = "Send";
    }
  };

  sync();
}
