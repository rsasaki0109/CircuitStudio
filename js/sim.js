// ネットリスト構築と DC 回路ソルバー（節点解析 + 区分線形ダイオード）
import { getDef, LED_MAX_I, mcuPinName, ultrasonicCm } from './components.js';

/* ------------------------------ geometry ------------------------------ */
const pinMapCache = new Map();
export function pinList(part) {
  const d = getDef(part.type);
  return typeof d.pins === 'function' ? d.pins(part) : d.pins;
}
export function pinMap(type) {
  let m = pinMapCache.get(type);
  if (!m) {
    m = new Map();
    for (const p of pinList({ type })) m.set(p.n, p);
    pinMapCache.set(type, m);
  }
  return m;
}
export function rotPt(x, y, rot) {
  switch (rot & 3) {
    case 1: return [-y, x];
    case 2: return [-x, -y];
    case 3: return [y, -x];
    default: return [x, y];
  }
}
export function pinAbs(part, pin) {
  const [x, y] = rotPt(pin.x, pin.y, part.rot || 0);
  return [part.x + x, part.y + y];
}
export function keyPos(project, key) {
  const [id, n] = splitKey(key);
  const part = project.parts.find((p) => p.id === id);
  if (!part) return null;
  const pin = pinMap(part.type).get(n);
  return pin ? pinAbs(part, pin) : null;
}
export const splitKey = (k) => {
  const i = k.indexOf('|');
  return [k.slice(0, i), k.slice(i + 1)];
};

/* ------------------------------ netlist ------------------------------ */
export function buildNetlist(project) {
  const parent = new Map();
  const find = (k) => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(k) !== r) { const n = parent.get(k); parent.set(k, r); k = n; }
    return r;
  };
  const union = (a, b) => {
    if (!parent.has(a) || !parent.has(b)) return;
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const posMap = new Map();
  for (const part of project.parts) {
    const d = getDef(part.type);
    if (!d) continue;
    for (const pin of pinList(part)) {
      const key = part.id + '|' + pin.n;
      parent.set(key, key);
      const [x, y] = pinAbs(part, pin);
      const pk = x + ',' + y;
      const other = posMap.get(pk);
      if (other) union(key, other); else posMap.set(pk, key);
    }
    if (d.internal) for (const grp of d.internal(part)) for (let i = 1; i < grp.length; i++) union(part.id + '|' + grp[0], part.id + '|' + grp[i]);
  }
  for (const w of project.wires) union(w.a, w.b);
  const netOf = new Map();
  const rootIdx = new Map();
  const netPins = [];
  for (const key of parent.keys()) {
    const r = find(key);
    let i = rootIdx.get(r);
    if (i === undefined) { i = netPins.length; rootIdx.set(r, i); netPins.push([]); }
    netOf.set(key, i);
    netPins[i].push(key);
  }
  return { netOf, count: netPins.length, netPins };
}

/* ------------------------------ solver ------------------------------ */
const GMIN = 1e-9;
const BJT_VBE = 0.65, BJT_GBE = 1 / 20, BJT_VSAT = 0.1, BJT_GSAT = 1 / 0.5;
function gauss(A, b, n) {
  for (let c = 0; c < n; c++) {
    let piv = c, best = Math.abs(A[c * n + c]);
    for (let r = c + 1; r < n; r++) {
      const v = Math.abs(A[r * n + c]);
      if (v > best) { best = v; piv = r; }
    }
    if (best < 1e-30) continue;
    if (piv !== c) {
      for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[piv * n + k]; A[piv * n + k] = t; }
      const t = b[c]; b[c] = b[piv]; b[piv] = t;
    }
    const d = A[c * n + c];
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / d;
      if (f === 0) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r * n + k] * x[k];
    const d = A[r * n + r];
    x[r] = Math.abs(d) < 1e-30 ? 0 : s / d;
  }
  return x;
}

/**
 * 回路を1回解く。
 * env: { phase, burned:Set, runtimeFor(part), ui(part) }
 * memo: Map ダイオードのON/OFF状態（ウォームスタート用）
 */
export function solveCircuit(project, net, env, memo) {
  const nodeMap = new Map();
  let N = 0;
  const node = (k) => {
    let v = nodeMap.get(k);
    if (v === undefined) { v = N++; nodeMap.set(k, v); }
    return v;
  };
  const conds = []; // [a,b,g]
  const srcs = []; // {a,b,V,g,id}
  const diodes = []; // {a,k,vf,g,id,led}
  const bjts = []; // NPN {c,b,e,beta,id}
  const fets = []; // Nch MOSFET {d,g,s,vth,gon,id}
  const caps = []; // コンデンサ {a,b,cap,id}
  for (const part of project.parts) {
    const d = getDef(part.type);
    if (!d || !d.stamp) continue;
    const pid = part.id;
    const c = {
      env,
      n: (pin) => node(net.netOf.get(pid + '|' + pin)),
      node: (name) => node('i:' + pid + ':' + name),
      R: (a, b, r) => conds.push([a, b, 1 / r]),
      gnd: (a) => conds.push([a, -1, 1e4]),
      src: (a, b, V, r, id) => srcs.push({ a, b, V, g: 1 / r, id: id ? pid + ':' + id : null }),
      D: (a, k, vf, ron, id, led) => diodes.push({ a, k, vf, g: 1 / ron, id: pid + ':' + id, led: !!led }),
      Q: (cc, bb, e, beta, id) => bjts.push({ c: cc, b: bb, e, beta, id: pid + ':' + id }),
      M: (dd, g, s, vth, ron, id) => fets.push({ d: dd, g, s, vth, gon: 1 / ron, id: pid + ':' + id }),
      C: (a, k, cap, id) => caps.push({ a, b: k, cap, id: pid + ':' + id }),
    };
    d.stamp(part, c);
  }
  // コンデンサ: 後退オイラー法のコンパニオンモデル（前回の電圧の電源 + 内部コンダクタンス C/dt）。
  // dt = 0（プログラムからの読み取りなど）のときは、今の電圧のまま固定する。
  for (const cp of caps) {
    const v0 = (env.capV && env.capV.get(cp.id)) || 0;
    srcs.push({ a: cp.a, b: cp.b, V: v0, g: env.dt > 0 ? cp.cap / env.dt : 1e3, id: cp.id });
  }
  const n = N;
  for (const dd of diodes) dd.on = memo.get(dd.id) || false;
  for (const q of bjts) { const m = memo.get(q.id) || 0; q.on = m > 0; q.sat = m === 2; }
  for (const m of fets) m.on = memo.get(m.id) || false;
  let x = new Float64Array(n);
  const A = new Float64Array(n * n), b = new Float64Array(n);
  const stamp = (a, bb, g) => {
    if (a >= 0) A[a * n + a] += g;
    if (bb >= 0) A[bb * n + bb] += g;
    if (a >= 0 && bb >= 0) { A[a * n + bb] -= g; A[bb * n + a] -= g; }
  };
  const inj = (a, i) => { if (a >= 0) b[a] += i; };
  const V = (i) => (i >= 0 ? x[i] : 0);
  for (let iter = 0; iter < 40 && n > 0; iter++) {
    A.fill(0); b.fill(0);
    for (let i = 0; i < n; i++) A[i * n + i] = GMIN;
    for (const [a, bb, g] of conds) stamp(a, bb, g);
    for (const s of srcs) { stamp(s.a, s.b, s.g); inj(s.a, s.V * s.g); inj(s.b, -s.V * s.g); }
    for (const dd of diodes) {
      if (dd.on) { stamp(dd.a, dd.k, dd.g); inj(dd.a, dd.vf * dd.g); inj(dd.k, -dd.vf * dd.g); }
      else stamp(dd.a, dd.k, 1e-9);
    }
    for (const q of bjts) {
      if (!q.on) continue;
      // B-E 接合（ダイオード）
      stamp(q.b, q.e, BJT_GBE); inj(q.b, BJT_VBE * BJT_GBE); inj(q.e, -BJT_VBE * BJT_GBE);
      if (q.sat) { stamp(q.c, q.e, BJT_GSAT); inj(q.c, BJT_VSAT * BJT_GSAT); inj(q.e, -BJT_VSAT * BJT_GSAT); }
      else {
        // 能動領域: Ic = β·Ib = gm·(Vb − Ve − Vbe)  （電圧制御電流源）
        const gm = q.beta * BJT_GBE;
        if (q.c >= 0) { if (q.b >= 0) A[q.c * n + q.b] += gm; if (q.e >= 0) A[q.c * n + q.e] -= gm; b[q.c] += gm * BJT_VBE; }
        if (q.e >= 0) { if (q.b >= 0) A[q.e * n + q.b] -= gm; A[q.e * n + q.e] += gm; b[q.e] -= gm * BJT_VBE; }
      }
    }
    for (const m of fets) if (m.on) stamp(m.d, m.s, m.gon);
    x = gauss(A, b, n);
    let changed = false;
    for (const dd of diodes) {
      const vd = V(dd.a) - V(dd.k);
      const on = dd.on ? vd - dd.vf > -1e-9 : vd > dd.vf + 1e-9;
      if (on !== dd.on) { dd.on = on; changed = true; }
    }
    for (const q of bjts) {
      const vbe = V(q.b) - V(q.e), vce = V(q.c) - V(q.e);
      const on = q.on ? vbe - BJT_VBE > -1e-9 : vbe > BJT_VBE + 1e-9;
      let sat = q.sat;
      if (!on) sat = false;
      else if (!q.on) sat = vce < BJT_VSAT;
      else if (!sat && vce < BJT_VSAT - 1e-9) sat = true;
      else if (sat) {
        const ib = BJT_GBE * (vbe - BJT_VBE), ic = BJT_GSAT * (vce - BJT_VSAT);
        if (ic > q.beta * ib + 1e-12) sat = false;
      }
      if (on !== q.on || sat !== q.sat) { q.on = on; q.sat = sat; changed = true; }
    }
    for (const m of fets) {
      const on = V(m.g) - V(m.s) > m.vth;
      if (on !== m.on) { m.on = on; changed = true; }
    }
    if (!changed) break;
  }
  for (const dd of diodes) memo.set(dd.id, dd.on);
  for (const q of bjts) memo.set(q.id, q.on ? (q.sat ? 2 : 1) : 0);
  for (const m of fets) memo.set(m.id, m.on);

  // 浮いているノード（どこにも駆動されていない）を検出
  const par = new Int32Array(n + 1).map((_, i) => i); // n = 基準(GND)
  const f = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const u = (a, bb) => { a = a < 0 ? n : a; bb = bb < 0 ? n : bb; par[f(a)] = f(bb); };
  for (const [a, bb, g] of conds) if (g > 1e-6) u(a, bb);
  for (const s of srcs) u(s.a, s.b);
  for (const dd of diodes) if (dd.on) u(dd.a, dd.k);
  for (const q of bjts) if (q.on) { u(q.b, q.e); if (q.sat) u(q.c, q.e); }
  for (const m of fets) if (m.on) u(m.d, m.s);
  const driven = new Uint8Array(n + 1);
  driven[f(n)] = 1;
  for (const s of srcs) if (s.V !== 0) driven[f(s.a < 0 ? n : s.a)] = 1;

  const netV = new Float64Array(net.count);
  const floating = new Uint8Array(net.count).fill(1);
  for (const [k, i] of nodeMap) {
    if (typeof k !== 'number') continue;
    netV[k] = x[i];
    floating[k] = driven[f(i)] ? 0 : 1;
  }
  const dI = new Map(), sI = new Map();
  for (const dd of diodes) dI.set(dd.id, dd.on ? Math.max(0, dd.g * (V(dd.a) - V(dd.k) - dd.vf)) : 0);
  for (const s of srcs) if (s.id) sI.set(s.id, s.g * (s.V - (V(s.a) - V(s.b))));
  for (const q of bjts) {
    const ib = q.on ? Math.max(0, BJT_GBE * (V(q.b) - V(q.e) - BJT_VBE)) : 0;
    const ic = !q.on ? 0 : q.sat ? BJT_GSAT * (V(q.c) - V(q.e) - BJT_VSAT) : q.beta * ib;
    dI.set(q.id + 'b', ib);
    dI.set(q.id + 'c', ic);
    dI.set(q.id + 's', q.sat ? 1 : 0);
  }
  for (const m of fets) dI.set(m.id, m.on ? m.gon * (V(m.d) - V(m.s)) : 0);
  const capV = new Map();
  for (const cp of caps) capV.set(cp.id, V(cp.a) - V(cp.b));
  return { netV, floating, dI, sI, diodes, capV };
}

/* ------------------------------ Sim ------------------------------ */
export class Sim {
  constructor() {
    this.project = { parts: [], wires: [] };
    this.net = buildNetlist(this.project);
    this.memo = new Map();
    this.burned = new Set();
    this.uiState = new Map();
    this.capV = new Map(); // コンデンサの電圧（時間とともに変化する状態）
    this.runtime = null; // Runtime（実行中のみ）
    this.readCache = null;
    this.dirty = true;
    this.view = null;
  }
  setProject(p) { this.project = p; this.capV.clear(); this.rebuild(); }
  rebuild() { this.net = buildNetlist(this.project); this.memo.clear(); this.dirty = true; }
  ui(part) {
    let s = this.uiState.get(part.id);
    if (!s) this.uiState.set(part.id, (s = {}));
    return s;
  }
  mcuPart() { return this.project.parts.find((p) => p.type === 'mcu') || null; }
  env(phase, dt = 0) {
    const mcu = this.mcuPart();
    const rt = this.runtime && this.runtime.running ? this.runtime : null;
    return {
      phase,
      dt,
      capV: this.capV,
      burned: this.burned,
      runtimeFor: (p) => (rt && mcu && p.id === mcu.id ? rt : null),
      ui: (p) => this.ui(p),
    };
  }
  netOfKey(key) { return this.net.netOf.get(key); }
  mcuNet(pinNum) {
    const mcu = this.mcuPart();
    return mcu ? this.net.netOf.get(mcu.id + '|' + mcuPinName(pinNum)) : undefined;
  }
  /** プログラムからの読み取り用（digitalRead / analogRead） */
  readMcuPin(pinNum) {
    if (this.dirty || !this.readCache) {
      this.readCache = solveCircuit(this.project, this.net, this.env(Math.random()), this.memo);
      this.dirty = false;
    }
    const ni = this.mcuNet(pinNum);
    if (ni === undefined) return { v: 0, floating: true };
    return { v: this.readCache.netV[ni], floating: !!this.readCache.floating[ni] };
  }
  needsSampling() {
    const rt = this.runtime && this.runtime.running ? this.runtime : null;
    return !!rt && rt.pins.some((p) => p.mode === 1 && (p.tone || p.pwm != null));
  }
  /** 描画用に1フレーム分を解く（PWMは時間平均） */
  frame(dt) {
    const K = this.needsSampling() ? 8 : 1;
    const nc = this.net.count;
    const avgV = new Float64Array(nc), maxV = new Float64Array(nc).fill(-Infinity), minV = new Float64Array(nc).fill(Infinity);
    const samples = [];
    const dI = new Map(), sI = new Map();
    let floating = null;
    for (let k = 0; k < K; k++) {
      const res = solveCircuit(this.project, this.net, this.env((k + 0.5) / K, dt / 1000 / K), this.memo);
      if (dt > 0) {
        for (const [id, v] of res.capV) this.capV.set(id, v);
        if (res.capV.size) this.dirty = true; // 電圧が変わったので読み取りキャッシュを捨てる
      }
      samples.push(res.netV);
      for (let i = 0; i < nc; i++) {
        const v = res.netV[i];
        avgV[i] += v / K;
        if (v > maxV[i]) maxV[i] = v;
        if (v < minV[i]) minV[i] = v;
      }
      for (const [id, v] of res.dI) dI.set(id, (dI.get(id) || 0) + v / K);
      for (const [id, v] of res.sI) sI.set(id, (sI.get(id) || 0) + v / K);
      floating = res.floating;
    }
    // LED 焼損チェック
    let burnedNew = false;
    for (const [id, i] of dI) {
      if (i > LED_MAX_I && !this.burned.has(id)) {
        const [pid] = id.split(':');
        const part = this.project.parts.find((p) => p.id === pid);
        if (part && (part.type === 'led' || part.type === 'rgbled')) { this.burned.add(id); burnedNew = true; }
      }
    }
    if (burnedNew) this.dirty = true;
    this.view = { avgV, maxV, minV, samples, dI, sI, floating };
    // アニメーション状態更新・警告収集
    const warnings = [];
    for (const part of this.project.parts) {
      const d = getDef(part.type);
      if (!d) continue;
      if (d.tick || d.warn || d.sound) {
        const r = this.accessor(part);
        if (d.tick) d.tick(part, r, dt);
        if (d.warn) warnings.push(...d.warn(part, r));
        if (d.sound) { const f = d.sound(part, r); this.ui(part).sounding = f; }
      }
    }
    this.warnings = warnings;
    return this.view;
  }
  /** 部品描画・警告用のアクセサ */
  accessor(part) {
    const v = this.view;
    const pid = part.id;
    const ni = (pin) => this.net.netOf.get(pid + '|' + pin);
    const rt = this.runtime && this.runtime.running ? this.runtime : null;
    return {
      rt,
      ui: this.ui(part),
      /** 部品のピンがつながっているマイコンのピン番号（なければ -1） */
      mcuPinOf: (pin) => {
        const i = ni(pin);
        if (i === undefined) return -1;
        for (let k = 0; k < 20; k++) if (this.mcuNet(k) === i) return k;
        return -1;
      },
      powered: (vcc, gnd, min = 4) => !!v && (ni(vcc) !== undefined ? v.avgV[ni(vcc)] : 0) - (ni(gnd) !== undefined ? v.avgV[ni(gnd)] : 0) > min,
      V: (pin) => { const i = ni(pin); return v && i !== undefined ? v.avgV[i] : 0; },
      Vpk: (a, b) => {
        if (!v) return 0;
        const ia = ni(a), ib = ni(b);
        let m = -Infinity;
        for (const s of v.samples) m = Math.max(m, (ia !== undefined ? s[ia] : 0) - (ib !== undefined ? s[ib] : 0));
        return m;
      },
      I: (id) => (v ? v.dI.get(pid + ':' + id) || 0 : 0),
      S: (id) => (v ? v.sI.get(pid + ':' + id) || 0 : 0),
      burned: (id) => this.burned.has(pid + ':' + id),
      invalidate: () => { this.dirty = true; },
      floating: (pin) => { const i = ni(pin); return !v || i === undefined || !!v.floating[i]; },
      toneOf: (pin) => {
        if (!rt) return 0;
        const i = ni(pin);
        for (let k = 0; k < 20; k++) if (rt.pins[k].tone && rt.pins[k].mode === 1 && this.mcuNet(k) === i) return rt.pins[k].tone;
        return 0;
      },
      servoOf: (pin) => {
        if (!rt) return null;
        const i = ni(pin);
        for (const [k, ang] of rt.servos) if (this.mcuNet(k) === i) return ang;
        return null;
      },
    };
  }
  /** 超音波センサーの ECHO がつながったピンで pulseIn したときのパルス幅(µs) */
  echoPulse(pinNum) {
    const rt = this.runtime;
    if (!this.view || this.dirty) this.frame(0);
    for (const part of this.project.parts) {
      if (part.type !== 'ultrasonic') continue;
      const r = this.accessor(part);
      if (r.mcuPinOf('ECHO') !== pinNum || !r.powered('VCC', 'GND')) continue;
      const trig = r.mcuPinOf('TRIG');
      if (trig < 0 || !rt || rt.pins[trig].mode !== 1) return 0;
      return Math.round(ultrasonicCm(part) * 58.3);
    }
    return 0;
  }
  netVoltage(key) {
    const i = this.net.netOf.get(key);
    if (!this.view || i === undefined) return null;
    return { v: this.view.avgV[i], floating: !!this.view.floating[i] };
  }
}
