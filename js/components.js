// 部品定義: ピン配置・回路モデル(stamp)・描画(svg)
// 座標系: 1グリッド = G px。ピンのローカル座標は G の倍数。

export const G = 20;
export const DEFS = {};
export const getDef = (t) => DEFS[t];

function def(type, d) {
  DEFS[type] = Object.assign(
    { type, dynamic: true, props: [], defaults: {}, pinStyle: 'lead', internal: null },
    d,
  );
}

export const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function fmtOhm(r) {
  if (r >= 1e6) return +(r / 1e6).toFixed(2) + 'MΩ';
  if (r >= 1e3) return +(r / 1e3).toFixed(2) + 'kΩ';
  return +(+r).toFixed(2) + 'Ω';
}
export const fmtmA = (i) => (Math.abs(i) * 1000).toFixed(1) + 'mA';
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// LED の電流 → 明るさ(0..1)
export function brightness(i) {
  if (!(i > 3e-5)) return 0;
  return Math.min(1, 0.15 + 0.85 * Math.sqrt(i / 0.015));
}

export const LED_COLORS = {
  red: { name: '赤', vf: 1.8, body: '#e53935', glow: '#ff3b30' },
  orange: { name: 'オレンジ', vf: 2.0, body: '#fb8c00', glow: '#ff9500' },
  yellow: { name: '黄', vf: 2.0, body: '#fdd835', glow: '#ffe600' },
  green: { name: '緑', vf: 2.1, body: '#43a047', glow: '#32ff5a' },
  blue: { name: '青', vf: 3.0, body: '#1e88e5', glow: '#3d8bff' },
  white: { name: '白', vf: 3.0, body: '#e0e0e0', glow: '#ffffff' },
};
const LED_RON = 12;
export const LED_MAX_I = 0.045; // これを超えると焼損

const OHM_OPTIONS = [10, 47, 100, 220, 330, 470, 1000, 2200, 4700, 10000, 22000, 47000, 100000, 1000000];

/* ------------------------------------------------------------------ */
/* マイコンボード                                                       */
/* ------------------------------------------------------------------ */
export const MCU_TOP = [
  ['GND1', 120, 'GND'], ['D13', 140, '13'], ['D12', 160, '12'], ['D11', 180, '~11'], ['D10', 200, '~10'],
  ['D9', 220, '~9'], ['D8', 240, '8'], ['D7', 280, '7'], ['D6', 300, '~6'], ['D5', 320, '~5'],
  ['D4', 340, '4'], ['D3', 360, '~3'], ['D2', 380, '2'], ['D1', 400, 'TX1'], ['D0', 420, 'RX0'],
];
export const MCU_BOT = [
  ['3V3', 160, '3.3V'], ['5V', 180, '5V'], ['GND2', 200, 'GND'], ['GND3', 220, 'GND'],
  ['A0', 280, 'A0'], ['A1', 300, 'A1'], ['A2', 320, 'A2'], ['A3', 340, 'A3'], ['A4', 360, 'A4'], ['A5', 380, 'A5'],
];
export const PWM_PINS = new Set([3, 5, 6, 9, 10, 11]);
export const mcuPinName = (n) => (n < 14 ? 'D' + n : 'A' + (n - 14));

const mcuPins = [
  ...MCU_TOP.map(([n, x, l]) => ({ n, x, y: 20, l: pinLabel(n, l) })),
  ...MCU_BOT.map(([n, x, l]) => ({ n, x, y: 220, l: pinLabel(n, l) })),
];
function pinLabel(n, l) {
  if (n.startsWith('GND')) return 'GND';
  if (n === '5V' || n === '3V3') return l + ' 電源';
  if (n[0] === 'D') {
    const k = +n.slice(1);
    return 'D' + k + (PWM_PINS.has(k) ? ' (PWM~)' : '') + (k === 13 ? ' / LED_BUILTIN' : '');
  }
  return n + ' (アナログ入力)';
}

def('mcu', {
  label: 'マイコンボード', cat: 'マイコン', desc: 'Arduino互換のマイコンボード。右のコードで動きます。',
  pins: mcuPins, pinStyle: 'none', bbox: { x: -20, y: 0, w: 480, h: 240 },
  stamp(p, c) {
    c.gnd(c.n('GND1')); c.gnd(c.n('GND2')); c.gnd(c.n('GND3'));
    c.src(c.n('5V'), -1, 5, 0.1, 'v5');
    c.src(c.n('3V3'), -1, 3.3, 0.5, 'v33');
    const rt = c.env.runtimeFor(p);
    if (rt) {
      for (let i = 0; i < 20; i++) {
        const ps = rt.pins[i];
        const n = c.n(mcuPinName(i));
        if (ps.mode === 2) c.src(n, -1, 5, 35000, null);
        else if (ps.mode === 1) {
          let level = ps.val;
          if (ps.tone) level = c.env.phase < 0.5 ? 1 : 0;
          else if (ps.pwm != null) level = c.env.phase < ps.pwm ? 1 : 0;
          c.src(n, -1, level ? 5 : 0, 25, 'p' + i);
        }
      }
    }
    const nl = c.node('L');
    c.R(c.n('D13'), nl, 1000);
    c.D(nl, -1, 1.8, LED_RON, 'L');
  },
  warn(p, r) {
    const w = [];
    if (Math.abs(r.S('v5')) > 1) w.push('5V と GND がショートしています！');
    if (Math.abs(r.S('v33')) > 1) w.push('3.3V と GND がショートしています！');
    for (let i = 0; i < 20; i++) {
      const I = r.S('p' + i);
      if (Math.abs(I) > 0.04) w.push(`ピン ${mcuPinName(i)} に ${fmtmA(I)} 流れています（上限 40mA）。抵抗を入れましょう`);
    }
    return w;
  },
  svg(p, r) {
    const b = brightness(r.I('L'));
    const tx = r.ui.tx > 0;
    let s = `<rect x="0" y="0" width="460" height="240" rx="10" fill="#0f6e7a" stroke="#0a4f58" stroke-width="2"/>
<circle cx="16" cy="44" r="6" fill="#0a4f58"/><circle cx="444" cy="44" r="6" fill="#0a4f58"/><circle cx="444" cy="200" r="6" fill="#0a4f58"/><circle cx="70" cy="226" r="6" fill="#0a4f58"/>
<rect x="-18" y="40" width="70" height="56" rx="3" fill="#c9ccd1" stroke="#8b8f96"/><rect x="-12" y="50" width="20" height="36" fill="#a7abb2"/>
<rect x="-10" y="150" width="58" height="58" rx="4" fill="#222"/><circle cx="19" cy="179" r="12" fill="#111" stroke="#333"/>
<rect x="108" y="8" width="144" height="24" rx="2" fill="#1b1b1b"/><rect x="268" y="8" width="164" height="24" rx="2" fill="#1b1b1b"/>
<rect x="148" y="208" width="84" height="24" rx="2" fill="#1b1b1b"/><rect x="268" y="208" width="124" height="24" rx="2" fill="#1b1b1b"/>
<rect x="232" y="118" width="170" height="46" rx="3" fill="#1d1d1d"/>`;
    for (let i = 0; i < 14; i++) s += `<rect x="${238 + i * 11.6}" y="112" width="5" height="6" fill="#bbb"/><rect x="${238 + i * 11.6}" y="164" width="5" height="6" fill="#bbb"/>`;
    s += `<text x="317" y="146" class="chip-t">CS328P</text>
<text x="70" y="128" class="mcu-logo">CircuitStudio</text><text x="70" y="148" class="mcu-logo2">UNO</text>
<rect x="88" y="58" width="12" height="7" rx="1" fill="${b > 0 ? '#ffcc33' : '#7a6a3a'}"/>${b > 0 ? `<circle cx="94" cy="61" r="${8 + 6 * b}" fill="#ffb300" opacity="${0.3 + 0.6 * b}" filter="url(#glow)"/>` : ''}<text x="106" y="65" class="mcu-sm">L</text>
<rect x="88" y="72" width="12" height="7" rx="1" fill="${tx ? '#ffcc33' : '#7a6a3a'}"/><text x="106" y="79" class="mcu-sm">TX</text>
<rect x="400" y="62" width="12" height="7" rx="1" fill="#39ff6a"/><circle cx="406" cy="65" r="7" fill="#39ff6a" opacity=".45" filter="url(#glow)"/><text x="416" y="69" class="mcu-sm">ON</text>
<circle cx="440" cy="110" r="9" fill="#ccc" stroke="#888"/><circle cx="440" cy="110" r="5" fill="#d33"/>`;
    for (const pin of mcuPins) {
      s += `<rect x="${pin.x - 5}" y="${pin.y - 5}" width="10" height="10" fill="#4a4a4a"/><rect x="${pin.x - 3}" y="${pin.y - 3}" width="6" height="6" fill="#050505"/>`;
    }
    for (const [, x, l] of MCU_TOP) s += `<text x="${x}" y="44" class="mcu-pl">${l}</text>`;
    for (const [, x, l] of MCU_BOT) s += `<text x="${x}" y="202" class="mcu-pl">${l}</text>`;
    s += `<text x="350" y="58" class="mcu-sm2">DIGITAL (PWM~)</text><text x="330" y="190" class="mcu-sm2">ANALOG IN</text><text x="190" y="190" class="mcu-sm2">POWER</text>`;
    return s;
  },
});

/* ------------------------------------------------------------------ */
/* ブレッドボード                                                       */
/* ------------------------------------------------------------------ */
export const BB_COLS = 30;
export const BB_ROWS = { a: 60, b: 80, c: 100, d: 120, e: 140, f: 180, g: 200, h: 220, i: 240, j: 260 };
export const BB_RAILS = { 'T+': 0, 'T-': 20, 'B+': 300, 'B-': 320 };
let bbPinsCache = null;
let bbSvgCache = null;
function bbPins() {
  if (bbPinsCache) return bbPinsCache;
  const pins = [];
  for (let c = 1; c <= BB_COLS; c++) {
    const x = (c - 1) * G;
    for (const [rn, y] of Object.entries(BB_RAILS)) pins.push({ n: rn + c, x, y, l: `${rn[1] === '+' ? '+' : '−'}レール (${rn[0] === 'T' ? '上' : '下'})` });
    for (const [rn, y] of Object.entries(BB_ROWS)) pins.push({ n: rn + c, x, y, l: `${rn}${c}` });
  }
  return (bbPinsCache = pins);
}
def('breadboard', {
  label: 'ブレッドボード', cat: '基本', desc: '縦5穴ずつ(a〜e / f〜j)と横の電源レールが内部でつながっています。',
  pins: () => bbPins(), pinStyle: 'none', dynamic: false, layer: 0,
  bbox: { x: -34, y: -20, w: 648, h: 360 },
  internal() {
    const groups = [];
    for (const rn of Object.keys(BB_RAILS)) groups.push(Array.from({ length: BB_COLS }, (_, i) => rn + (i + 1)));
    for (let c = 1; c <= BB_COLS; c++) {
      groups.push(['a', 'b', 'c', 'd', 'e'].map((r) => r + c));
      groups.push(['f', 'g', 'h', 'i', 'j'].map((r) => r + c));
    }
    return groups;
  },
  svg() {
    if (bbSvgCache) return bbSvgCache;
    const W = (BB_COLS - 1) * G;
    let s = `<rect x="-34" y="-20" width="${W + 68}" height="360" rx="8" fill="#f3f0e8" stroke="#d2cdc0" stroke-width="2"/>
<rect x="-34" y="152" width="${W + 68}" height="16" fill="#e2ddd0"/>
<line x1="-14" y1="-11" x2="${W + 14}" y2="-11" stroke="#e53935" stroke-width="2"/><line x1="-14" y1="31" x2="${W + 14}" y2="31" stroke="#1e63c9" stroke-width="2"/>
<line x1="-14" y1="289" x2="${W + 14}" y2="289" stroke="#e53935" stroke-width="2"/><line x1="-14" y1="331" x2="${W + 14}" y2="331" stroke="#1e63c9" stroke-width="2"/>
<text x="-24" y="4" class="bb-rail" fill="#e53935">+</text><text x="-24" y="24" class="bb-rail" fill="#1e63c9">−</text>
<text x="-24" y="304" class="bb-rail" fill="#e53935">+</text><text x="-24" y="324" class="bb-rail" fill="#1e63c9">−</text>
<text x="${W + 24}" y="4" class="bb-rail" fill="#e53935">+</text><text x="${W + 24}" y="24" class="bb-rail" fill="#1e63c9">−</text>
<text x="${W + 24}" y="304" class="bb-rail" fill="#e53935">+</text><text x="${W + 24}" y="324" class="bb-rail" fill="#1e63c9">−</text>`;
    for (const [rn, y] of Object.entries(BB_ROWS)) {
      s += `<text x="-22" y="${y + 3.5}" class="bb-lbl">${rn}</text><text x="${W + 22}" y="${y + 3.5}" class="bb-lbl">${rn}</text>`;
    }
    for (let c = 1; c <= BB_COLS; c++) {
      if (c === 1 || c % 5 === 0) {
        const x = (c - 1) * G;
        s += `<text x="${x}" y="46" class="bb-lbl">${c}</text><text x="${x}" y="282" class="bb-lbl">${c}</text>`;
      }
    }
    for (const p of bbPins()) s += `<rect x="${p.x - 3.5}" y="${p.y - 3.5}" width="7" height="7" rx="1" class="bb-hole"/>`;
    return (bbSvgCache = s);
  },
});

/* ------------------------------------------------------------------ */
/* 受動部品                                                             */
/* ------------------------------------------------------------------ */
const BAND = ['#111', '#7b4a1e', '#d32f2f', '#f57c00', '#fdd835', '#388e3c', '#1e63c9', '#7b1fa2', '#888', '#f5f5f5'];
function bands(r) {
  r = Math.max(1, r);
  let exp = Math.floor(Math.log10(r)) - 1;
  let d = Math.round(r / 10 ** exp);
  if (d >= 100) { d = Math.round(d / 10); exp++; }
  const mult = exp < 0 ? (exp === -1 ? '#c9a227' : '#b0b0b0') : BAND[Math.min(9, exp)];
  return [BAND[Math.floor(d / 10)], BAND[d % 10], mult, '#c9a227'];
}

def('resistor', {
  label: '抵抗', cat: '基本', desc: '電流を制限します。LEDには必ず直列に入れましょう。',
  pins: [{ n: '1', x: 0, y: 0, l: '端子1' }, { n: '2', x: 80, y: 0, l: '端子2' }],
  bbox: { x: -4, y: -12, w: 88, h: 30 }, dynamic: false,
  defaults: { r: 220 },
  props: [{ k: 'r', label: '抵抗値', type: 'ohm', options: OHM_OPTIONS }],
  stamp(p, c) { c.R(c.n('1'), c.n('2'), Math.max(0.01, +p.props.r || 220)); },
  svg(p) {
    const bs = bands(+p.props.r || 220);
    return `<line x1="0" y1="0" x2="80" y2="0" class="leg"/>
<rect x="18" y="-7" width="44" height="14" rx="6" fill="#e3c99a" stroke="#b89b68"/>
${bs.map((c, i) => `<rect x="${24 + i * 8 + (i === 3 ? 4 : 0)}" y="-7" width="4" height="14" fill="${c}"/>`).join('')}
<text x="40" y="20" class="part-t">${fmtOhm(+p.props.r || 220)}</text>`;
  },
});

def('led', {
  label: 'LED', cat: '出力', desc: '長い足(+)がアノード。電流が流れると光ります。流しすぎると焼損します。',
  pins: [{ n: 'A', x: 0, y: 0, l: 'アノード (+, 長い足)' }, { n: 'K', x: 20, y: 0, l: 'カソード (−, 短い足)' }],
  bbox: { x: -6, y: -40, w: 32, h: 44 },
  defaults: { color: 'red' },
  props: [{ k: 'color', label: '色', type: 'select', options: Object.entries(LED_COLORS).map(([k, v]) => [k, v.name]) }, { k: '_replace', label: '交換する', type: 'button' }],
  stamp(p, c) {
    if (c.env.burned.has(p.id + ':d')) return;
    const col = LED_COLORS[p.props.color] || LED_COLORS.red;
    c.D(c.n('A'), c.n('K'), col.vf, LED_RON, 'd', true);
  },
  warn(p, r) { return r.burned('d') ? ['LED が焼損しました。抵抗を直列に入れて電流を制限しましょう（右クリックやプロパティで交換）'] : []; },
  svg(p, r) {
    const col = LED_COLORS[p.props.color] || LED_COLORS.red;
    const burned = r.burned('d');
    const b = burned ? 0 : brightness(r.I('d'));
    return `<path d="M0 0 V-8 L3 -11 V-15" class="leg"/><path d="M20 0 V-15" class="leg"/>
${b > 0 ? `<circle cx="10" cy="-27" r="${13 + 12 * b}" fill="${col.glow}" opacity="${0.25 + 0.6 * b}" filter="url(#glow)"/>` : ''}
<path d="M-1 -14 H21 V-17 H-1 Z" fill="${burned ? '#333' : col.body}"/>
<path d="M1 -16 V-28 A9 9 0 0 1 19 -28 V-16 Z" fill="${burned ? '#3a3a3a' : col.body}" fill-opacity="${burned ? 1 : 0.55 + 0.45 * b}" stroke="rgba(0,0,0,.35)"/>
<path d="M4.5 -19 V-28 A6 6 0 0 1 8 -33" stroke="#fff" stroke-opacity=".55" fill="none" stroke-width="1.5"/>
${b > 0 ? `<circle cx="10" cy="-26" r="5" fill="#fff" opacity="${0.7 * b}"/>` : ''}
${burned ? '<text x="10" y="-38" class="warn-t">焼損</text><path d="M6 -40 q4 -6 0 -12 M13 -40 q4 -6 0 -12" stroke="#777" fill="none"/>' : ''}
<text x="-5" y="-4" class="pin-t">+</text>`;
  },
});

def('rgbled', {
  label: 'RGB LED', cat: '出力', desc: 'カソードコモン。R・G・B をPWMで混ぜると色が作れます。',
  pins: [{ n: 'R', x: 0, y: 0, l: '赤 (R) アノード' }, { n: 'C', x: 20, y: 0, l: '共通カソード (GND)' }, { n: 'G', x: 40, y: 0, l: '緑 (G) アノード' }, { n: 'B', x: 60, y: 0, l: '青 (B) アノード' }],
  bbox: { x: -4, y: -46, w: 68, h: 50 },
  stamp(p, c) {
    const k = c.n('C');
    if (!c.env.burned.has(p.id + ':r')) c.D(c.n('R'), k, 1.9, LED_RON, 'r', true);
    if (!c.env.burned.has(p.id + ':g')) c.D(c.n('G'), k, 2.8, LED_RON, 'g', true);
    if (!c.env.burned.has(p.id + ':b')) c.D(c.n('B'), k, 2.9, LED_RON, 'b', true);
  },
  props: [{ k: '_replace', label: '交換する', type: 'button' }],
  warn(p, r) { return ['r', 'g', 'b'].some((x) => r.burned(x)) ? ['RGB LED が焼損しました。各色に抵抗を入れましょう'] : []; },
  svg(p, r) {
    const R = brightness(r.I('r')), Gc = brightness(r.I('g')), B = brightness(r.I('b'));
    const m = Math.max(R, Gc, B);
    const col = `rgb(${Math.round(255 * R)},${Math.round(255 * Gc)},${Math.round(255 * B)})`;
    const burned = ['r', 'g', 'b'].some((x) => r.burned(x));
    return `<path d="M0 0 V-14 L22 -18" class="leg"/><path d="M20 0 V-18" class="leg"/><path d="M40 0 V-14 L38 -18" class="leg"/><path d="M60 0 V-14 L42 -18" class="leg"/>
${m > 0 ? `<circle cx="30" cy="-32" r="${16 + 12 * m}" fill="${col}" opacity="${0.3 + 0.6 * m}" filter="url(#glow)"/>` : ''}
<path d="M16 -17 H44 V-20 H16 Z" fill="#ddd"/>
<path d="M18 -19 V-34 A12 12 0 0 1 42 -34 V-19 Z" fill="${m > 0 ? col : '#eef1f4'}" fill-opacity="${0.55 + 0.45 * m}" stroke="rgba(0,0,0,.3)"/>
${burned ? '<text x="30" y="-48" class="warn-t">焼損</text>' : ''}
<text x="0" y="12" class="pin-t">R</text><text x="20" y="12" class="pin-t">−</text><text x="40" y="12" class="pin-t">G</text><text x="60" y="12" class="pin-t">B</text>`;
  },
});

def('button', {
  label: 'タクトスイッチ', cat: '入力', desc: 'クリックしている間だけ ON になります。',
  pins: [{ n: '1', x: 0, y: 0, l: '端子1' }, { n: '2', x: 40, y: 0, l: '端子2' }],
  bbox: { x: -4, y: -34, w: 48, h: 38 },
  stamp(p, c) { if (c.env.ui(p).pressed) c.R(c.n('1'), c.n('2'), 0.05); },
  svg(p, r) {
    const on = !!r.ui.pressed;
    return `<path d="M0 0 V-6 M40 0 V-6" class="leg"/>
<rect x="2" y="-32" width="36" height="28" rx="3" fill="#2b2b2b" stroke="#111"/>
<circle cx="5" cy="-29" r="1.5" fill="#666"/><circle cx="35" cy="-29" r="1.5" fill="#666"/><circle cx="5" cy="-7" r="1.5" fill="#666"/><circle cx="35" cy="-7" r="1.5" fill="#666"/>
<circle cx="20" cy="-18" r="${on ? 8 : 9}" fill="${on ? '#8a1c1c' : '#d33'}" stroke="#600" data-act="press" class="act"/>`;
  },
});

def('switch', {
  label: 'スライドスイッチ', cat: '入力', desc: 'クリックで ON / OFF を切り替えます。',
  pins: [{ n: '1', x: 0, y: 0, l: '端子1' }, { n: '2', x: 40, y: 0, l: '端子2' }],
  bbox: { x: -6, y: -42, w: 52, h: 46 },
  defaults: { on: false },
  props: [{ k: 'on', label: 'ON', type: 'check' }],
  stamp(p, c) { if (p.props.on) c.R(c.n('1'), c.n('2'), 0.05); },
  svg(p) {
    const on = !!p.props.on;
    return `<path d="M0 0 V-6 M40 0 V-6" class="leg"/>
<g data-act="toggle" class="act"><rect x="-4" y="-26" width="48" height="20" rx="3" fill="#3d4652" stroke="#222"/>
<rect x="4" y="-21" width="32" height="10" rx="2" fill="#1d232b"/>
<rect x="${on ? 21 : 5}" y="-24" width="14" height="16" rx="2" fill="#e8e8e8" stroke="#999"/></g>
<text x="20" y="-30" class="part-t">${on ? 'ON' : 'OFF'}</text>`;
  },
});

def('pot', {
  label: 'ボリューム', cat: '入力', desc: '可変抵抗。つまみをドラッグして回します。中央が出力(ワイパー)。',
  pins: [{ n: '1', x: 0, y: 0, l: '端子1 (GND側)' }, { n: 'W', x: 20, y: 0, l: 'ワイパー (出力)' }, { n: '2', x: 40, y: 0, l: '端子2 (5V側)' }],
  bbox: { x: -8, y: -62, w: 56, h: 66 },
  defaults: { value: 0.5, r: 10000 },
  props: [{ k: 'value', label: '位置', type: 'range', min: 0, max: 1, step: 0.01 }, { k: 'r', label: '全抵抗', type: 'ohm', options: [1000, 10000, 100000] }],
  stamp(p, c) {
    const R = +p.props.r || 10000, v = clamp01(+p.props.value);
    c.R(c.n('1'), c.n('W'), Math.max(0.5, R * v));
    c.R(c.n('W'), c.n('2'), Math.max(0.5, R * (1 - v)));
  },
  svg(p) {
    const v = clamp01(+p.props.value);
    const a = -135 + 270 * v;
    return `<path d="M0 0 V-8 M20 0 V-8 M40 0 V-8" class="leg"/>
<rect x="-6" y="-48" width="52" height="42" rx="4" fill="#1f5fa8" stroke="#123c6b"/>
<g data-act="drag:value" class="act"><circle cx="20" cy="-27" r="15" fill="#d9dde3" stroke="#888"/>
<g transform="rotate(${a} 20 -27)"><rect x="18.5" y="-41" width="3" height="11" rx="1" fill="#333"/></g></g>
<text x="20" y="-52" class="part-t">${Math.round(v * 100)}%</text>`;
  },
});

def('ldr', {
  label: '光センサー(CdS)', cat: '入力', desc: '明るいほど抵抗が小さくなります。光の強さはドラッグで調整。',
  pins: [{ n: '1', x: 0, y: 0, l: '端子1' }, { n: '2', x: 40, y: 0, l: '端子2' }],
  bbox: { x: -6, y: -62, w: 52, h: 66 },
  defaults: { light: 0.5 },
  props: [{ k: 'light', label: '明るさ', type: 'range', min: 0, max: 1, step: 0.01 }],
  stamp(p, c) {
    const l = clamp01(+p.props.light);
    c.R(c.n('1'), c.n('2'), 200000 * 10 ** (-2 * l));
  },
  svg(p) {
    const l = clamp01(+p.props.light);
    let rays = '';
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      rays += `<line x1="${20 + Math.cos(a) * 15}" y1="${-26 + Math.sin(a) * 15}" x2="${20 + Math.cos(a) * 21}" y2="${-26 + Math.sin(a) * 21}"/>`;
    }
    return `<path d="M0 0 V-14 L10 -20 M40 0 V-14 L30 -20" class="leg"/>
<g data-act="drag:light" class="act">
<g stroke="#ffb300" stroke-width="2.5" opacity="${0.15 + 0.85 * l}" stroke-linecap="round">${rays}</g>
<circle cx="20" cy="-26" r="12" fill="#f2e6c9" stroke="#b9a678"/>
<path d="M12 -31 h16 M12 -26 h16 M12 -21 h16 M12 -31 q-3 2.5 0 5 M28 -26 q3 2.5 0 5" stroke="#b0442a" stroke-width="1.6" fill="none"/></g>
<text x="20" y="-50" class="part-t">☀ ${Math.round(l * 100)}%</text>`;
  },
});

def('battery', {
  label: '電池', cat: '電源', desc: 'マイコンなしでも回路を動かせる電源です。',
  pins: [{ n: '-', x: 0, y: 0, l: 'マイナス (−)' }, { n: '+', x: 80, y: 0, l: 'プラス (+)' }],
  bbox: { x: -4, y: -18, w: 88, h: 36 }, dynamic: false,
  defaults: { v: 9 },
  props: [{ k: 'v', label: '電圧', type: 'select', options: [[1.5, '1.5V'], [3, '3V'], [4.5, '4.5V'], [6, '6V'], [9, '9V']] }],
  stamp(p, c) { c.src(c.n('+'), c.n('-'), +p.props.v || 9, 0.5, 's'); },
  warn(p, r) { return Math.abs(r.S('s')) > 1.5 ? ['電池がショートしています！'] : []; },
  svg(p) {
    return `<line x1="0" y1="0" x2="10" y2="0" class="leg"/><line x1="70" y1="0" x2="80" y2="0" class="leg"/>
<rect x="10" y="-14" width="60" height="28" rx="4" fill="#222" stroke="#000"/><rect x="50" y="-14" width="20" height="28" rx="3" fill="#c9a227"/>
<rect x="70" y="-6" width="4" height="12" fill="#999"/>
<text x="32" y="5" class="bat-t">${+p.props.v || 9}V</text><text x="60" y="5" class="bat-p">+</text><text x="16" y="5" class="bat-p" fill="#fff">−</text>`;
  },
});

/* ------------------------------------------------------------------ */
/* 出力デバイス                                                         */
/* ------------------------------------------------------------------ */
def('buzzer', {
  label: 'ブザー', cat: '出力', desc: 'tone() で好きな音程を鳴らせます。電圧をかけるだけでも鳴ります。',
  pins: [{ n: '+', x: 0, y: 0, l: 'プラス (+)' }, { n: '-', x: 40, y: 0, l: 'マイナス (−)' }],
  bbox: { x: -4, y: -48, w: 48, h: 52 },
  stamp(p, c) { c.R(c.n('+'), c.n('-'), 400); },
  sound(p, r) {
    if (r.Vpk('+', '-') < 2) return null;
    return r.toneOf('+') || 2300;
  },
  svg(p, r) {
    const on = !!r.ui.sounding;
    return `<path d="M0 0 V-8 M40 0 V-8" class="leg"/>
<circle cx="20" cy="-24" r="18" fill="#1c1c1c" stroke="#000"/><circle cx="20" cy="-24" r="4" fill="#444"/>
<text x="6" y="-30" class="bat-p" fill="#fff">+</text>
${on ? `<g stroke="#ff9800" stroke-width="2" fill="none" class="wave"><path d="M42 -34 q6 10 0 20"/><path d="M48 -38 q9 14 0 28"/><path d="M-2 -34 q-6 10 0 20"/></g>` : ''}`;
  },
});

def('motor', {
  label: 'DCモーター', cat: '出力', desc: '電圧に比例して回転します。マイコンのピンで直接動かすと電流オーバーに！',
  pins: [{ n: '1', x: 0, y: 0, l: '端子1' }, { n: '2', x: 40, y: 0, l: '端子2' }],
  bbox: { x: -8, y: -62, w: 56, h: 66 },
  stamp(p, c) { c.R(c.n('1'), c.n('2'), 20); },
  tick(p, r, dt) {
    const v = r.V('1') - r.V('2');
    r.ui.ang = ((r.ui.ang || 0) + v * dt * 0.25) % 360;
  },
  svg(p, r) {
    const a = r.ui.ang || 0;
    return `<path d="M0 0 V-10 M40 0 V-10" class="leg"/>
<rect x="4" y="-16" width="32" height="8" fill="#aaa"/>
<circle cx="20" cy="-36" r="22" fill="#b9bec6" stroke="#6c727a" stroke-width="2"/>
<g transform="rotate(${a.toFixed(1)} 20 -36)"><path d="M20 -36 L20 -56 Q30 -50 20 -36 M20 -36 L37 -26 Q27 -22 20 -36 M20 -36 L3 -26 Q7 -36 20 -36" fill="#3d7bd9" stroke="#1d4e99"/></g>
<circle cx="20" cy="-36" r="4" fill="#333"/>`;
  },
});

def('servo', {
  label: 'サーボモーター', cat: '出力', desc: 'Servo ライブラリで角度(0〜180°)を指定します。茶=GND 赤=5V 橙=信号',
  pins: [{ n: 'GND', x: 0, y: 0, l: 'GND (茶)' }, { n: 'VCC', x: 20, y: 0, l: '電源 5V (赤)' }, { n: 'SIG', x: 40, y: 0, l: '信号 (橙)' }],
  bbox: { x: -36, y: -100, w: 112, h: 104 },
  stamp(p, c) { c.R(c.n('VCC'), c.n('GND'), 500); },
  tick(p, r, dt) {
    const powered = r.V('VCC') - r.V('GND') > 4;
    const target = powered ? r.servoOf('SIG') : null;
    if (r.ui.ang == null) r.ui.ang = 90;
    if (target != null) {
      const d = target - r.ui.ang, step = 0.6 * dt; // 600°/s
      r.ui.ang += Math.abs(d) < step ? d : Math.sign(d) * step;
    }
  },
  svg(p, r) {
    const a = r.ui.ang == null ? 90 : r.ui.ang;
    return `<path d="M0 0 V-20 L5 -36" stroke="#7b4a1e" class="wire-s"/><path d="M20 0 V-36" stroke="#d32f2f" class="wire-s"/><path d="M40 0 V-20 L35 -36" stroke="#f57c00" class="wire-s"/>
<rect x="-34" y="-82" width="108" height="10" rx="2" fill="#1f5fa8"/>
<rect x="-20" y="-96" width="80" height="60" rx="4" fill="#2a6fc0" stroke="#1d4e99"/>
<circle cx="20" cy="-66" r="12" fill="#fff" stroke="#bbb"/>
<g transform="rotate(${(-a).toFixed(1)} 20 -66)"><path d="M20 -71 L54 -68 Q58 -66 54 -64 L20 -61 Z" fill="#f4f4f4" stroke="#aaa"/><circle cx="20" cy="-66" r="6" fill="#eee" stroke="#999"/></g>
<text x="20" y="-40" class="part-t" fill="#fff">${Math.round(a)}°</text>`;
  },
});

const SEG = {
  a: [28, 16, 24, 6], b: [52, 22, 6, 15], c: [52, 43, 6, 15], d: [28, 58, 24, 6],
  e: [22, 43, 6, 15], f: [22, 22, 6, 15], g: [28, 37, 24, 6],
};
def('seg7', {
  label: '7セグLED', cat: '出力', desc: 'カソードコモンの7セグメント表示器。COMをGNDへ。',
  pins: [
    { n: 'g', x: 0, y: 0, l: 'セグメント g' }, { n: 'f', x: 20, y: 0, l: 'セグメント f' }, { n: 'COM1', x: 40, y: 0, l: 'COM (共通カソード)' }, { n: 'a', x: 60, y: 0, l: 'セグメント a' }, { n: 'b', x: 80, y: 0, l: 'セグメント b' },
    { n: 'e', x: 0, y: 80, l: 'セグメント e' }, { n: 'd', x: 20, y: 80, l: 'セグメント d' }, { n: 'COM2', x: 40, y: 80, l: 'COM (共通カソード)' }, { n: 'c', x: 60, y: 80, l: 'セグメント c' }, { n: 'dp', x: 80, y: 80, l: '小数点 dp' },
  ],
  internal: () => [['COM1', 'COM2']],
  bbox: { x: -10, y: -4, w: 100, h: 88 },
  stamp(p, c) {
    const k = c.n('COM1');
    for (const s of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp']) c.D(c.n(s), k, 1.9, 20, s, true);
  },
  svg(p, r) {
    let s = `<rect x="-8" y="6" width="96" height="68" rx="3" fill="#202020" stroke="#000"/>`;
    s += '<g transform="skewX(-6) translate(4 0)">';
    for (const [n, [x, y, w, h]] of Object.entries(SEG)) {
      const b = brightness(r.I(n));
      s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${b > 0 ? `rgba(255,${40 + 30 * b},${30},${0.35 + 0.65 * b})` : '#3a2020'}"${b > 0 ? ' filter="url(#soft)"' : ''}/>`;
    }
    const bdp = brightness(r.I('dp'));
    s += `<circle cx="64" cy="61" r="3.5" fill="${bdp > 0 ? '#ff4a2a' : '#3a2020'}"/></g>`;
    return s;
  },
});

/* ------------------------------------------------------------------ */
/* 計測器                                                               */
/* ------------------------------------------------------------------ */
def('voltmeter', {
  label: '電圧計', cat: '計測', desc: '+ と − の間の電圧を表示します（部品と並列につなぐ）。',
  pins: [{ n: '+', x: 0, y: 0, l: 'プラス (赤)' }, { n: '-', x: 40, y: 0, l: 'マイナス (黒)' }],
  bbox: { x: -14, y: -4, w: 68, h: 62 },
  stamp(p, c) { c.R(c.n('+'), c.n('-'), 1e7); },
  svg(p, r) {
    const v = r.V('+') - r.V('-');
    return meter('#f2c230', '#a88310', (Math.abs(v) < 0.005 ? 0 : v).toFixed(2), 'V');
  },
});

def('ammeter', {
  label: '電流計', cat: '計測', desc: '回路に直列に入れて電流を測ります（+ から − へ流れる向きが正）。',
  pins: [{ n: '+', x: 0, y: 0, l: 'プラス (流入)' }, { n: '-', x: 40, y: 0, l: 'マイナス (流出)' }],
  bbox: { x: -14, y: -4, w: 68, h: 62 },
  stamp(p, c) { c.src(c.n('-'), c.n('+'), 0, 0.01, 'm'); },
  svg(p, r) {
    const i = r.S('m');
    return meter('#5fb0e0', '#2f7aa8', (Math.abs(i) < 5e-6 ? 0 : i * 1000).toFixed(1), 'mA');
  },
});
function meter(fill, stroke, val, unit) {
  return `<path d="M0 0 V12" stroke="#d32f2f" class="wire-s"/><path d="M40 0 V12" stroke="#222" class="wire-s"/>
<rect x="-12" y="10" width="64" height="46" rx="6" fill="${fill}" stroke="${stroke}"/>
<rect x="-6" y="15" width="52" height="22" rx="2" fill="#bfd3b4" stroke="#6b7c62"/>
<text x="20" y="31" class="vm-t">${val}</text>
<text x="20" y="50" class="part-t">${unit}</text><text x="-6" y="7" class="pin-t" fill="#d32f2f">+</text><text x="46" y="7" class="pin-t">−</text>`;
}

/* ------------------------------------------------------------------ */
/* モジュール・センサー                                                 */
/* ------------------------------------------------------------------ */
export const ultrasonicCm = (part) => Math.round(2 + 398 * Math.pow(clamp01(+part.props.dist || 0), 2));
export const tempC = (part) => Math.round(-20 + 100 * clamp01(+part.props.t || 0));

def('lcd', {
  label: 'LCD 16×2 (I2C)', cat: '出力', desc: 'LiquidCrystal_I2C で文字を表示。SDA→A4、SCL→A5、VCC→5V、GND→GND。',
  pins: [{ n: 'GND', x: 0, y: 0, l: 'GND' }, { n: 'VCC', x: 20, y: 0, l: 'VCC (5V)' }, { n: 'SDA', x: 40, y: 0, l: 'SDA (→ A4)' }, { n: 'SCL', x: 60, y: 0, l: 'SCL (→ A5)' }],
  bbox: { x: -24, y: -124, w: 328, h: 128 },
  defaults: { addr: 0x27 },
  props: [{ k: 'addr', label: 'I2C アドレス', type: 'select', options: [[0x27, '0x27'], [0x3f, '0x3F']] }],
  stamp(p, c) {
    const vcc = c.n('VCC');
    c.R(vcc, c.n('GND'), 250);
    c.R(c.n('SDA'), vcc, 10000);
    c.R(c.n('SCL'), vcc, 10000);
  },
  screen(p, r) {
    if (!r.powered('VCC', 'GND') || !r.rt) return null;
    if (r.mcuPinOf('SDA') !== 18 || r.mcuPinOf('SCL') !== 19) return null;
    const st = r.rt.lcds.get(+p.props.addr);
    return st && st.ready ? st : null;
  },
  warn(p, r) {
    if (!r.rt || !r.rt.lcds.size || !r.powered('VCC', 'GND')) return [];
    if (r.mcuPinOf('SDA') !== 18 || r.mcuPinOf('SCL') !== 19) return ['LCD: SDA を A4、SCL を A5 につないでください'];
    if (!r.rt.lcds.has(+p.props.addr)) return [`LCD: プログラムのアドレスと LCD のアドレス (0x${(+p.props.addr).toString(16).toUpperCase()}) が違います`];
    return [];
  },
  svg(p, r) {
    const on = r.powered('VCC', 'GND');
    const st = this.screen(p, r);
    const light = on && (!st || st.light);
    const bg = !on ? '#2f3b2a' : light ? '#9fd35a' : '#55702f';
    let s = `<path d="M0 0 V-10 M20 0 V-10 M40 0 V-10 M60 0 V-10" class="leg"/>
<rect x="-22" y="-122" width="324" height="114" rx="4" fill="#1d5e2a" stroke="#0f3a18"/>
<rect x="-14" y="-18" width="84" height="10" fill="#1b1b1b"/>
<text x="0" y="-12.5" class="mcu-pl">G</text><text x="20" y="-12.5" class="mcu-pl">V</text><text x="40" y="-12.5" class="mcu-pl">SDA</text><text x="60" y="-12.5" class="mcu-pl">SCL</text>
<rect x="-2" y="-112" width="284" height="84" rx="3" fill="#111"/>
<rect x="6" y="-104" width="268" height="68" rx="2" fill="${bg}"/>`;
    if (light) s += `<rect x="6" y="-104" width="268" height="68" rx="2" fill="#d8ff9a" opacity=".25" filter="url(#glow)"/>`;
    const lines = st && st.on ? st.lines : null;
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 16; col++) {
        const x = 12 + col * 16, y = -98 + row * 32;
        s += `<rect x="${x}" y="${y}" width="14" height="26" fill="rgba(0,0,0,${on ? 0.07 : 0.15})"/>`;
        const ch = lines && lines[row] ? lines[row][col] : ' ';
        if (ch && ch !== ' ') s += `<text x="${x + 7}" y="${y + 20}" class="lcd-t">${esc(ch)}</text>`;
      }
    }
    return s;
  },
});

def('neopixel', {
  label: 'ネオピクセル', cat: '出力', desc: 'フルカラーLEDテープ。Adafruit_NeoPixel で1個ずつ色を指定できます。DIN をデジタルピンへ。',
  pins: [{ n: 'GND', x: 0, y: 0, l: 'GND' }, { n: 'VCC', x: 20, y: 0, l: '5V' }, { n: 'DIN', x: 40, y: 0, l: 'DIN (データ入力)' }],
  bbox: { x: -14, y: -50, w: 268, h: 54 },
  defaults: { count: 8 },
  props: [{ k: 'count', label: 'LED の数', type: 'select', options: [[4, '4'], [8, '8'], [12, '12'], [16, '16']] }],
  stamp(p, c) { c.R(c.n('VCC'), c.n('GND'), 1000); },
  svg(p, r) {
    const n = +p.props.count || 8;
    const on = r.powered('VCC', 'GND');
    const data = on && r.rt ? r.rt.neo.get(r.mcuPinOf('DIN')) : null;
    let s = `<path d="M0 0 V-14 M20 0 V-14 M40 0 V-14" class="leg"/>
<rect x="-12" y="-46" width="${n * 30 + 4}" height="34" rx="4" fill="#1b1b1b" stroke="#000"/>`;
    for (let i = 0; i < n; i++) {
      const x = -2 + i * 30;
      const c = data && data[i] ? data[i] : [0, 0, 0];
      const mx = Math.max(...c), m = mx / 255;
      const col = `rgb(${c.map((v) => Math.round((v / Math.max(1, mx)) * 255)).join(',')})`;
      if (m > 0.01) s += `<circle cx="${x + 12}" cy="-29" r="${10 + 8 * m}" fill="${col}" opacity="${0.35 + 0.5 * Math.min(1, m * 2)}" filter="url(#glow)"/>`;
      s += `<rect x="${x + 3}" y="-38" width="18" height="18" rx="2" fill="#f2f2f2"/><circle cx="${x + 12}" cy="-29" r="6.5" fill="${m > 0.01 ? col : '#d9d9d9'}" stroke="#bbb"/>`;
    }
    return s;
  },
});

def('ultrasonic', {
  label: '超音波距離センサー', cat: '入力', desc: 'HC-SR04 互換。TRIG に10µsのパルスを出し pulseIn(ECHO, HIGH) の時間から距離を計算。距離はドラッグで変更。',
  pins: [{ n: 'VCC', x: 0, y: 0, l: 'VCC (5V)' }, { n: 'TRIG', x: 20, y: 0, l: 'TRIG (トリガー出力へ)' }, { n: 'ECHO', x: 40, y: 0, l: 'ECHO (pulseIn で読む)' }, { n: 'GND', x: 60, y: 0, l: 'GND' }],
  bbox: { x: -34, y: -84, w: 128, h: 88 },
  defaults: { dist: 0.3 },
  props: [{ k: 'dist', label: '物までの距離', type: 'range', min: 0, max: 1, step: 0.01, fmt: (v) => ultrasonicCm({ props: { dist: v } }) + ' cm' }],
  stamp(p, c) { c.R(c.n('VCC'), c.n('GND'), 330); c.R(c.n('ECHO'), c.n('GND'), 100000); },
  svg(p) {
    const cm = ultrasonicCm(p);
    const eye = (x) => `<circle cx="${x}" cy="-36" r="18" fill="#c9cdd3" stroke="#8a9099"/><circle cx="${x}" cy="-36" r="12" fill="#3a3f46"/><circle cx="${x}" cy="-36" r="9" fill="none" stroke="#6b7380" stroke-dasharray="2 2"/>`;
    return `<path d="M0 0 V-8 M20 0 V-8 M40 0 V-8 M60 0 V-8" class="leg"/>
<g data-act="drag:dist" class="act"><rect x="-32" y="-62" width="124" height="54" rx="3" fill="#1f6fb8" stroke="#124a7d"/>
${eye(-4)}${eye(64)}<rect x="20" y="-48" width="20" height="10" rx="2" fill="#c0c0c0"/></g>
<text x="0" y="-12" class="mcu-pl">Vcc</text><text x="20" y="-12" class="mcu-pl">Trig</text><text x="40" y="-12" class="mcu-pl">Echo</text><text x="60" y="-12" class="mcu-pl">Gnd</text>
<text x="30" y="-68" class="part-t">↕ ${cm} cm</text>`;
  },
});

def('tempsensor', {
  label: '温度センサー', cat: '入力', desc: 'TMP36 互換。出力電圧 = 0.5V + 0.01V × 温度(℃)。温度はドラッグで変更。',
  pins: [{ n: '+', x: 0, y: 0, l: '+Vs (5V)' }, { n: 'OUT', x: 20, y: 0, l: 'Vout (アナログ入力へ)' }, { n: '-', x: 40, y: 0, l: 'GND' }],
  bbox: { x: -8, y: -56, w: 56, h: 60 },
  defaults: { t: 0.45 },
  props: [{ k: 't', label: '温度', type: 'range', min: 0, max: 1, step: 0.01, fmt: (v) => tempC({ props: { t: v } }) + ' ℃' }],
  stamp(p, c) {
    const vp = c.n('+'), g = c.n('-');
    c.R(vp, g, 50000);
    // 簡易モデル: 温度に応じた電圧を OUT-GND 間に出す
    c.src(c.n('OUT'), g, 0.5 + 0.01 * tempC(p), 200, null);
    c.R(c.n('OUT'), vp, 1e7);
  },
  warn(p, r) { return r.V('+') - r.V('-') < -0.5 ? ['温度センサーの + と − が逆です'] : []; },
  svg(p) {
    const t = tempC(p);
    const col = t > 35 ? '#ff7043' : t < 5 ? '#4fc3f7' : '#ffd54f';
    return `<path d="M0 0 V-14 L6 -20 M20 0 V-20 M40 0 V-14 L34 -20" class="leg"/>
<g data-act="drag:t" class="act"><path d="M4 -20 V-36 A16 16 0 0 1 36 -36 V-20 Z" fill="#1f1f1f" stroke="#000"/>
<text x="20" y="-28" class="mcu-pl">TMP</text></g>
<text x="20" y="-58" class="part-t" fill="${col}">🌡 ${t}℃</text>`;
  },
});

/* ------------------------------------------------------------------ */
/* 半導体・スイッチング                                                 */
/* ------------------------------------------------------------------ */
def('diode', {
  label: 'ダイオード', cat: '基本', desc: '電流を一方向（アノード→カソード）にだけ流します。帯のある側がカソード。モーターやリレーの逆起電力対策にも。',
  pins: [{ n: 'A', x: 0, y: 0, l: 'アノード (+)' }, { n: 'K', x: 40, y: 0, l: 'カソード (−, 帯の側)' }],
  bbox: { x: -4, y: -12, w: 48, h: 30 },
  stamp(p, c) { c.D(c.n('A'), c.n('K'), 0.7, 0.5, 'd'); },
  svg(p, r) {
    const on = r.I('d') > 1e-4;
    return `<line x1="0" y1="0" x2="40" y2="0" class="leg"/>
<rect x="7" y="-6" width="26" height="12" rx="3" fill="#222" stroke="#000"/><rect x="26" y="-6" width="4" height="12" fill="#ccc"/>
<text x="20" y="20" class="part-t">${on ? '導通 ' + fmtmA(r.I('d')) : '1N4007'}</text>`;
  },
});

def('capacitor', {
  label: 'コンデンサ', cat: '基本', desc: '電気をためて、少しずつ放出します（電解コンデンサ）。足の長い + 側を高い電圧に。容量が大きいほど、抵抗が大きいほど ゆっくり充放電します（時定数 τ = R × C）。',
  pins: [{ n: '+', x: 0, y: 0, l: '+ (長い足)' }, { n: '-', x: 20, y: 0, l: '− (帯の側)' }],
  bbox: { x: -8, y: -40, w: 36, h: 44 },
  defaults: { uf: 1000 },
  props: [{ k: 'uf', label: '容量', type: 'select', options: [[1, '1µF'], [10, '10µF'], [100, '100µF'], [470, '470µF'], [1000, '1000µF'], [2200, '2200µF']] }],
  stamp(p, c) { c.C(c.n('+'), c.n('-'), (+p.props.uf || 1000) * 1e-6, 'c'); },
  warn(p, r) {
    const v = r.V('+') - r.V('-');
    if (v < -0.5) return ['電解コンデンサが逆向きです（足の長い + を高い電圧の側に）'];
    if (v > 16) return ['コンデンサの耐圧 (16V) を超えています'];
    return [];
  },
  svg(p, r) {
    const v = r.V('+') - r.V('-');
    const lv = clamp01(v / 9);
    return `<path d="M0 0 V-8 M20 0 V-8" class="leg"/>
<rect x="-6" y="-36" width="32" height="28" rx="5" fill="#1e4f9c" stroke="#123266"/>
<rect x="-4" y="${-10 - 24 * lv}" width="22" height="${24 * lv}" fill="#4fc3f7" opacity=".45"/>
<rect x="18" y="-36" width="8" height="28" rx="3" fill="#c7cfd9"/><text x="22" y="-18" class="pin-t" text-anchor="middle" fill="#123266">−</text>
<text x="7" y="-19" class="pin-t" text-anchor="middle" fill="#fff">${Math.abs(v) < 0.05 ? (+p.props.uf || 1000) + 'µ' : v.toFixed(1) + 'V'}</text>`;
  },
});

def('npn', {
  label: 'トランジスタ (NPN)', cat: '基本', desc: '小さなベース電流で大きなコレクタ電流を制御します（増幅率 hFE）。ベースには必ず抵抗を。足は左から E・B・C。',
  pins: [{ n: 'E', x: 0, y: 0, l: 'E エミッタ（GND側）' }, { n: 'B', x: 20, y: 0, l: 'B ベース（抵抗経由で制御信号）' }, { n: 'C', x: 40, y: 0, l: 'C コレクタ（負荷側）' }],
  bbox: { x: -6, y: -50, w: 52, h: 54 },
  defaults: { hfe: 150 },
  props: [{ k: 'hfe', label: '増幅率 hFE', type: 'select', options: [[50, '50'], [100, '100'], [150, '150'], [300, '300']] }],
  stamp(p, c) { c.Q(c.n('C'), c.n('B'), c.n('E'), +p.props.hfe || 150, 'q'); },
  warn(p, r) {
    const w = [];
    if (r.I('qc') > 0.6) w.push(`トランジスタのコレクタ電流 ${fmtmA(r.I('qc'))} は大きすぎます（上限 600mA）`);
    if (r.I('qb') > 0.03) w.push(`トランジスタのベース電流 ${fmtmA(r.I('qb'))} は大きすぎます。ベースに抵抗(1kΩ など)を入れましょう`);
    return w;
  },
  svg(p, r) {
    const ib = r.I('qb');
    const st = ib < 1e-6 ? 'OFF' : r.I('qs') > 0.5 ? 'ON' : '増幅';
    const col = st === 'OFF' ? '#8a96a6' : '#3ddc84';
    return `<path d="M0 0 V-14 M20 0 V-14 M40 0 V-14" class="leg"/>
<path d="M2 -14 H38 V-34 A18 16 0 0 0 2 -34 Z" fill="#1f1f1f" stroke="#000"/>
<text x="20" y="-32" class="chip-t" style="font-size:8px">NPN</text>
<text x="20" y="-20" class="chip-t" style="font-size:8px" fill="${col}">${st}</text>
<text x="0" y="12" class="pin-t" text-anchor="middle">E</text><text x="20" y="12" class="pin-t" text-anchor="middle">B</text><text x="40" y="12" class="pin-t" text-anchor="middle">C</text>`;
  },
});

def('mosfet', {
  label: 'MOSFET (Nch)', cat: '基本', desc: 'ゲート電圧で ON/OFF する大電流スイッチ（ロジックレベル, しきい値 約2V）。足は左から G・D・S。ゲートには 10kΩ のプルダウンを。',
  pins: [{ n: 'G', x: 0, y: 0, l: 'G ゲート（制御信号）' }, { n: 'D', x: 20, y: 0, l: 'D ドレイン（負荷側）' }, { n: 'S', x: 40, y: 0, l: 'S ソース（GND側）' }],
  bbox: { x: -8, y: -76, w: 56, h: 80 },
  stamp(p, c) {
    c.M(c.n('D'), c.n('G'), c.n('S'), 2.0, 0.05, 'm');
    c.D(c.n('S'), c.n('D'), 0.7, 0.5, 'bd'); // ボディダイオード
  },
  warn(p, r) {
    if (r.floating('G') && Math.abs(r.V('D') - r.V('S')) > 0.5) return ['MOSFET のゲートがどこにも接続されていません（プルダウン抵抗を入れましょう）'];
    return [];
  },
  svg(p, r) {
    const on = r.V('G') - r.V('S') > 2.0;
    return `<path d="M0 0 V-18 M20 0 V-18 M40 0 V-18" class="leg"/>
<rect x="-4" y="-70" width="48" height="22" rx="2" fill="#b9bec6" stroke="#7a8089"/><circle cx="20" cy="-60" r="6" fill="#4a4f57"/>
<rect x="-4" y="-50" width="48" height="32" rx="2" fill="#1f1f1f" stroke="#000"/>
<text x="20" y="-36" class="chip-t" style="font-size:8px">N-MOS</text>
<text x="20" y="-23" class="chip-t" style="font-size:8px" fill="${on ? '#3ddc84' : '#8a96a6'}">${on ? 'ON' : 'OFF'}</text>
<text x="0" y="12" class="pin-t" text-anchor="middle">G</text><text x="20" y="12" class="pin-t" text-anchor="middle">D</text><text x="40" y="12" class="pin-t" text-anchor="middle">S</text>`;
  },
});

const RELAY_ON = 3.5, RELAY_OFF = 1.5;
def('relay', {
  label: 'リレー (5V)', cat: '出力', desc: 'コイルに電流を流すと接点が切り替わる電磁スイッチ。COM–NC が普段つながり、ON で COM–NO に。コイル(約70mA)はトランジスタで駆動し、ダイオードを並列に。',
  pins: [
    { n: '1', x: 0, y: 0, l: 'コイル1' }, { n: '2', x: 20, y: 0, l: 'コイル2' },
    { n: 'NC', x: 60, y: 0, l: 'NC（普段つながる接点）' }, { n: 'COM', x: 80, y: 0, l: 'COM（共通）' }, { n: 'NO', x: 100, y: 0, l: 'NO（ONでつながる接点）' },
  ],
  bbox: { x: -8, y: -60, w: 116, h: 64 },
  stamp(p, c) {
    c.R(c.n('1'), c.n('2'), 70);
    const on = !!c.env.ui(p).on;
    c.R(c.n('COM'), c.n(on ? 'NO' : 'NC'), 0.05);
  },
  tick(p, r) {
    const v = Math.abs(r.V('1') - r.V('2'));
    const on = r.ui.on ? v > RELAY_OFF : v > RELAY_ON;
    if (on !== !!r.ui.on) { r.ui.on = on; r.invalidate(); }
  },
  svg(p, r) {
    const on = !!r.ui.on;
    return `<path d="M0 0 V-10 M20 0 V-10 M60 0 V-10 M80 0 V-10 M100 0 V-10" class="leg"/>
<rect x="-4" y="-56" width="108" height="46" rx="3" fill="#1e5fbf" stroke="#123c7a"/>
<text x="50" y="-42" class="chip-t" style="font-size:9px">RELAY 5V</text>
<path d="M4 -20 q3 -6 6 0 q3 -6 6 0" stroke="${on ? '#ffd166' : '#9fb7da'}" fill="none" stroke-width="1.5"/>
<circle cx="60" cy="-24" r="2.5" fill="#fff"/><circle cx="100" cy="-24" r="2.5" fill="#fff"/><circle cx="80" cy="-18" r="2.5" fill="#fff"/>
<line x1="80" y1="-18" x2="${on ? 98 : 62}" y2="-25" stroke="${on ? '#3ddc84' : '#fff'}" stroke-width="2"/>
<text x="60" y="-30" class="pin-t" text-anchor="middle" fill="#cfe0ff">NC</text><text x="100" y="-30" class="pin-t" text-anchor="middle" fill="#cfe0ff">NO</text>
${on ? '<circle cx="96" cy="-48" r="3" fill="#ff3b30"/>' : ''}`;
  },
});

export const PALETTE = ['mcu', 'breadboard', 'resistor', 'led', 'rgbled', 'button', 'switch', 'pot', 'ldr', 'battery', 'buzzer', 'motor', 'capacitor', 'diode', 'npn', 'mosfet', 'relay', 'servo', 'seg7', 'lcd', 'neopixel', 'ultrasonic', 'tempsensor', 'voltmeter', 'ammeter'];
