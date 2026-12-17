// マイコンの実行環境: Arduino 互換 API と仮想時間スケジューラ
import { transpile } from './transpiler.js';
import { PWM_PINS, mcuPinName } from './components.js';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const STOP = Symbol('stop');

// setTimeout(0) より速いマクロタスク
const mq = [];
const ch = new MessageChannel();
ch.port1.onmessage = () => { const f = mq.shift(); if (f) f(); };
const macrotask = () => new Promise((r) => { mq.push(r); ch.port2.postMessage(0); });

// Arduino の String メソッドを JS の文字列に追加
const SP = String.prototype;
const addM = (n, f) => { if (!SP[n]) Object.defineProperty(SP, n, { value: f, configurable: true, writable: true }); };
addM('toInt', function () { return parseInt(this, 10) || 0; });
addM('toFloat', function () { return parseFloat(this) || 0; });
addM('toDouble', function () { return parseFloat(this) || 0; });
addM('equals', function (o) { return String(this) === String(o); });
addM('equalsIgnoreCase', function (o) { return String(this).toLowerCase() === String(o).toLowerCase(); });
addM('compareTo', function (o) { return String(this) < String(o) ? -1 : String(this) > String(o) ? 1 : 0; });
addM('remove', function (i, n) { return n === undefined ? this.slice(0, i) : this.slice(0, i) + this.slice(i + n); });

export const INPUT = 0, OUTPUT = 1, INPUT_PULLUP = 2;

function fmtValue(x, f) {
  if (typeof x === 'number') {
    if (f !== undefined) {
      if (Number.isInteger(x) && [2, 8, 10, 16].includes(f)) return (x < 0 && f !== 10 ? (x >>> 0) : x).toString(f).toUpperCase();
      return x.toFixed(Math.max(0, Math.min(10, f)));
    }
    if (Number.isNaN(x)) return 'nan';
    if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
    return Number.isInteger(x) ? String(x) : x.toFixed(2);
  }
  if (typeof x === 'boolean') return x ? '1' : '0';
  if (x === undefined || x === null) return '';
  return String(x);
}

export function translateError(e) {
  const msg = e && e.message ? e.message : String(e);
  let m;
  if ((m = /^(\w+) is not defined/.exec(msg))) return `「${m[1]}」が定義されていません（宣言忘れ・スペルミス・大文字小文字の違い？）`;
  if ((m = /Cannot access '(\w+)' before initialization/.exec(msg))) return `「${m[1]}」を宣言より前で使っています`;
  if ((m = /(.+) is not a function/.exec(msg))) return `関数ではないものを呼び出しています: ${m[1]}`;
  if ((m = /Identifier '(\w+)' has already been declared/.exec(msg))) return `「${m[1]}」が二重に宣言されています`;
  if (/Unexpected token|Unexpected identifier|missing|Unexpected end|Invalid or unexpected/.test(msg)) return `文法エラー: ${msg}（セミコロンや括弧の付け忘れ？）`;
  if (e && e.name === 'RangeError' && /call stack/.test(msg)) return '関数の呼び出しが深すぎます（無限再帰？）';
  return (e && e.name ? e.name + ': ' : '') + msg;
}

export function errorLine(e) {
  const st = (e && e.stack) || '';
  const m = /<anonymous>:(\d+):\d+/.exec(st) || /AsyncFunction:(\d+):\d+/.exec(st) || /Function:(\d+):\d+/.exec(st);
  return m ? Math.max(1, +m[1] - 2) : null;
}

/** 構文エラーの行番号をブラウザの script 読み込みで調べる */
function diagnoseLine(body) {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const blob = new Blob(['window.__csDiag=async function(__api){' + body + '\n}'], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    let line = null;
    const onErr = (ev) => { if (ev.filename === url) { line = ev.lineno; ev.preventDefault(); } };
    window.addEventListener('error', onErr);
    const s = document.createElement('script');
    s.src = url;
    const done = () => { window.removeEventListener('error', onErr); s.remove(); URL.revokeObjectURL(url); delete window.__csDiag; resolve(line); };
    s.onload = done; s.onerror = done;
    document.head.appendChild(s);
  });
}

export class Runtime {
  /**
   * io: { serial(text), error(msg, line), warn(msg), stopped() }
   */
  constructor(sim, io) {
    this.sim = sim;
    this.io = io;
    this.gen = 0;
    this.running = false;
    this.speed = 1;
    this.resetState();
  }
  resetState() {
    this.pins = Array.from({ length: 20 }, () => ({ mode: INPUT, val: 0, pwm: null, tone: 0 }));
    this.servos = new Map();
    this.lcds = new Map(); // I2Cアドレス → 画面
    this.neo = new Map(); // ピン番号 → 表示中の色配列
    this.vt = 0;
    this.frameEnd = 0;
    this.timers = [];
    this.waiters = [];
    this.serialIn = '';
    this.tx = 0;
    this.warned = new Set();
    this.sliceStart = performance.now();
  }
  dirty() { this.sim.dirty = true; }

  async start(src) {
    this.stop();
    this.resetState();
    const gen = ++this.gen;
    let code;
    try {
      code = transpile(src).code;
    } catch (e) {
      this.io.error(e.message, e.line || null);
      return false;
    }
    const api = this.makeApi(gen);
    const names = Object.keys(api);
    const body = `const {${names.join(',')}} = __api; return (async () => {` + code +
      `\n;return { setup: typeof setup === 'function' ? setup : null, loop: typeof loop === 'function' ? loop : null };})();`;
    let factory;
    try {
      factory = new AsyncFunction('__api', body);
    } catch (e) {
      const line = await diagnoseLine(body);
      this.io.error(translateError(e), line);
      return false;
    }
    if (gen !== this.gen) return false;
    this.running = true;
    this.sim.runtime = this;
    this.dirty();
    this.main(factory, api, gen);
    await macrotask(); // setup() が最初の待ちに入るまで進めてから時間を動かす
    return true;
  }

  async main(factory, api, gen) {
    try {
      const prog = await factory(api);
      if (gen !== this.gen) return;
      if (!prog.setup && !prog.loop) this.io.warn('setup() と loop() が見つかりません');
      if (prog.setup) await prog.setup();
      if (!prog.loop) return;
      while (gen === this.gen) {
        await prog.loop();
        await this.tick(5, gen);
      }
    } catch (e) {
      if (e === STOP || gen !== this.gen) return;
      this.io.error(translateError(e), errorLine(e));
      this.stop();
      this.io.stopped();
    }
  }

  stop() {
    this.gen++;
    this.running = false;
    this.timers = [];
    this.waiters = [];
    for (const p of this.pins) { p.mode = INPUT; p.pwm = null; p.tone = 0; p.val = 0; }
    this.servos.clear();
    this.lcds.clear();
    this.neo.clear();
    this.dirty();
  }

  /** ループ1回ごとのコスト(µs)を仮想時間に加え、フレームの終わりなら次フレームまで待つ */
  tick(us, gen = this.gen) {
    if (gen !== this.gen) throw STOP;
    this.vt += us / 1000;
    if (this.vt >= this.frameEnd || performance.now() - this.sliceStart > 12) {
      return new Promise((r) => this.waiters.push(r));
    }
    return undefined;
  }

  /** 毎フレーム呼ぶ。仮想時間を dt(ms)*speed だけ進める */
  async runFrame(dt) {
    if (!this.running) return;
    const gen = this.gen;
    this.frameEnd = Math.max(this.frameEnd, this.vt) + dt * this.speed;
    if (this.frameEnd - this.vt > 250 * this.speed) this.frameEnd = this.vt + 250 * this.speed;
    this.sliceStart = performance.now();
    const deadline = this.sliceStart + 14;
    const w = this.waiters;
    this.waiters = [];
    for (const r of w) r();
    if (w.length) await macrotask();
    let guard = 0;
    while (gen === this.gen && guard++ < 20000 && performance.now() < deadline) {
      if (this.waiters.length || !this.timers.length) break;
      let mi = 0;
      for (let i = 1; i < this.timers.length; i++) if (this.timers[i].t < this.timers[mi].t) mi = i;
      const tm = this.timers[mi];
      if (tm.t > this.frameEnd) break;
      this.timers.splice(mi, 1);
      if (tm.t > this.vt) this.vt = tm.t;
      tm.fn();
      await macrotask();
    }
    if (gen === this.gen && !this.waiters.length) {
      let next = Infinity;
      for (const t of this.timers) next = Math.min(next, t.t);
      this.vt = Math.max(this.vt, Math.min(this.frameEnd, next));
    }
    if (this.tx > 0) this.tx--;
  }

  pin(p, fn) {
    const n = Math.trunc(Number(p));
    if (!(n >= 0 && n < 20)) throw new Error(`${fn}: ピン番号 ${p} は存在しません（0〜13, A0〜A5）`);
    return n;
  }

  makeApi(gen) {
    const rt = this;
    const out = (s) => { rt.io.serial(s); rt.tx = 3; };
    const Serial = {
      begin() {}, end() {}, flush() {},
      print(x, f) { out(fmtValue(x, f)); },
      println(x, f) { out((x === undefined ? '' : fmtValue(x, f)) + '\n'); },
      write(x) { out(typeof x === 'number' ? String.fromCharCode(x) : String(x)); },
      available() { return rt.serialIn.length; },
      read() {
        if (!rt.serialIn.length) return -1;
        const c = rt.serialIn.charCodeAt(0);
        rt.serialIn = rt.serialIn.slice(1);
        return c;
      },
      peek() { return rt.serialIn.length ? rt.serialIn.charCodeAt(0) : -1; },
      readString() { const s = rt.serialIn; rt.serialIn = ''; return s; },
      readStringUntil(c) {
        const ch = typeof c === 'number' ? String.fromCharCode(c) : c;
        const i = rt.serialIn.indexOf(ch);
        const s = i < 0 ? rt.serialIn : rt.serialIn.slice(0, i);
        rt.serialIn = i < 0 ? '' : rt.serialIn.slice(i + 1);
        return s;
      },
      parseInt() {
        const m = /-?\d+/.exec(rt.serialIn);
        if (!m) { rt.serialIn = ''; return 0; }
        rt.serialIn = rt.serialIn.slice(m.index + m[0].length);
        return parseInt(m[0], 10);
      },
      parseFloat() {
        const m = /-?\d+(\.\d+)?/.exec(rt.serialIn);
        if (!m) { rt.serialIn = ''; return 0; }
        rt.serialIn = rt.serialIn.slice(m.index + m[0].length);
        return parseFloat(m[0]);
      },
      setTimeout() {},
    };
    class Servo {
      constructor() { this.pin = -1; this.angle = 90; }
      attach(p) { this.pin = rt.pin(p, 'Servo.attach'); rt.servos.set(this.pin, this.angle); return 1; }
      detach() { rt.servos.delete(this.pin); this.pin = -1; }
      attached() { return this.pin >= 0; }
      write(a) {
        a = Number(a);
        if (a >= 544) a = ((a - 544) * 180) / (2400 - 544);
        this.angle = Math.max(0, Math.min(180, a));
        if (this.pin >= 0) rt.servos.set(this.pin, this.angle);
      }
      writeMicroseconds(us) { this.write(Math.max(544, Math.min(2400, us))); }
      read() { return Math.round(this.angle); }
    }
    class LiquidCrystal_I2C {
      constructor(addr = 0x27, cols = 16, rows = 2) {
        this.s = { addr: Number(addr), cols: Number(cols), rows: Number(rows), lines: [], light: false, on: true, cx: 0, cy: 0, ready: false };
        this.clear();
      }
      init() { this.s.ready = true; rt.lcds.set(this.s.addr, this.s); this.clear(); }
      begin() { this.init(); }
      clear() { this.s.lines = Array.from({ length: this.s.rows }, () => ' '.repeat(this.s.cols)); this.s.cx = 0; this.s.cy = 0; }
      home() { this.s.cx = 0; this.s.cy = 0; }
      setCursor(c, r) { this.s.cx = Math.max(0, Number(c) | 0); this.s.cy = Math.max(0, Math.min(this.s.rows - 1, Number(r) | 0)); }
      print(x, f) {
        const str = fmtValue(x, f);
        for (const ch of str) {
          const { cx, cy, cols } = this.s;
          if (cx < cols) { const l = this.s.lines[cy]; this.s.lines[cy] = l.slice(0, cx) + ch + l.slice(cx + 1); }
          this.s.cx++;
        }
        return str.length;
      }
      write(c) { return this.print(typeof c === 'number' ? String.fromCharCode(c) : c); }
      backlight() { this.s.light = true; }
      noBacklight() { this.s.light = false; }
      setBacklight(v) { this.s.light = !!v; }
      display() { this.s.on = true; }
      noDisplay() { this.s.on = false; }
      cursor() {} noCursor() {} blink() {} noBlink() {} createChar() {}
      scrollDisplayLeft() { this.s.lines = this.s.lines.map((l) => l.slice(1) + ' '); }
      scrollDisplayRight() { this.s.lines = this.s.lines.map((l) => ' ' + l.slice(0, -1)); }
    }
    class Adafruit_NeoPixel {
      constructor(n = 0, pin = 6) { this.n = Number(n) | 0; this.pin = Number(pin) | 0; this.px = new Array(this.n).fill(0); this.br = 255; }
      begin() { rt.pin(this.pin, 'Adafruit_NeoPixel'); const ps = rt.pins[this.pin]; ps.mode = OUTPUT; ps.val = 0; rt.dirty(); }
      show() {
        const k = this.br / 255;
        rt.neo.set(this.pin, this.px.map((c) => [((c >> 16) & 255) * k, ((c >> 8) & 255) * k, (c & 255) * k]));
      }
      setPixelColor(i, r, g, b) {
        if (i < 0 || i >= this.n) return;
        this.px[i] = g === undefined ? (Number(r) >>> 0) & 0xffffff : this.Color(r, g, b);
      }
      getPixelColor(i) { return this.px[i] || 0; }
      fill(c = 0, first = 0, count = 0) { const end = count ? Math.min(this.n, first + count) : this.n; for (let i = first; i < end; i++) this.px[i] = c & 0xffffff; }
      clear() { this.px.fill(0); }
      setBrightness(b) { this.br = Math.max(0, Math.min(255, Number(b) | 0)); }
      getBrightness() { return this.br; }
      numPixels() { return this.n; }
      updateLength(n) { this.n = n; this.px = new Array(n).fill(0); }
      setPin(p) { this.pin = p; }
      Color(r, g, b) { const c = (v) => Math.max(0, Math.min(255, Number(v) | 0)); return (c(r) << 16) | (c(g) << 8) | c(b); }
      ColorHSV(h = 0, s = 255, v = 255) {
        h = (((Number(h) % 65536) + 65536) % 65536) / 65536 * 6;
        const S = s / 255, Vv = v / 255, i = Math.floor(h), f = h - i;
        const p = Vv * (1 - S), q = Vv * (1 - S * f), t = Vv * (1 - S * (1 - f));
        const [r, g, b] = [[Vv, t, p], [q, Vv, p], [p, Vv, t], [p, q, Vv], [t, p, Vv], [Vv, p, q]][i % 6];
        return this.Color(r * 255, g * 255, b * 255);
      }
      gamma32(c) { return c; }
    }
    Adafruit_NeoPixel.Color = Adafruit_NeoPixel.prototype.Color;
    const Wire = { begin() {}, beginTransmission() {}, endTransmission() { return 0; }, write() { return 1; }, requestFrom() { return 0; }, available() { return 0; }, read() { return -1; }, setClock() {} };
    const arr = (...dims) => (dims.length ? Array.from({ length: Math.max(0, Number(dims[0]) || 0) }, () => (dims.length > 1 ? arr(...dims.slice(1)) : 0)) : 0);
    const sizeOf = (x) => (Array.isArray(x) ? x.reduce((s, e) => s + sizeOf(e), 0) : typeof x === 'string' ? x.length + 1 : 1);
    const api = {
      HIGH: 1, LOW: 0, INPUT, OUTPUT, INPUT_PULLUP, LED_BUILTIN: 13,
      A0: 14, A1: 15, A2: 16, A3: 17, A4: 18, A5: 19,
      DEC: 10, HEX: 16, OCT: 8, BIN: 2,
      PI: Math.PI, HALF_PI: Math.PI / 2, TWO_PI: Math.PI * 2, DEG_TO_RAD: Math.PI / 180, RAD_TO_DEG: 180 / Math.PI,
      Serial, Servo, LiquidCrystal_I2C, Adafruit_NeoPixel, Wire,
      NEO_GRB: 0x52, NEO_RGB: 0x06, NEO_GRBW: 0xd2, NEO_RGBW: 0x1b, NEO_KHZ800: 0, NEO_KHZ400: 0x100,
      async pulseIn(p, level = 1, timeout = 1000000) {
        p = rt.pin(p, 'pulseIn');
        const us = rt.sim.echoPulse(p);
        const dur = us > 0 && us <= timeout ? us : 0;
        await rt.tick(dur || Math.min(Number(timeout) || 0, 1000000), gen);
        return dur;
      },
      pinMode(p, m) {
        p = rt.pin(p, 'pinMode');
        const ps = rt.pins[p];
        ps.mode = m === OUTPUT ? OUTPUT : m === INPUT_PULLUP ? INPUT_PULLUP : INPUT;
        if (ps.mode !== OUTPUT) { ps.pwm = null; ps.tone = 0; }
        if (ps.mode === OUTPUT) ps.val = 0;
        rt.dirty();
      },
      digitalWrite(p, v) {
        p = rt.pin(p, 'digitalWrite');
        const ps = rt.pins[p];
        ps.pwm = null; ps.tone = 0;
        ps.val = v ? 1 : 0;
        if (ps.mode !== OUTPUT) {
          // 本物と同じく、INPUT のピンに HIGH を書くとプルアップになる
          ps.mode = ps.val ? INPUT_PULLUP : INPUT;
          if (!rt.warned.has('pm' + p)) { rt.warned.add('pm' + p); rt.io.warn(`ピン ${mcuPinName(p)} に digitalWrite していますが pinMode(${p}, OUTPUT) がありません（LEDが暗くなります）`); }
        }
        rt.dirty();
      },
      digitalRead(p) {
        p = rt.pin(p, 'digitalRead');
        rt.vt += 0.004;
        const ps = rt.pins[p];
        if (ps.mode === OUTPUT) return ps.val;
        const r = rt.sim.readMcuPin(p);
        if (r.floating) return Math.random() < 0.5 ? 1 : 0;
        return r.v > 2.5 ? 1 : 0;
      },
      analogRead(p) {
        p = Number(p);
        if (p >= 0 && p < 6) p += 14;
        p = rt.pin(p, 'analogRead');
        rt.vt += 0.1;
        const r = rt.sim.readMcuPin(p);
        if (r.floating) return Math.floor(300 + Math.random() * 300);
        return Math.round(Math.max(0, Math.min(1, r.v / 5)) * 1023);
      },
      analogWrite(p, v) {
        p = rt.pin(p, 'analogWrite');
        const ps = rt.pins[p];
        v = Math.max(0, Math.min(255, Math.trunc(Number(v) || 0)));
        ps.mode = OUTPUT; ps.tone = 0;
        if (!PWM_PINS.has(p)) {
          ps.pwm = null; ps.val = v >= 128 ? 1 : 0;
          if (!rt.warned.has('pwm' + p)) { rt.warned.add('pwm' + p); rt.io.warn(`ピン ${mcuPinName(p)} は PWM 非対応です（PWM は 3,5,6,9,10,11）`); }
        } else if (v === 0) { ps.pwm = null; ps.val = 0; }
        else if (v === 255) { ps.pwm = null; ps.val = 1; }
        else ps.pwm = v / 255;
        rt.dirty();
      },
      tone(p, f, dur) {
        p = rt.pin(p, 'tone');
        const ps = rt.pins[p];
        ps.mode = OUTPUT; ps.pwm = null; ps.tone = Math.max(1, Number(f) || 0);
        const myTone = ps.tone;
        if (dur) rt.timers.push({ t: rt.vt + Number(dur), fn: () => { if (ps.tone === myTone) { ps.tone = 0; rt.dirty(); } } });
        rt.dirty();
      },
      noTone(p) { p = rt.pin(p, 'noTone'); rt.pins[p].tone = 0; rt.pins[p].val = 0; rt.dirty(); },
      delay(ms) {
        if (gen !== rt.gen) throw STOP;
        ms = Number(ms) || 0;
        if (ms <= 0) return rt.tick(1, gen);
        return new Promise((r) => rt.timers.push({ t: rt.vt + ms, fn: r }));
      },
      delayMicroseconds(us) { return rt.tick(Number(us) || 0, gen); },
      millis: () => Math.floor(rt.vt),
      micros: () => Math.floor(rt.vt * 1000),
      __tick: () => rt.tick(2, gen),
      __arr: arr,
      __int: (x) => {
        if (typeof x === 'string') return x.length === 1 ? x.charCodeAt(0) : parseInt(x, 10) || 0;
        const v = Math.trunc(Number(x));
        return Number.isNaN(v) ? 0 : v;
      },
      __float: (x) => (typeof x === 'string' && x.length === 1 ? x.charCodeAt(0) : Number(x)),
      __char: (x) => (typeof x === 'number' ? String.fromCharCode(x) : String(x)),
      sizeof: sizeOf,
      F: (s) => s,
      map: (x, a, b, c, d) => Math.trunc(((x - a) * (d - c)) / (b - a)) + c,
      constrain: (x, a, b) => (x < a ? a : x > b ? b : x),
      min: Math.min, max: Math.max, abs: Math.abs, fabs: Math.abs, pow: Math.pow, sqrt: Math.sqrt, sq: (x) => x * x,
      sin: Math.sin, cos: Math.cos, tan: Math.tan, atan: Math.atan, atan2: Math.atan2, asin: Math.asin, acos: Math.acos,
      fmod: (a, b) => a % b,
      exp: Math.exp, log: Math.log, log10: Math.log10, floor: Math.floor, ceil: Math.ceil, round: Math.round,
      isnan: Number.isNaN, isinf: (x) => !Number.isFinite(x) && !Number.isNaN(x),
      random: (a, b) => (b === undefined ? Math.floor(Math.random() * a) : Math.floor(a + Math.random() * (b - a))),
      randomSeed: () => {},
      bitRead: (x, n) => (x >> n) & 1,
      bitSet: (x, n) => x | (1 << n),
      bitClear: (x, n) => x & ~(1 << n),
      bitWrite: (x, n, b) => (b ? x | (1 << n) : x & ~(1 << n)),
      bit: (n) => 1 << n,
      lowByte: (x) => x & 0xff,
      highByte: (x) => (x >> 8) & 0xff,
      isDigit: (c) => /[0-9]/.test(typeof c === 'number' ? String.fromCharCode(c) : c),
      isAlpha: (c) => /[A-Za-z]/.test(typeof c === 'number' ? String.fromCharCode(c) : c),
      interrupts: () => {}, noInterrupts: () => {},
    };
    return api;
  }
}
