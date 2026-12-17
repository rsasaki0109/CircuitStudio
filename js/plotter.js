// シリアルプロッタ: Serial.println の数値を折れ線グラフにする
// 書式（Arduino IDE 互換）: "12 34" / "12,34" / "a:12 b:34" / "温度 = 24.5" など

const MAX_POINTS = 400;
const MAX_SERIES = 8;
const COLORS = ['#4fc3f7', '#ff8a65', '#81c784', '#ffd54f', '#ba68c8', '#f06292', '#4db6ac', '#e0e0e0'];
const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** 1行を [{name, value}] に分解する（数値が無ければ空配列） */
export function parsePlotLine(line) {
  const out = [];
  let label = null;
  let auto = 0;
  for (const tok of line.trim().split(/[\s,;\t]+/)) {
    if (!tok) continue;
    const kv = /^(.+?)[:=]([-+]?[\d.]+(?:[eE][-+]?\d+)?)$/.exec(tok);
    if (kv && NUM.test(kv[2])) { out.push({ name: kv[1], value: +kv[2] }); label = null; continue; }
    if (NUM.test(tok)) {
      auto++;
      out.push({ name: label || '値' + auto, value: +tok });
      label = null;
      continue;
    }
    const t = tok.replace(/[:=]+$/, '');
    if (t) label = t;
  }
  return out.slice(0, MAX_SERIES);
}

export class Plotter {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.partial = '';
    this.clear();
  }
  clear() {
    this.series = new Map(); // name → { color, data: [[i, v]] }
    this.partial = '';
    this.count = 0;
    this.dirty = true;
  }
  /** シリアル出力の生テキストを受け取る */
  feed(text) {
    const s = this.partial + text;
    const lines = s.split('\n');
    this.partial = lines.pop();
    if (this.partial.length > 500) this.partial = '';
    for (const line of lines) this.addLine(line);
  }
  addLine(line) {
    const vals = parsePlotLine(line);
    if (!vals.length) return;
    const i = this.count++;
    for (const { name, value } of vals) {
      let se = this.series.get(name);
      if (!se) {
        if (this.series.size >= MAX_SERIES) continue;
        se = { color: COLORS[this.series.size % COLORS.length], data: [] };
        this.series.set(name, se);
      }
      se.data.push([i, value]);
      if (se.data.length > MAX_POINTS) se.data.shift();
    }
    this.dirty = true;
  }
  draw() {
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false;
    const g = this.ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0d1218';
    g.fillRect(0, 0, w, h);
    g.font = '11px ui-monospace, Menlo, Consolas, monospace';
    if (!this.series.size) {
      g.fillStyle = '#6c7a8b';
      g.textAlign = 'center';
      g.fillText('Serial.println(値) で出力した数値がグラフになります', w / 2, h / 2 - 8);
      g.fillText('複数の値は "a:1, b:2" や "1 2" のように1行で', w / 2, h / 2 + 10);
      return;
    }
    const span = Math.max(100, Math.min(MAX_POINTS, this.count));
    const x1 = this.count - 1, x0 = Math.max(0, x1 - span + 1);
    let lo = Infinity, hi = -Infinity;
    for (const se of this.series.values()) for (const [i, v] of se.data) if (i >= x0) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (lo === hi) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.08;
    lo -= pad; hi += pad;
    const L = 52, R = 8, T = 24, B = 8;
    const pw = w - L - R, ph = h - T - B;
    const X = (i) => L + ((i - x0) / (span - 1)) * pw;
    const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * ph;
    // 目盛り
    const step = niceStep((hi - lo) / Math.max(2, Math.floor(ph / 40)));
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      const y = Math.round(Y(v)) + 0.5;
      g.strokeStyle = Math.abs(v) < step / 1e6 ? '#3a4656' : '#1c2631';
      g.beginPath(); g.moveTo(L, y); g.lineTo(w - R, y); g.stroke();
      g.fillStyle = '#6c7a8b';
      g.fillText(fmt(v, step), L - 6, y);
    }
    // 線
    g.lineWidth = 1.6;
    g.lineJoin = 'round';
    for (const se of this.series.values()) {
      g.strokeStyle = se.color;
      g.beginPath();
      let first = true;
      for (const [i, v] of se.data) {
        if (i < x0) continue;
        if (first) { g.moveTo(X(i), Y(v)); first = false; } else g.lineTo(X(i), Y(v));
      }
      g.stroke();
    }
    g.lineWidth = 1;
    // 凡例（最新値）
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    let lx = L;
    for (const [name, se] of this.series) {
      const last = se.data.length ? se.data[se.data.length - 1][1] : 0;
      const label = `${name}: ${+last.toFixed(3)}`;
      g.fillStyle = se.color;
      g.fillRect(lx, 9, 10, 4);
      g.fillStyle = '#c9d4e0';
      g.fillText(label, lx + 14, 11);
      lx += g.measureText(label).width + 30;
    }
  }
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}
function fmt(v, step) {
  const d = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step)));
  return v.toFixed(d);
}
