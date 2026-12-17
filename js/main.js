import { G, DEFS, getDef, PALETTE, esc, fmtOhm, mcuPinName, PWM_PINS } from './components.js';
import { Sim, pinList, pinAbs, keyPos, rotPt, splitKey, pinMap } from './sim.js';
import { Runtime } from './runtime.js';
import { createEditor } from './editor.js';
import { EXAMPLES, getExample } from './examples.js';
import { Plotter } from './plotter.js';
import { LESSONS, getLesson } from './lessons.js';

const NS = 'http://www.w3.org/2000/svg';
const $ = (s) => document.querySelector(s);
const STORE_KEY = 'circuitstudio.project.v1';
const WIRE_COLORS = ['#e53935', '#222222', '#1e88e5', '#43a047', '#fdd835', '#fb8c00', '#ffffff', '#8e24aa', '#7b4a1e'];
const NAMED_COLORS = { red: '#e53935', black: '#222222', blue: '#1e88e5', green: '#43a047', yellow: '#fdd835', orange: '#fb8c00', white: '#ffffff', purple: '#8e24aa', brown: '#7b4a1e' };
const DEFAULT_CODE = `// 新しいスケッチ
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;

/* ============================== state ============================== */
let project = null;
let sel = null; // {kind:'part'|'wire', id}
const view = { x: 40, y: 20, z: 0.8 };
let draft = null; // {from, pts:[], cur:[x,y], downAt}
let wireColor = WIRE_COLORS[2];
let hoverKey = null;
let mouseClient = { x: 0, y: 0 };
let muted = false;
const undoStack = [], redoStack = [];

const sim = new Sim();
const runtime = new Runtime(sim, {
  serial: (s) => serialWrite(s),
  error: (msg, line) => {
    serialWrite(`⚠ エラー${line ? `（${line}行目）` : ''}: ${msg}\n`, 'err');
    if (line) editor.markError(line);
    toast('エラーがあります。シリアルモニタを確認してください');
  },
  warn: (msg) => serialWrite(`⚠ ${msg}\n`, 'warn'),
  stopped: () => setRunningUI(false),
});

/* ============================== DOM ============================== */
const svg = $('#canvas');
const world = $('#world');
const layerBB = $('#layer-bb'), layerBBPins = $('#layer-bbpins'), layerParts = $('#layer-parts');
const layerWires = $('#layer-wires'), layerPins = $('#layer-pins'), layerDraft = $('#layer-draft');
const tip = $('#tip');
const partEls = new Map();
let pinEls = new Map();

const editor = createEditor($('#editor'), {
  onChange(v) {
    if (!project) return;
    project.code = v;
    scheduleSave();
    if (runtime.running) $('#code-status').textContent = '変更あり — 再実行で反映';
  },
});

/* ============================== project I/O ============================== */
function normalize(p) {
  const out = { version: 1, name: p.name || '', parts: [], wires: [], code: typeof p.code === 'string' ? p.code : DEFAULT_CODE };
  const ids = new Set();
  for (const q of p.parts || []) {
    if (!DEFS[q.type] || ids.has(q.id)) continue;
    ids.add(q.id);
    out.parts.push({ id: String(q.id), type: q.type, x: Math.round(+q.x || 0), y: Math.round(+q.y || 0), rot: (+q.rot || 0) & 3, props: { ...getDef(q.type).defaults, ...(q.props || {}) } });
  }
  const wids = new Set();
  for (const w of p.wires || []) {
    if (!w || !w.a || !w.b) continue;
    let id = w.id || uid('w');
    while (wids.has(id)) id = uid('w');
    wids.add(id);
    const wire = { id, a: w.a, b: w.b, color: NAMED_COLORS[w.color] || w.color || '#1e88e5', pts: Array.isArray(w.pts) ? w.pts.map(([x, y]) => [+x, +y]) : [] };
    if (keyPos(out, wire.a) && keyPos(out, wire.b)) out.wires.push(wire);
  }
  return out;
}
function uid(prefix) { return prefix + Math.random().toString(36).slice(2, 8); }

function loadProject(p, { fit = true, keepHistory = false } = {}) {
  if (runtime.running) stop();
  project = normalize(p);
  sel = null;
  draft = null;
  sim.burned.clear();
  sim.uiState.clear();
  if (!keepHistory) { undoStack.length = 0; redoStack.length = 0; }
  sim.setProject(project);
  editor.value = project.code;
  renderAll();
  renderProps();
  if (fit) fitView();
  save();
}

let saveTimer = null;
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); }
function save() {
  clearTimeout(saveTimer);
  try { localStorage.setItem(STORE_KEY, JSON.stringify(project)); } catch { /* quota */ }
}

function snapshot() {
  undoStack.push(JSON.stringify({ parts: project.parts, wires: project.wires }));
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
}
function restore(json) {
  const s = JSON.parse(json);
  project.parts = s.parts;
  project.wires = s.wires;
  if (sel && !(sel.kind === 'part' ? project.parts : project.wires).some((x) => x.id === sel.id)) sel = null;
  commit();
}
function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify({ parts: project.parts, wires: project.wires }));
  restore(undoStack.pop());
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify({ parts: project.parts, wires: project.wires }));
  restore(redoStack.pop());
}
/** 構造が変わったら呼ぶ */
function commit() {
  sim.rebuild();
  renderAll();
  renderProps();
  save();
}

/* ============================== rendering ============================== */
function applyView() {
  world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.z})`);
}
function toWorld(cx, cy) {
  const r = svg.getBoundingClientRect();
  return [(cx - r.left - view.x) / view.z, (cy - r.top - view.y) / view.z];
}
const snap = (v) => Math.round(v / G) * G;
/* スマホ: 下のタブで 部品 / 回路 / コード を切り替える */
const isMobile = () => window.matchMedia('(max-width: 820px)').matches;
let pendingFit = false;
function setView(v) {
  document.body.classList.remove('mv-parts', 'mv-circuit', 'mv-code');
  document.body.classList.add('mv-' + v);
  for (const b of document.querySelectorAll('#mnav [data-view]')) b.classList.toggle('on', b.dataset.view === v);
  if (v === 'circuit' && pendingFit) fitView();
}
document.body.classList.add('mv-circuit');
$('#mnav').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
const COARSE = window.matchMedia && matchMedia('(pointer: coarse)').matches;

function partTransform(p) { return `translate(${p.x} ${p.y}) rotate(${(p.rot || 0) * 90})`; }

function renderAll() {
  layerBB.innerHTML = '';
  layerParts.innerHTML = '';
  partEls.clear();
  for (const p of project.parts) {
    const d = getDef(p.type);
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'part' + (sel && sel.kind === 'part' && sel.id === p.id ? ' selected' : ''));
    g.setAttribute('transform', partTransform(p));
    g.dataset.id = p.id;
    const body = document.createElementNS(NS, 'g');
    body.setAttribute('class', 'body');
    const s = d.svg(p, sim.accessor(p));
    body.innerHTML = s;
    g.appendChild(body);
    (d.layer === 0 ? layerBB : layerParts).appendChild(g);
    partEls.set(p.id, { g, body, last: s });
  }
  renderPins(true);
  renderWires();
  renderDraft();
}
function renderPartBody(p) {
  const rec = partEls.get(p.id);
  if (!rec) return;
  const s = getDef(p.type).svg(p, sim.accessor(p));
  if (s !== rec.last) { rec.body.innerHTML = s; rec.last = s; }
}
function renderPins(all = true) {
  let a = '', b = '';
  for (const p of project.parts) {
    const d = getDef(p.type);
    const isBB = p.type === 'breadboard';
    if (isBB && !all) continue;
    for (const pin of pinList(p)) {
      const [x, y] = pinAbs(p, pin);
      const key = p.id + '|' + pin.n;
      const s = (d.pinStyle === 'lead' ? `<circle class="pin-dot" cx="${x}" cy="${y}" r="2.2"/>` : '') +
        `<circle class="pin-hit" data-pin="${esc(key)}" cx="${x}" cy="${y}" r="${isBB ? (COARSE ? 9 : 6.5) : (COARSE ? 11 : 7)}"/>`;
      if (isBB) b += s; else a += s;
    }
  }
  layerPins.innerHTML = a;
  if (all) layerBBPins.innerHTML = b;
  pinEls = new Map();
  for (const el of document.querySelectorAll('.pin-hit')) pinEls.set(el.dataset.pin, el);
  applyPinHighlight();
}
function wirePoints(w) {
  const a = keyPos(project, w.a), b = keyPos(project, w.b);
  if (!a || !b) return null;
  return [a, ...(w.pts || []), b];
}
function renderWires() {
  let s = '';
  for (const w of project.wires) {
    const pts = wirePoints(w);
    if (!pts) continue;
    const d = 'M' + pts.map((p) => p[0] + ' ' + p[1]).join(' L');
    const isSel = sel && sel.kind === 'wire' && sel.id === w.id;
    const light = /^#(f|e|d)/i.test(w.color) && w.color.length === 7 && w.color !== '#e53935';
    s += `<g class="wire${isSel ? ' selected' : ''}" data-wire="${esc(w.id)}"><path class="wire-hit" d="${d}"/><path class="wire-shadow" d="${d}"/><path class="wire-line" d="${d}" stroke="${esc(w.color)}"/>` +
      `<circle class="wire-end" cx="${pts[0][0]}" cy="${pts[0][1]}" r="3.5" fill="${esc(w.color)}" stroke="${light ? '#555' : 'none'}"/><circle class="wire-end" cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="3.5" fill="${esc(w.color)}" stroke="${light ? '#555' : 'none'}"/></g>`;
  }
  layerWires.innerHTML = s;
}
function renderDraft() {
  if (!draft) { layerDraft.innerHTML = ''; $('#draft-hint').classList.add('hidden'); return; }
  const a = keyPos(project, draft.from);
  if (!a) { draft = null; renderDraft(); return; }
  const pts = [a, ...draft.pts, draft.cur];
  layerDraft.innerHTML = `<path class="draft-line" d="M${pts.map((p) => p[0] + ' ' + p[1]).join(' L')}" stroke="${esc(draftColor())}"/>` +
    draft.pts.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="${esc(draftColor())}"/>`).join('');
  $('#draft-hint').classList.remove('hidden');
}
function updateDynamic() {
  for (const p of project.parts) {
    const d = getDef(p.type);
    if (d.dynamic) renderPartBody(p);
  }
}

/* ---------- pin hover / highlight ---------- */
function applyPinHighlight() {
  for (const el of document.querySelectorAll('.pin-hit.hl, .pin-hit.draft-from')) el.classList.remove('hl', 'draft-from');
  if (hoverKey) {
    const ni = sim.net.netOf.get(hoverKey);
    if (ni !== undefined) for (const k of sim.net.netPins[ni]) { const el = pinEls.get(k); if (el) el.classList.add('hl'); }
  }
  if (draft) { const el = pinEls.get(draft.from); if (el) el.classList.add('draft-from'); }
}
function pinInfo(key) {
  const [id, n] = splitKey(key);
  const part = project.parts.find((p) => p.id === id);
  if (!part) return null;
  const pin = pinMap(part.type).get(n);
  return { part, pin, def: getDef(part.type) };
}
function updateTip() {
  if (!hoverKey) { tip.classList.add('hidden'); return; }
  const info = pinInfo(hoverKey);
  if (!info) { tip.classList.add('hidden'); return; }
  const nv = sim.netVoltage(hoverKey);
  const ni = sim.net.netOf.get(hoverKey);
  const conn = ni !== undefined ? sim.net.netPins[ni].length - 1 : 0;
  let v = '';
  if (nv) v = nv.floating ? ' <span class="v">（未接続/フローティング）</span>' : ` <span class="v">${nv.v.toFixed(2)} V</span>`;
  tip.innerHTML = `<b>${esc(info.def.label)}</b> ${esc(info.pin.l || info.pin.n)}${v}${conn ? ` <span style="color:#8b98a8">· ${conn}箇所と接続</span>` : ''}`;
  const r = $('#stage').getBoundingClientRect();
  tip.style.left = Math.min(r.width - 240, mouseClient.x - r.left + 14) + 'px';
  tip.style.top = mouseClient.y - r.top + 16 + 'px';
  tip.classList.remove('hidden');
}

/* ============================== view ============================== */
function partBounds(p) {
  const bb = getDef(p.type).bbox || { x: -10, y: -10, w: 20, h: 20 };
  const cs = [[bb.x, bb.y], [bb.x + bb.w, bb.y], [bb.x, bb.y + bb.h], [bb.x + bb.w, bb.y + bb.h]].map(([x, y]) => rotPt(x, y, p.rot || 0));
  const xs = cs.map((c) => c[0] + p.x), ys = cs.map((c) => c[1] + p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function fitView() {
  const r = svg.getBoundingClientRect();
  if (!r.width) { pendingFit = true; return; }
  pendingFit = false;
  if (!project.parts.length) { view.x = r.width / 2; view.y = r.height / 2; view.z = 1; applyView(); return; }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of project.parts) { const b = partBounds(p); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
  for (const w of project.wires) for (const [x, y] of w.pts || []) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const pad = 40;
  const fit = (left, top) => {
    const W = r.width - left, H = r.height - top - 26;
    const z = Math.min(1.6, Math.max(0.2, Math.min((W - pad * 2) / (x1 - x0), (H - pad * 2) / (y1 - y0))));
    return { z, x: left + (W - (x1 - x0) * z) / 2 - x0 * z, y: top + (H - (y1 - y0) * z) / 2 - y0 * z };
  };
  let f = fit(0, 0);
  // 課題カードが出ているときは、その右側（狭ければカードをたたんで下側）に収める
  const card = $('#lesson');
  if (!card.classList.contains('hidden')) {
    const left = card.getBoundingClientRect().right - r.left;
    f = r.width - left >= 320 ? fit(left, 0) : f;
    if (f.z < 0.55) {
      if (!card.dataset.min) { card.dataset.min = '1'; renderLesson(); }
      f = fit(0, card.getBoundingClientRect().bottom - r.top);
    }
  }
  view.z = f.z;
  view.x = f.x;
  view.y = f.y;
  applyView();
}
function zoomAt(cx, cy, factor) {
  const r = svg.getBoundingClientRect();
  const nz = Math.min(4, Math.max(0.15, view.z * factor));
  const px = cx - r.left, py = cy - r.top;
  view.x = px - ((px - view.x) * nz) / view.z;
  view.y = py - ((py - view.y) * nz) / view.z;
  view.z = nz;
  applyView();
}

/* ============================== editing ops ============================== */
function addPart(type, wx, wy) {
  if (type === 'mcu' && project.parts.some((p) => p.type === 'mcu')) { toast('マイコンボードは1つまで配置できます'); return; }
  const d = getDef(type);
  const bb = d.bbox;
  snapshot();
  const p = { id: uid(type.slice(0, 3)), type, x: snap(wx - (bb.x + bb.w / 2)), y: snap(wy - (bb.y + bb.h / 2)), rot: 0, props: JSON.parse(JSON.stringify(d.defaults)) };
  project.parts.push(p);
  sel = { kind: 'part', id: p.id };
  commit();
}
function deleteSelection() {
  if (!sel) return;
  snapshot();
  if (sel.kind === 'part') {
    project.parts = project.parts.filter((p) => p.id !== sel.id);
    project.wires = project.wires.filter((w) => !w.a.startsWith(sel.id + '|') && !w.b.startsWith(sel.id + '|'));
    sim.uiState.delete(sel.id);
  } else project.wires = project.wires.filter((w) => w.id !== sel.id);
  sel = null;
  commit();
}
function rotateSelection() {
  const p = selectedPart();
  if (!p) return;
  snapshot();
  p.rot = ((p.rot || 0) + 1) & 3;
  commit();
}
function duplicateSelection() {
  const p = selectedPart();
  if (!p || p.type === 'mcu') return;
  snapshot();
  const q = { ...JSON.parse(JSON.stringify(p)), id: uid(p.type.slice(0, 3)), x: p.x + 2 * G, y: p.y + 2 * G };
  project.parts.push(q);
  sel = { kind: 'part', id: q.id };
  commit();
}
function selectedPart() { return sel && sel.kind === 'part' ? project.parts.find((p) => p.id === sel.id) : null; }
function selectedWire() { return sel && sel.kind === 'wire' ? project.wires.find((w) => w.id === sel.id) : null; }
function select(s) {
  sel = s;
  for (const [id, rec] of partEls) rec.g.classList.toggle('selected', !!(s && s.kind === 'part' && s.id === id));
  renderWires();
  renderProps();
}

function draftColor() {
  if (!draft) return wireColor;
  const n = splitKey(draft.from)[1];
  if (/^(GND|-|K|C|COM|T-|B-)/.test(n)) return '#222222';
  if (/^(5V|3V3|\+|VCC|T\+|B\+)/.test(n)) return '#e53935';
  return wireColor;
}
function startDraft(key, wpt) { draft = { from: key, pts: [], cur: wpt }; select(null); applyPinHighlight(); renderDraft(); }
let lastWireAt = 0, lastPointerType = 'mouse';
function finishDraft(key) {
  if (!draft) return;
  if (key === draft.from) { draft = null; renderDraft(); applyPinHighlight(); return; }
  const exists = project.wires.some((w) => (w.a === draft.from && w.b === key) || (w.b === draft.from && w.a === key));
  if (!exists) {
    snapshot();
    project.wires.push({ id: uid('w'), a: draft.from, b: key, color: draftColor(), pts: draft.pts });
    lastWireAt = performance.now();
  }
  draft = null;
  commit();
}
function cancelDraft() { draft = null; renderDraft(); applyPinHighlight(); }
$('#draft-cancel').addEventListener('click', cancelDraft);

/* ============================== pointer ============================== */
let drag = null; // {mode, ...}
svg.addEventListener('contextmenu', (e) => { e.preventDefault(); if (draft) cancelDraft(); });
// タッチ: 2本指でピンチズーム・パン
const touches = new Map();
function pinchState() {
  const [a, b] = [...touches.values()];
  const r = svg.getBoundingClientRect();
  return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top };
}
function endDragForPinch() {
  const d = drag;
  drag = null;
  if (!d) return;
  if (d.mode === 'part' && d.moved) commit();
  else if (d.mode === 'press') { sim.ui(d.part).pressed = false; sim.dirty = true; }
  else if (d.mode === 'knob') save();
  else if (d.mode === 'wire' && draft && !draft.pts.length) cancelDraft();
}
svg.addEventListener('pointerdown', (e) => {
  lastPointerType = e.pointerType;
  if (e.pointerType === 'touch') {
    if (e.isPrimary) touches.clear(); // 新しいジェスチャー（取りこぼした指の情報を捨てる）
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      endDragForPinch();
      const st = pinchState();
      drag = { mode: 'pinch', d0: st.d, z0: view.z, wx: (st.cx - view.x) / view.z, wy: (st.cy - view.y) / view.z };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    if (touches.size > 2) return;
  }
  svg.focus({ preventScroll: true });
  const [wx, wy] = toWorld(e.clientX, e.clientY);
  const t = e.target;
  if (e.button === 1 || (e.button === 0 && spaceDown)) { startPan(e); return; }
  if (e.button !== 0) return;
  const pinEl = t.closest('.pin-hit');
  const wireEl = t.closest('[data-wire]');
  const partEl = t.closest('.part');
  const actEl = t.closest('[data-act]');

  if (pinEl) {
    const key = pinEl.dataset.pin;
    if (draft) finishDraft(key);
    else { startDraft(key, [wx, wy]); drag = { mode: 'wire', key, sx: e.clientX, sy: e.clientY }; svg.setPointerCapture(e.pointerId); }
    e.preventDefault();
    return;
  }
  if (draft) {
    // 配線の端（ブレッドボードの穴など）をクリックしたらそこへ接続
    const near = nearWireEnd(wireEl, wx, wy);
    if (near) { finishDraft(near); return; }
    draft.pts.push([snap(wx), snap(wy)]);
    renderDraft();
    return;
  }
  if (actEl && partEl) {
    const part = project.parts.find((p) => p.id === partEl.dataset.id);
    if (part) { startAct(part, actEl.dataset.act, e); return; }
  }
  if (wireEl) {
    const near = nearWireEnd(wireEl, wx, wy);
    if (near) { startDraft(near, [wx, wy]); drag = { mode: 'wire', key: near, sx: e.clientX, sy: e.clientY }; svg.setPointerCapture(e.pointerId); return; }
    select({ kind: 'wire', id: wireEl.dataset.wire });
    return;
  }
  if (partEl) {
    const part = project.parts.find((p) => p.id === partEl.dataset.id);
    if (!part) return;
    if (!(sel && sel.kind === 'part' && sel.id === part.id)) select({ kind: 'part', id: part.id });
    drag = { mode: 'part', part, ox: wx - part.x, oy: wy - part.y, moved: false, sx: e.clientX, sy: e.clientY };
    svg.setPointerCapture(e.pointerId);
    return;
  }
  if (sel) select(null);
  startPan(e);
});
function nearWireEnd(wireEl, wx, wy) {
  if (!wireEl) return null;
  const w = project.wires.find((x) => x.id === wireEl.dataset.wire);
  if (!w) return null;
  for (const k of [w.a, w.b]) {
    const p = keyPos(project, k);
    if (p && Math.hypot(p[0] - wx, p[1] - wy) < 9) return k;
  }
  return null;
}
function startPan(e) {
  drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
  svg.classList.add('panning');
  svg.setPointerCapture(e.pointerId);
}
function startAct(part, act, e) {
  if (!(sel && sel.kind === 'part' && sel.id === part.id)) select({ kind: 'part', id: part.id });
  if (act === 'press') {
    sim.ui(part).pressed = true;
    sim.dirty = true;
    drag = { mode: 'press', part };
  } else if (act === 'toggle') {
    snapshot();
    part.props.on = !part.props.on;
    sim.dirty = true;
    renderPartBody(part);
    renderProps();
    save();
  } else if (act.startsWith('drag:')) {
    snapshot();
    const k = act.slice(5);
    drag = { mode: 'knob', part, k, sx: e.clientX, sy: e.clientY, v0: +part.props[k] || 0 };
  }
  svg.setPointerCapture(e.pointerId);
}
svg.addEventListener('pointermove', (e) => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (drag && drag.mode === 'pinch') {
    if (touches.size < 2) return;
    const st = pinchState();
    view.z = Math.min(4, Math.max(0.15, (drag.z0 * st.d) / drag.d0));
    view.x = st.cx - drag.wx * view.z;
    view.y = st.cy - drag.wy * view.z;
    applyView();
    return;
  }
  mouseClient = { x: e.clientX, y: e.clientY };
  const [wx, wy] = toWorld(e.clientX, e.clientY);
  if (draft) { draft.cur = [wx, wy]; renderDraft(); }
  if (!drag) { updateTip(); return; }
  if (drag.mode === 'pan') {
    view.x = drag.vx + e.clientX - drag.sx;
    view.y = drag.vy + e.clientY - drag.sy;
    applyView();
  } else if (drag.mode === 'part') {
    const p = drag.part;
    const nx = snap(wx - drag.ox), ny = snap(wy - drag.oy);
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
    if (!drag.moved) { snapshot(); drag.moved = true; }
    if (nx !== p.x || ny !== p.y) {
      p.x = nx; p.y = ny;
      partEls.get(p.id).g.setAttribute('transform', partTransform(p));
      renderPins(p.type === 'breadboard');
      renderWires();
    }
  } else if (drag.mode === 'knob') {
    const dv = (e.clientX - drag.sx - (e.clientY - drag.sy)) / 160;
    drag.part.props[drag.k] = Math.round(Math.max(0, Math.min(1, drag.v0 + dv)) * 100) / 100;
    sim.dirty = true;
    renderPartBody(drag.part);
    syncPropsInputs();
  }
});
svg.addEventListener('pointerup', (e) => {
  touches.delete(e.pointerId);
  if (drag && drag.mode === 'pinch') { if (!touches.size) drag = null; return; }
  const d = drag;
  drag = null;
  svg.classList.remove('panning');
  if (!d) return;
  if (d.mode === 'part' && d.moved) commit();
  else if (d.mode === 'press') { sim.ui(d.part).pressed = false; sim.dirty = true; }
  else if (d.mode === 'knob') save();
  else if (d.mode === 'wire' && draft && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 8) {
    // ピンからドラッグして別のピンで離した場合
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const pinEl = el && el.closest && el.closest('.pin-hit');
    if (pinEl && pinEl.dataset.pin !== d.key) finishDraft(pinEl.dataset.pin);
    else {
      const wEl = el && el.closest && el.closest('[data-wire]');
      const [wx, wy] = toWorld(e.clientX, e.clientY);
      const near = nearWireEnd(wEl, wx, wy);
      if (near && near !== d.key) finishDraft(near);
    }
  }
});
svg.addEventListener('pointercancel', (e) => {
  touches.delete(e.pointerId);
  if (drag && drag.mode === 'press') { sim.ui(drag.part).pressed = false; sim.dirty = true; }
  drag = null;
});
svg.addEventListener('pointerover', (e) => {
  const el = e.target.closest && e.target.closest('.pin-hit');
  const key = el ? el.dataset.pin : null;
  if (key !== hoverKey) { hoverKey = key; applyPinHighlight(); updateTip(); }
});
svg.addEventListener('pointerleave', () => { hoverKey = null; applyPinHighlight(); updateTip(); });
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
}, { passive: false });
svg.addEventListener('dblclick', (e) => {
  const wireEl = e.target.closest('[data-wire]');
  // タッチの連続タップや、作った直後の配線は消さない
  if (lastPointerType === 'touch' || performance.now() - lastWireAt < 600) return;
  if (wireEl && !draft) { select({ kind: 'wire', id: wireEl.dataset.wire }); deleteSelection(); }
});

// palette drag&drop
svg.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
svg.addEventListener('drop', (e) => {
  e.preventDefault();
  const type = e.dataTransfer.getData('text/x-part') || e.dataTransfer.getData('text/plain');
  if (!DEFS[type]) return;
  const [wx, wy] = toWorld(e.clientX, e.clientY);
  addPart(type, wx, wy);
});

/* ============================== keyboard ============================== */
let spaceDown = false;
const isTyping = (el) => el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.tagName === 'SELECT');
window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === 'Enter') { e.preventDefault(); run(); return; }
  if (mod && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(); toast('ブラウザに保存しました（ファイルにするには 💾 保存）'); return; }
  if (e.key === 'Escape') { for (const m of ['#help', '#lessons']) if (!$(m).classList.contains('hidden')) { $(m).classList.add('hidden'); return; } }
  if (isTyping(document.activeElement)) return;
  if (e.key === ' ') { spaceDown = true; e.preventDefault(); return; }
  if (e.key === 'Escape') { if (draft) cancelDraft(); else select(null); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
  if ((e.key === 'r' || e.key === 'R') && !mod) { rotateSelection(); return; }
  if (mod && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redo(); return; }
  if (mod && (e.key === 'd' || e.key === 'D')) { e.preventDefault(); duplicateSelection(); return; }
});
window.addEventListener('keyup', (e) => { if (e.key === ' ') spaceDown = false; });

/* ============================== palette & props ============================== */
function buildPalette() {
  const pal = $('#palette');
  for (const type of PALETTE) {
    const d = getDef(type);
    const bb = d.bbox;
    const dummy = { id: '__pal_' + type, type, x: 0, y: 0, rot: 0, props: { ...d.defaults } };
    const pad = 4;
    const item = document.createElement('div');
    item.className = 'pal-item';
    item.draggable = true;
    item.title = d.desc;
    item.innerHTML = `<svg viewBox="${bb.x - pad} ${bb.y - pad} ${bb.w + pad * 2} ${bb.h + pad * 2}">${d.svg(dummy, sim.accessor(dummy))}</svg><span>${esc(d.label)}</span>`;
    item.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-part', type); e.dataTransfer.setData('text/plain', type); });
    item.addEventListener('click', () => {
      if (isMobile()) setView('circuit');
      const r = svg.getBoundingClientRect();
      const [wx, wy] = toWorld(r.left + r.width / 2 + (Math.random() - 0.5) * 80, r.top + r.height / 2 + (Math.random() - 0.5) * 80);
      addPart(type, wx, wy);
    });
    pal.appendChild(item);
  }
  const wc = $('#wire-colors');
  for (const c of WIRE_COLORS) {
    const s = document.createElement('div');
    s.className = 'swatch' + (c === wireColor ? ' active' : '');
    s.style.background = c;
    s.title = '配線の色';
    s.addEventListener('click', () => {
      wireColor = c;
      for (const x of wc.children) x.classList.toggle('active', x === s);
      const w = selectedWire();
      if (w) { snapshot(); w.color = c; renderWires(); renderProps(); save(); }
    });
    wc.appendChild(s);
  }
}

let propSnap = false;
function updateSelBar() {
  const bar = $('#sel-bar');
  const p = selectedPart(), w = selectedWire();
  bar.classList.toggle('hidden', !p && !w);
  bar.querySelector('[data-cmd=rotate]').hidden = !p;
  bar.querySelector('[data-cmd=dup]').hidden = !p || p.type === 'mcu';
}
function renderProps() {
  updateSelBar();
  const el = $('#props');
  propSnap = false;
  const p = selectedPart();
  const w = selectedWire();
  if (p) {
    const d = getDef(p.type);
    let h = `<h3>${esc(d.label)}</h3><p class="desc">${esc(d.desc)}</p>`;
    for (const f of d.props) {
      const v = p.props[f.k];
      if (f.type === 'select') {
        h += `<div class="field"><label>${esc(f.label)}</label><select data-k="${f.k}">${f.options.map(([ov, ol]) => `<option value="${esc(ov)}"${String(ov) === String(v) ? ' selected' : ''}>${esc(ol)}</option>`).join('')}</select></div>`;
      } else if (f.type === 'ohm') {
        const known = f.options.includes(+v);
        h += `<div class="field"><label>${esc(f.label)}</label><div class="ohm"><select data-k="${f.k}" data-ohm="sel">${f.options.map((ov) => `<option value="${ov}"${+v === ov ? ' selected' : ''}>${fmtOhm(ov)}</option>`).join('')}${known ? '' : `<option value="${esc(v)}" selected>${fmtOhm(+v)}</option>`}</select><input type="number" min="0.1" step="any" data-k="${f.k}" value="${esc(v)}" title="Ω で直接入力"></div></div>`;
      } else if (f.type === 'range') {
        h += `<div class="field"><label>${esc(f.label)}: <span data-show="${f.k}">${fmtRange(f, v)}</span></label><input type="range" min="${f.min}" max="${f.max}" step="${f.step}" value="${v}" data-k="${f.k}"></div>`;
      } else if (f.type === 'check') {
        h += `<div class="field"><label class="chk"><input type="checkbox" data-k="${f.k}"${v ? ' checked' : ''}> ${esc(f.label)}</label></div>`;
      } else if (f.type === 'button' && f.k === '_replace') {
        h += `<div class="field"><button class="btn" data-cmd="replace">🔧 LED を交換する（焼損から復活）</button></div>`;
      }
    }
    if (p.type === 'mcu') h += `<div class="field"><label>ピンの状態</label><div id="pin-state">${pinStateHtml()}</div></div>`;
    h += `<div class="row"><button class="btn" data-cmd="rotate">⟳ 回転 (R)</button>${p.type !== 'mcu' ? '<button class="btn" data-cmd="dup">⧉ 複製</button>' : ''}<button class="btn" data-cmd="delete">🗑 削除</button></div>`;
    el.innerHTML = h;
  } else if (w) {
    const ia = pinInfo(w.a), ib = pinInfo(w.b);
    const nm = (i) => (i ? `${i.def.label} ${i.pin.l || i.pin.n}` : '?');
    el.innerHTML = `<h3>配線</h3><p class="desc">${esc(nm(ia))}<br>↔ ${esc(nm(ib))}</p>
<div class="field"><label>色（上のパレットからも変更可）</label><div class="wire-colors">${WIRE_COLORS.map((c) => `<div class="swatch${c === w.color ? ' active' : ''}" style="background:${c}" data-color="${c}"></div>`).join('')}</div></div>
<div class="row">${w.pts && w.pts.length ? '<button class="btn" data-cmd="straight">折れ点を消す</button>' : ''}<button class="btn" data-cmd="delete">🗑 削除</button></div>`;
  } else {
    el.innerHTML = `<div class="tips"><b>ヒント</b><ul>
<li>ピンをクリック → 別のピンをクリックで配線</li>
<li>部品の足をブレッドボードの穴に重ねると接続</li>
<li><kbd>R</kbd> 回転 / <kbd>Del</kbd> 削除 / ダブルクリックで配線削除</li>
<li>ピンにカーソルを合わせると電圧と接続先を表示</li>
<li>▶ 実行中もボタンやつまみを操作できます</li>
<li>スマホ・タブレット: 2本指でズーム・移動</li></ul></div>`;
  }
}
const fmtRange = (f, v) => (f && f.fmt ? f.fmt(+v) : Math.round(v * 100) + '%');
function pinStateHtml() {
  if (!runtime.running) return '<span class="tips">実行すると各ピンの状態が表示されます</span>';
  let h = '<table class="pin-table">';
  for (let i = 0; i < 20; i++) {
    const ps = runtime.pins[i];
    let s = '<span style="color:#55606d">INPUT</span>';
    if (ps.mode === 2) s = 'PULLUP';
    if (ps.mode === 1) {
      if (ps.tone) s = `<span class="pw">tone ${ps.tone}Hz</span>`;
      else if (ps.pwm != null) s = `<span class="pw">PWM ${Math.round(ps.pwm * 255)}</span>`;
      else s = ps.val ? '<span class="hi">HIGH</span>' : '<span class="lo">LOW</span>';
    }
    if (runtime.servos.has(i)) s = `<span class="pw">Servo ${Math.round(runtime.servos.get(i))}°</span>`;
    if (i % 2 === 0) h += '<tr>';
    h += `<td>${mcuPinName(i)}${PWM_PINS.has(i) ? '~' : ''}</td><td>${s}</td>`;
    if (i % 2 === 1) h += '</tr>';
  }
  return h + '</table>';
}
function syncPropsInputs() {
  const p = selectedPart();
  if (!p) return;
  for (const inp of document.querySelectorAll('#props input[type=range]')) {
    inp.value = p.props[inp.dataset.k];
    const sh = document.querySelector(`#props [data-show="${inp.dataset.k}"]`);
    if (sh) sh.textContent = fmtRange(getDef(p.type).props.find((x) => x.k === inp.dataset.k), p.props[inp.dataset.k]);
  }
  for (const inp of document.querySelectorAll('#props input[type=checkbox]')) inp.checked = !!p.props[inp.dataset.k];
}
function applyProp(target) {
  const p = selectedPart();
  if (!p || !target.dataset.k) return;
  const f = getDef(p.type).props.find((x) => x.k === target.dataset.k);
  if (!f) return;
  let v;
  if (f.type === 'check') v = target.checked;
  else if (f.type === 'range' || f.type === 'ohm') v = Number(target.value);
  else if (f.type === 'select') v = typeof f.options[0][0] === 'number' ? Number(target.value) : target.value;
  if (f.type === 'ohm' && !(v > 0)) return;
  if (!propSnap) { snapshot(); propSnap = true; }
  p.props[f.k] = v;
  sim.dirty = true;
  renderPartBody(p);
  if (f.type === 'range') { const sh = document.querySelector(`#props [data-show="${f.k}"]`); if (sh) sh.textContent = fmtRange(f, v); }
  if (f.type === 'ohm') {
    for (const x of document.querySelectorAll(`#props [data-k="${f.k}"]`)) if (x !== target) x.value = v;
  }
  scheduleSave();
}
$('#props').addEventListener('input', (e) => applyProp(e.target));
$('#props').addEventListener('change', (e) => { applyProp(e.target); propSnap = false; });
$('#sel-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd]');
  if (!b) return;
  if (b.dataset.cmd === 'rotate') rotateSelection();
  else if (b.dataset.cmd === 'props') { setView('parts'); $('#props').scrollIntoView({ block: 'start' }); }
  else if (b.dataset.cmd === 'delete') deleteSelection();
  else if (b.dataset.cmd === 'dup') duplicateSelection();
});
$('#props').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-color]');
  if (sw) { const w = selectedWire(); if (w) { snapshot(); w.color = sw.dataset.color; renderWires(); renderProps(); save(); } return; }
  const b = e.target.closest('[data-cmd]');
  if (!b) return;
  const cmd = b.dataset.cmd;
  if (cmd === 'rotate') rotateSelection();
  else if (cmd === 'delete') deleteSelection();
  else if (cmd === 'dup') duplicateSelection();
  else if (cmd === 'straight') { const w = selectedWire(); if (w) { snapshot(); w.pts = []; renderWires(); renderProps(); save(); } }
  else if (cmd === 'replace') {
    const p = selectedPart();
    if (p) { for (const id of [...sim.burned]) if (id.startsWith(p.id + ':')) sim.burned.delete(id); sim.dirty = true; renderPartBody(p); toast('新しい部品に交換しました'); }
  }
});

/* ============================== run / serial ============================== */
const serialEl = $('#serial');
let serialBuf = [];
const plotter = new Plotter($('#plotter'));
let plotTab = false;
function serialWrite(text, cls) {
  serialBuf.push([text, cls]);
  if (!cls) {
    plotter.feed(text);
    lessonSerial += text;
    if (lessonSerial.length > 20000) lessonSerial = lessonSerial.slice(-10000);
  }
}
for (const b of document.querySelectorAll('.tab[data-tab]')) {
  b.addEventListener('click', () => {
    plotTab = b.dataset.tab === 'plotter';
    for (const t of document.querySelectorAll('.tab[data-tab]')) t.classList.toggle('on', t === b);
    serialEl.classList.toggle('hidden', plotTab);
    $('#plotter-wrap').classList.toggle('hidden', !plotTab);
    $('#autoscroll-wrap').classList.toggle('hidden', plotTab);
    plotter.dirty = true;
  });
}
function flushSerial() {
  if (!serialBuf.length) return;
  const atBottom = serialEl.scrollTop + serialEl.clientHeight >= serialEl.scrollHeight - 30;
  let plain = '';
  const flushPlain = () => { if (plain) { serialEl.appendChild(document.createTextNode(plain)); plain = ''; } };
  for (const [t, cls] of serialBuf) {
    if (!cls) { plain += t; continue; }
    flushPlain();
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = t;
    serialEl.appendChild(s);
  }
  flushPlain();
  serialBuf = [];
  serialEl.normalize();
  while (serialEl.textContent.length > 40000 && serialEl.firstChild) {
    const f = serialEl.firstChild;
    if (f.nodeType === 3 && f.length > 10000) f.deleteData(0, f.length - 10000);
    else f.remove();
  }
  if ($('#autoscroll').checked || atBottom) serialEl.scrollTop = serialEl.scrollHeight;
}
$('#serial-clear').addEventListener('click', () => { serialEl.textContent = ''; plotter.clear(); });
$('#serial-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const inp = $('#serial-input');
  const v = inp.value;
  if (!runtime.running) { toast('実行中のみ送信できます'); return; }
  runtime.serialIn += v + '\n';
  serialWrite('> ' + v + '\n', 'sys');
  inp.value = '';
});

async function run() {
  ensureAudio();
  sim.burned.clear();
  sim.capV.clear();
  editor.clearError();
  $('#code-status').textContent = '';
  plotter.clear();
  lessonSt = {};
  lessonSerial = '';
  if (lesson && !lessonPassed) setLessonStatus('確認中…');
  serialWrite(`--- 実行開始 ${new Date().toLocaleTimeString()} ---\n`, 'sys');
  if (!sim.mcuPart()) serialWrite('（マイコンボードが配置されていません。回路のみ動作します）\n', 'warn');
  if (isMobile()) setView('circuit');
  const ok = await runtime.start(editor.value);
  setRunningUI(ok);
  if (ok) svg.focus({ preventScroll: true });
}
function stop() {
  if (runtime.running) serialWrite('--- 停止 ---\n', 'sys');
  runtime.stop();
  setRunningUI(false);
}
function setRunningUI(on) {
  $('#btn-run').textContent = on ? '⟲ 再実行' : '▶ 実行';
  $('#btn-run').classList.toggle('running', on);
  $('#btn-stop').disabled = !on;
  if (!on) $('#code-status').textContent = '';
  renderProps();
}
$('#btn-run').addEventListener('click', run);
$('#btn-stop').addEventListener('click', stop);
$('#speed').addEventListener('change', (e) => { runtime.speed = Number(e.target.value); });

/* ============================== audio ============================== */
let actx = null;
const voices = new Map();
function ensureAudio() {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch { actx = null; }
}
function updateAudio() {
  const live = new Set();
  for (const p of project.parts) {
    if (p.type !== 'buzzer') continue;
    const f = sim.ui(p).sounding;
    if (!f || muted || !actx) continue;
    live.add(p.id);
    let v = voices.get(p.id);
    if (!v) {
      const osc = actx.createOscillator();
      const gain = actx.createGain();
      osc.type = 'square';
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(0.05, actx.currentTime, 0.005);
      osc.connect(gain).connect(actx.destination);
      osc.frequency.value = f;
      osc.start();
      v = { osc, gain };
      voices.set(p.id, v);
    }
    v.osc.frequency.setTargetAtTime(Math.min(8000, Math.max(20, f * (runtime.running ? 1 : 1))), actx.currentTime, 0.003);
  }
  for (const [id, v] of voices) {
    if (live.has(id)) continue;
    v.gain.gain.setTargetAtTime(0, actx.currentTime, 0.01);
    v.osc.stop(actx.currentTime + 0.08);
    voices.delete(id);
  }
}
$('#btn-mute').addEventListener('click', () => {
  muted = !muted;
  $('#btn-mute').textContent = muted ? '🔇' : '🔊';
  if (!muted) ensureAudio();
});

/* ============================== share / files ============================== */
function b64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function encodeProject(p) {
  const json = JSON.stringify(p);
  const bytes = new TextEncoder().encode(json);
  if (window.CompressionStream) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return 'z' + b64url(new Uint8Array(await new Response(stream).arrayBuffer()));
  }
  return 'j' + b64url(bytes);
}
async function decodeProject(s) {
  const bytes = fromB64url(s.slice(1));
  if (s[0] === 'z') {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return JSON.parse(await new Response(stream).text());
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
$('#btn-share').addEventListener('click', async () => {
  const enc = await encodeProject(project);
  const url = location.origin + location.pathname + '#p=' + enc;
  try { await navigator.clipboard.writeText(url); toast('共有リンクをコピーしました 🔗'); }
  catch { prompt('このURLをコピーしてください', url); }
});
$('#btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `circuitstudio-${(project.name || 'project').replace(/[\\/:*?"<>|\s]+/g, '_')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#btn-import').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const p = JSON.parse(await f.text());
    if (!Array.isArray(p.parts)) throw new Error('形式が違います');
    loadProject(p);
    toast('読み込みました: ' + f.name);
  } catch (err) { toast('読み込めませんでした: ' + err.message); }
});
$('#btn-new').addEventListener('click', () => {
  closeLesson();
  if (project.parts.length > 1 && !confirm('現在の回路とコードを消して新しく始めますか？\n（必要なら先に 💾 保存してください）')) return;
  loadProject({ name: '新規', parts: [{ id: 'mcu', type: 'mcu', x: 40, y: 80 }, { id: 'bb', type: 'breadboard', x: 580, y: 80 }], wires: [], code: DEFAULT_CODE });
});
const exSel = $('#examples');
for (const ex of EXAMPLES) {
  const o = document.createElement('option');
  o.value = ex.id;
  o.textContent = ex.title;
  o.title = ex.desc;
  exSel.appendChild(o);
}
exSel.addEventListener('change', () => {
  const id = exSel.value;
  exSel.value = '';
  if (!id) return;
  if (project.parts.length > 1 && !confirm('サンプルを開くと現在の回路とコードは置き換わります。よろしいですか？')) return;
  const ex = EXAMPLES.find((x) => x.id === id);
  closeLesson();
  loadProject(getExample(id));
  serialEl.textContent = '';
  plotter.clear();
  serialWrite(`📚 ${ex.title}: ${ex.desc}\n`, 'sys');
  document.querySelector(`.tab[data-tab="${ex.plotter ? 'plotter' : 'monitor'}"]`).click();
  toast('▶ 実行 を押すと動きます');
});
$('#btn-undo').addEventListener('click', undo);
$('#btn-redo').addEventListener('click', redo);
$('#zoom-in').addEventListener('click', () => { const r = svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.25); });
$('#zoom-out').addEventListener('click', () => { const r = svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.8); });
$('#zoom-fit').addEventListener('click', fitView);
$('#btn-help').addEventListener('click', () => $('#help').classList.remove('hidden'));
$('#help').addEventListener('click', (e) => { if (e.target.id === 'help' || e.target.closest('[data-close]')) $('#help').classList.add('hidden'); });

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// splitter
{
  const sp = $('#splitter');
  let startX = 0, startW = 0;
  sp.addEventListener('pointerdown', (e) => {
    startX = e.clientX;
    startW = $('#right').getBoundingClientRect().width;
    sp.classList.add('drag');
    sp.setPointerCapture(e.pointerId);
  });
  sp.addEventListener('pointermove', (e) => {
    if (!sp.classList.contains('drag')) return;
    const w = Math.max(260, Math.min(window.innerWidth - 520, startW - (e.clientX - startX)));
    document.documentElement.style.setProperty('--right-w', w + 'px');
  });
  sp.addEventListener('pointerup', () => { sp.classList.remove('drag'); localStorage.setItem('circuitstudio.rightw', getComputedStyle(document.documentElement).getPropertyValue('--right-w')); });
  const saved = localStorage.getItem('circuitstudio.rightw');
  if (saved) document.documentElement.style.setProperty('--right-w', saved);
}


/* ============================== lessons ============================== */
const LESSON_KEY = 'circuitstudio.lesson', DONE_KEY = 'circuitstudio.lessons.done';
let lesson = null, lessonSt = {}, lessonPassed = false, lessonSerial = '', lessonMsg = '';
const doneSet = () => { try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || '[]')); } catch { return new Set(); } };
function markDone(id) { const d = doneSet(); d.add(id); localStorage.setItem(DONE_KEY, JSON.stringify([...d])); }

function startLesson(id, { load = true } = {}) {
  const l = getLesson(id);
  if (!l) return;
  if (runtime.running) stop();
  lesson = l;
  delete $('#lesson').dataset.min;
  lessonSt = {};
  lessonPassed = false;
  lessonSerial = '';
  localStorage.setItem(LESSON_KEY, id);
  if (load) {
    loadProject(l.make());
    serialEl.textContent = '';
    plotter.clear();
  }
  document.querySelector(`.tab[data-tab="monitor"]`).click();
  renderLesson();
  fitView();
}
function closeLesson() {
  lesson = null;
  localStorage.removeItem(LESSON_KEY);
  $('#lesson').classList.add('hidden');
}
function renderLesson() {
  const el = $('#lesson');
  if (!lesson) { el.classList.add('hidden'); return; }
  const idx = LESSONS.indexOf(lesson);
  const done = doneSet().has(lesson.id);
  el.classList.remove('hidden');
  el.classList.toggle('cleared', lessonPassed);
  el.innerHTML = `<div class="l-head">🎓 課題 ${idx + 1} / ${LESSONS.length}${done ? ' ✅' : ''}<span class="sp"></span>
<button data-l="list" title="課題の一覧">一覧</button><button data-l="reset" title="この課題を最初からやり直す">やり直す</button><button data-l="min" title="たたむ">${el.dataset.min ? '▼' : '▲'}</button><button data-l="close" title="課題をやめる">×</button></div>
<h3>${esc(lesson.title)}</h3>
<div class="l-body"${el.dataset.min ? ' hidden' : ''}>
<p>${esc(lesson.goal)}</p>
<ol>${lesson.steps.map((s) => `<li>${s}</li>`).join('')}</ol>
<details><summary>💡 ヒント</summary><p>${esc(lesson.hint)}</p></details>
${lesson.answer ? `<details><summary>👀 答えを見る</summary><pre>${esc(lesson.answer)}</pre></details>` : ''}
</div>
<div class="l-status" id="l-status"></div>`;
  lessonMsg = '';
  if (lessonPassed) showLessonDone();
  else setLessonStatus(runtime.running ? '確認中…' : '▶ 実行 して確かめよう');
}
function setLessonStatus(msg) {
  const st = document.getElementById('l-status');
  if (!st || lessonMsg === msg) return;
  lessonMsg = msg;
  st.className = 'l-status';
  st.textContent = msg;
}
function showLessonDone() {
  const st = document.getElementById('l-status');
  if (!st) return;
  lessonMsg = '';
  const next = LESSONS[LESSONS.indexOf(lesson) + 1];
  st.className = 'l-status done';
  st.innerHTML = `🎉 クリア！<br>${next ? `<button class="btn" data-l="next">次の課題へ →</button>` : '<span style="font-weight:400">全課題クリア！おめでとう！ 📚 サンプルで さらに遊んでみよう</span>'}`;
}
function checkLesson() {
  let res;
  try { res = lesson.check({ sim, runtime, project, serial: lessonSerial }, lessonSt) || {}; }
  catch (err) { console.error(err); return; }
  if (res.done) {
    lessonPassed = true;
    markDone(lesson.id);
    $('#lesson').classList.add('cleared');
    showLessonDone();
    confetti();
    toast('🎉 クリア！');
    return;
  }
  if (res.msg) setLessonStatus(res.msg);
}
function confetti() {
  const colors = ['#ffd166', '#3ddc84', '#4fc3f7', '#ff6b6b', '#c792ea'];
  for (let i = 0; i < 60; i++) {
    const c = document.createElement('div');
    c.className = 'confetti';
    c.style.left = Math.random() * 100 + 'vw';
    c.style.background = colors[i % colors.length];
    c.style.animationDelay = Math.random() * 0.5 + 's';
    c.style.animationDuration = 1.2 + Math.random() * 1.2 + 's';
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 3200);
  }
}
function openLessonList() {
  const d = doneSet();
  $('#lesson-list').innerHTML = LESSONS.map((l, i) => `<li class="${d.has(l.id) ? 'ok' : ''}"><button data-id="${l.id}"><span class="no">${d.has(l.id) ? '✓' : i + 1}</span><span>${esc(l.title)}<small>${esc(l.goal)}</small></span></button></li>`).join('');
  $('#lessons').classList.remove('hidden');
}
$('#btn-lessons').addEventListener('click', openLessonList);
$('#lessons').addEventListener('click', (e) => {
  if (e.target.id === 'lessons' || e.target.closest('[data-close]')) { $('#lessons').classList.add('hidden'); return; }
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  if (project.parts.length > 1 && !(lesson && lesson.id !== b.dataset.id && lessonPassed) && !confirm('課題を始めると現在の回路とコードは置き換わります。よろしいですか？')) return;
  $('#lessons').classList.add('hidden');
  startLesson(b.dataset.id);
});
$('#lesson').addEventListener('click', (e) => {
  const b = e.target.closest('[data-l]');
  if (!b) return;
  const a = b.dataset.l;
  if (a === 'list') openLessonList();
  else if (a === 'close') closeLesson();
  else if (a === 'next') startLesson(LESSONS[LESSONS.indexOf(lesson) + 1].id);
  else if (a === 'reset') { if (confirm('この課題の回路とコードを最初の状態に戻しますか？')) startLesson(lesson.id); }
  else if (a === 'min') { const el = $('#lesson'); if (el.dataset.min) delete el.dataset.min; else el.dataset.min = '1'; renderLesson(); }
});

/* ============================== main loop ============================== */
let lastT = performance.now();
let busy = false;
let frameNo = 0;
let lastWarn = '';
async function frame(ts) {
  requestAnimationFrame(frame);
  if (busy) return;
  busy = true;
  const dt = Math.min(100, Math.max(0, ts - lastT));
  lastT = ts;
  try {
    if (runtime.running) await runtime.runFrame(dt);
    sim.frame(dt * (runtime.running ? runtime.speed : 1));
    updateDynamic();
    updateAudio();
    flushSerial();
    if (lesson && runtime.running && !lessonPassed) checkLesson();
    if (plotTab) plotter.draw();
    frameNo++;
    if (hoverKey && frameNo % 6 === 0) updateTip();
    const p = selectedPart();
    if (p && p.type === 'mcu' && frameNo % 10 === 0) { const ps = document.getElementById('pin-state'); if (ps) ps.innerHTML = pinStateHtml(); }
    const t = runtime.running ? runtime.vt / 1000 : 0;
    $('#status').innerHTML = `<span><span class="dot${runtime.running ? ' on' : ''}"></span>${runtime.running ? '実行中' : '停止中'}</span>` +
      `<span>時間 ${t.toFixed(2)} s</span><span>倍率 ${Math.round(view.z * 100)}%</span><span>部品 ${project.parts.length} ・ 配線 ${project.wires.length}</span>`;
    const ws = [...new Set(sim.warnings || [])].slice(0, 4);
    const wk = ws.join('|');
    if (wk !== lastWarn) {
      lastWarn = wk;
      $('#warnings').innerHTML = ws.map((w) => `<div>⚠ ${esc(w)}</div>`).join('');
    }
  } catch (err) {
    console.error(err);
  } finally {
    busy = false;
  }
}

/* ============================== boot ============================== */
async function boot() {
  buildPalette();
  applyView();
  let p = null;
  const m = /#p=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (m) {
    try { p = await decodeProject(m[1]); history.replaceState(null, '', location.pathname + location.search); toast('共有された回路を読み込みました'); }
    catch { toast('共有リンクを読み込めませんでした'); }
  }
  const exm = /#example=(\w+)/.exec(location.hash);
  const lm = /#lesson=(\w+)/.exec(location.hash);
  if (!p && lm && getLesson(lm[1])) {
    history.replaceState(null, '', location.pathname + location.search);
    loadProject(getLesson(lm[1]).make());
    startLesson(lm[1], { load: false });
    p = project;
  }
  if (!p && exm) {
    p = getExample(exm[1]);
    history.replaceState(null, '', location.pathname + location.search);
    if (p && EXAMPLES.find((x) => x.id === exm[1]).plotter) $('.tab[data-tab="plotter"]').click();
  }
  if (!p) { try { const s = localStorage.getItem(STORE_KEY); if (s) p = JSON.parse(s); } catch { /* ignore */ } }
  if (!p || !Array.isArray(p.parts)) p = getExample('led');
  loadProject(p);
  const savedLesson = localStorage.getItem(LESSON_KEY);
  if (!lesson && !m && !exm && savedLesson && getLesson(savedLesson)) startLesson(savedLesson, { load: false });
  window.addEventListener('beforeunload', save);
  requestAnimationFrame(frame);
  if (!localStorage.getItem('circuitstudio.seenHelp')) {
    localStorage.setItem('circuitstudio.seenHelp', '1');
    $('#help').classList.remove('hidden');
  }
}
boot();

// デバッグ・テスト用
window.CircuitStudio = { sim, runtime, get project() { return project; }, loadProject, run, stop };
