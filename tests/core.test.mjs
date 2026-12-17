// トランスパイラと回路ソルバーの単体テスト（node tests/core.test.mjs）
import assert from 'node:assert/strict';
import { transpile, TranspileError } from '../js/transpiler.js';
import { Sim } from '../js/sim.js';
import { Runtime } from '../js/runtime.js';

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('✓', name); };

// 小さなスケッチを走らせてシリアル出力を返す
async function runSketch(code, ms = 200, project = { parts: [], wires: [] }) {
  const sim = new Sim();
  sim.setProject(project);
  let out = '';
  const errs = [];
  const rt = new Runtime(sim, { serial: (s) => (out += s), error: (m, l) => errs.push(`${l}:${m}`), warn() {}, stopped() {} });
  await rt.start(code);
  for (let t = 0; t < ms; t += 16) { await rt.runFrame(16); sim.frame(16); }
  rt.stop();
  if (errs.length) throw new Error(errs.join('\n'));
  return { out, sim };
}

await test('関数定義は async になり呼び出しは await される', () => {
  const { code } = transpile('int add(int a, int b) { return a + b; }\nvoid setup() { int x = add(1, 2); delay(10); }');
  assert.match(code, /async function add\( a,  b\)/);
  assert.match(code, /await add\(1, 2\)/);
  assert.match(code, /await delay\(10\)/);
});

await test('行番号が保たれる', () => {
  const src = '#include <Servo.h>\n// c\nint a[3] = {1,2,3};\n\nvoid setup() {\n}\n';
  assert.equal(transpile(src).code.split('\n').length, src.split('\n').length);
});

await test('括弧の対応エラーは開き括弧の行を指す', () => {
  assert.throws(() => transpile('void setup() {\n  for (int i = 0; i < 3; i++ {\n  }\n}\n'), (e) => e instanceof TranspileError && e.line === 2);
});

await test('整数の割り算・キャスト・static・配列・String', async () => {
  const { out } = await runSketch(`
int counter() { static int c = 0; c++; return c; }
int arr[2][3] = {{1,2,3},{4,5,6}};
void setup() {
  Serial.begin(9600);
  int a = 7;
  Serial.println(a / 2);
  Serial.println(7 / 2.0);
  Serial.println((float)a / 2);
  Serial.println(int(3.9));
  counter(); counter();
  Serial.println(counter());
  Serial.println(sizeof(arr) / sizeof(arr[0]));
  Serial.println(arr[1][2]);
  String s = "  hello ";
  s.trim();
  Serial.println(s.length());
  Serial.println(String(42) + "!");
  Serial.println(map(512, 0, 1023, 0, 255));
  Serial.println(255, HEX);
  Serial.println(3.14159, 3);
}
void loop() {}
`);
  assert.equal(out, '3\n3.50\n3.50\n3\n3\n2\n6\n5\n42!\n127\nFF\n3.142\n');
});

await test('millis/delay が仮想時間で進む', async () => {
  const { out } = await runSketch('void setup(){ Serial.begin(9600); }\nvoid loop(){ delay(100); Serial.println(millis()); }', 350);
  assert.deepEqual(out.trim().split('\n').map(Number).slice(0, 3), [100, 200, 300]);
});

await test('LED + 220Ω: オームの法則どおりの電流', async () => {
  const project = { parts: [
    { id: 'bat', type: 'battery', x: 0, y: 0, rot: 0, props: { v: 5 } },
    { id: 'r', type: 'resistor', x: 200, y: 0, rot: 0, props: { r: 220 } },
    { id: 'd', type: 'led', x: 400, y: 0, rot: 0, props: { color: 'red' } },
  ], wires: [{ a: 'bat|+', b: 'r|1' }, { a: 'r|2', b: 'd|A' }, { a: 'd|K', b: 'bat|-' }] };
  const sim = new Sim();
  sim.setProject(project);
  const v = sim.frame(16);
  const i = v.dI.get('d:d');
  // (5 - 1.8) / (220 + 12 + 0.5) ≈ 13.8mA
  assert.ok(Math.abs(i - 3.2 / 232.5) < 1e-4, 'I=' + i);
});

await test('抵抗なしでLEDをつなぐと焼損する', async () => {
  const project = { parts: [
    { id: 'bat', type: 'battery', x: 0, y: 0, rot: 0, props: { v: 9 } },
    { id: 'd', type: 'led', x: 400, y: 0, rot: 0, props: { color: 'red' } },
  ], wires: [{ a: 'bat|+', b: 'd|A' }, { a: 'd|K', b: 'bat|-' }] };
  const sim = new Sim();
  sim.setProject(project);
  sim.frame(16);
  assert.ok(sim.burned.has('d:d'));
});

await test('LEDを逆向きにつなぐと光らない', async () => {
  const project = { parts: [
    { id: 'bat', type: 'battery', x: 0, y: 0, rot: 0, props: { v: 5 } },
    { id: 'r', type: 'resistor', x: 200, y: 0, rot: 0, props: { r: 220 } },
    { id: 'd', type: 'led', x: 400, y: 0, rot: 0, props: { color: 'red' } },
  ], wires: [{ a: 'bat|+', b: 'r|1' }, { a: 'r|2', b: 'd|K' }, { a: 'd|A', b: 'bat|-' }] };
  const sim = new Sim();
  sim.setProject(project);
  assert.equal(sim.frame(16).dI.get('d:d'), 0);
});

await test('ブレッドボードの縦列と電源レールが内部接続される', () => {
  const sim = new Sim();
  sim.setProject({ parts: [{ id: 'bb', type: 'breadboard', x: 0, y: 0, rot: 0, props: {} }], wires: [] });
  const n = (k) => sim.net.netOf.get('bb|' + k);
  assert.equal(n('a1'), n('e1'));
  assert.notEqual(n('e1'), n('f1'));
  assert.notEqual(n('a1'), n('a2'));
  assert.equal(n('T-1'), n('T-30'));
  assert.notEqual(n('T-1'), n('T+1'));
});

await test('analogRead: ボリューム 25% で約 256', async () => {
  const project = { parts: [
    { id: 'mcu', type: 'mcu', x: 0, y: 0, rot: 0, props: {} },
    { id: 'pot', type: 'pot', x: 600, y: 400, rot: 0, props: { value: 0.25, r: 10000 } },
  ], wires: [{ a: 'pot|1', b: 'mcu|GND2' }, { a: 'pot|2', b: 'mcu|5V' }, { a: 'pot|W', b: 'mcu|A0' }] };
  const { out } = await runSketch('void setup(){ Serial.begin(9600); Serial.println(analogRead(A0)); }\nvoid loop(){}', 50, project);
  assert.ok(Math.abs(+out.trim() - 256) <= 1, out);
});

await test('LCD・超音波センサー・温度センサーのサンプル', async () => {
  const { getExample } = await import('../js/examples.js');
  const { getDef } = await import('../js/components.js');
  const run = async (id, ms) => {
    const p = getExample(id);
    const sim = new Sim();
    sim.setProject(p);
    let out = '';
    const rt = new Runtime(sim, { serial: (s) => (out += s), error: (m) => { throw new Error(m); }, warn() {}, stopped() {} });
    await rt.start(p.code);
    for (let t = 0; t < ms; t += 16) { await rt.runFrame(16); sim.frame(16); }
    const lcd = p.parts.find((x) => x.type === 'lcd');
    const screen = lcd ? getDef('lcd').screen(lcd, sim.accessor(lcd)) : null;
    const lines = screen ? [...screen.lines] : null;
    rt.stop();
    return { out, lines };
  };
  const a = await run('lcd', 300);
  assert.equal(a.lines[0].trim(), 'Hello, World!');
  const b = await run('ultrasonic', 300);
  assert.match(b.out, /^距離: 27 cm/);
  const c = await run('thermo', 300);
  assert.equal(c.lines[0].trim(), 'Temp: 24.8 C');
});

await test('トランジスタ・MOSFET・リレー・ダイオード', async () => {
  const { getDef } = await import('../js/components.js');
  let wi = 0;
  const part = (id, type, x, y, props = {}) => ({ id, type, x, y, rot: 0, props: { ...getDef(type).defaults, ...props } });
  const w = (a, b) => ({ id: 'w' + ++wi, a, b, pts: [] });
  // 9V → 100Ω → C, E → GND, 5V → Rb → B
  const npnCircuit = (rb, hfe = 150) => ({
    parts: [part('b9', 'battery', 0, 0, { v: 9 }), part('b5', 'battery', 0, 100, { v: 6 }), part('rl', 'resistor', 200, 0, { r: 100 }), part('rb', 'resistor', 200, 100, { r: rb }), part('q', 'npn', 400, 200, { hfe })],
    wires: [w('b9|+', 'rl|1'), w('rl|2', 'q|C'), w('q|E', 'b9|-'), w('b5|-', 'b9|-'), w('b5|+', 'rb|1'), w('rb|2', 'q|B')],
  });
  const solve = (proj) => { const sim = new Sim(); sim.setProject(proj); sim.frame(16); sim.frame(16); return sim; };
  // 能動領域: Ib = (6-0.65)/(22k+20) ≈ 0.243mA → Ic ≈ 36mA
  let sim = solve(npnCircuit(22000));
  let r = sim.accessor(sim.project.parts.find((p) => p.id === 'q'));
  assert.ok(Math.abs(r.I('qc') - 150 * r.I('qb')) < 1e-6 && r.I('qc') > 0.03 && r.I('qc') < 0.04, String(r.I('qc')));
  assert.ok(r.V('C') - r.V('E') > 4, 'active Vce');
  // 飽和: Ib ≈ 5mA → Ic は負荷で制限 ≈ 88mA, Vce ≈ 0.1V
  sim = solve(npnCircuit(1000));
  r = sim.accessor(sim.project.parts.find((p) => p.id === 'q'));
  assert.ok(r.I('qs') > 0.5 && r.V('C') - r.V('E') < 0.2 && Math.abs(r.I('qc') - 0.0886) < 0.002, String(r.I('qc')));
  // ベース開放 → OFF
  const open = npnCircuit(1000); open.wires.pop();
  sim = solve(open);
  r = sim.accessor(sim.project.parts.find((p) => p.id === 'q'));
  assert.ok(r.I('qc') < 1e-5);

  // MOSFET: ゲート 6V → ON
  const fet = (gate) => ({
    parts: [part('b9', 'battery', 0, 0, { v: 9 }), part('b5', 'battery', 0, 100, { v: 6 }), part('rl', 'resistor', 200, 0, { r: 100 }), part('m', 'mosfet', 400, 200)],
    wires: [w('b9|+', 'rl|1'), w('rl|2', 'm|D'), w('m|S', 'b9|-'), w('b5|-', 'b9|-'), w(gate, 'm|G')],
  });
  sim = solve(fet('b5|+'));
  r = sim.accessor(sim.project.parts.find((p) => p.id === 'm'));
  assert.ok(Math.abs(r.I('m') - 9 / 100.55) < 0.002, String(r.I('m')));
  sim = solve(fet('b5|-'));
  r = sim.accessor(sim.project.parts.find((p) => p.id === 'm'));
  assert.ok(Math.abs(r.I('m')) < 1e-5);

  // リレー: コイルに 6V → COM–NO がつながる。ダイオードは逆向きに流さない
  const relay = (v) => ({
    parts: [part('b', 'battery', 0, 0, { v }), part('k', 'relay', 300, 200), part('d', 'diode', 0, 300), part('r', 'resistor', 300, 400, { r: 100 })],
    wires: [w('b|+', 'k|1'), w('b|-', 'k|2'), w('d|K', 'b|+'), w('d|A', 'b|-'), w('b|+', 'k|COM'), w('k|NO', 'r|1'), w('r|2', 'b|-')],
  });
  sim = solve(relay(6));
  const k = sim.project.parts.find((p) => p.id === 'k');
  assert.equal(sim.ui(k).on, true);
  assert.ok(sim.accessor(sim.project.parts.find((p) => p.id === 'd')).I('d') === 0);
  assert.ok(Math.abs(sim.accessor(k).V('NO') - sim.accessor(k).V('COM')) < 0.01);
  sim = solve(relay(1.5));
  assert.ok(!sim.ui(sim.project.parts.find((p) => p.id === 'k')).on);
});

await test('シリアルプロッタの行解析', async () => {
  const { parsePlotLine } = await import('../js/plotter.js');
  assert.deepEqual(parsePlotLine('pot:12, light:34.5'), [{ name: 'pot', value: 12 }, { name: 'light', value: 34.5 }]);
  assert.deepEqual(parsePlotLine('1 2'), [{ name: '値1', value: 1 }, { name: '値2', value: 2 }]);
  assert.deepEqual(parsePlotLine('距離: 27 cm'), [{ name: '距離', value: 27 }]);
  assert.deepEqual(parsePlotLine('A0 = 512  電圧 = 2.50 V'), [{ name: 'A0', value: 512 }, { name: '電圧', value: 2.5 }]);
  assert.deepEqual(parsePlotLine('リレー ON'), []);
});

await test('課題: 出発点の回路は未完成で、クリア判定されない', async () => {
  const { LESSONS } = await import('../js/lessons.js');
  for (const l of LESSONS) {
    const p = l.make();
    const sim = new Sim();
    sim.setProject(p);
    let serial = '';
    const rt = new Runtime(sim, { serial: (s) => (serial += s), error: (m) => { throw new Error(l.id + ': ' + m); }, warn() {}, stopped() {} });
    await rt.start(p.code);
    const st = {};
    let done = false;
    for (let t = 0; t < 1500; t += 16) {
      await rt.runFrame(16); sim.frame(16);
      if (l.check({ sim, runtime: rt, project: p, serial }, st).done) done = true;
    }
    rt.stop();
    assert.equal(done, false, l.id);
  }
});

await test('コンデンサの充電は時定数 τ = RC に従う', async () => {
  const { getDef } = await import('../js/components.js');
  const part = (id, type, x, y, props = {}) => ({ id, type, x, y, rot: 0, props: { ...getDef(type).defaults, ...props } });
  // 6V 電池（内部抵抗 0.5Ω）→ 1kΩ → 1000µF： τ ≈ 1.0005 s
  const proj = {
    parts: [part('b', 'battery', 0, 0, { v: 6 }), part('r', 'resistor', 200, 0, { r: 1000 }), part('c', 'capacitor', 400, 200, { uf: 1000 })],
    wires: [{ id: 'w1', a: 'b|+', b: 'r|1', pts: [] }, { id: 'w2', a: 'r|2', b: 'c|+', pts: [] }, { id: 'w3', a: 'c|-', b: 'b|-', pts: [] }],
  };
  const sim = new Sim();
  sim.setProject(proj);
  for (let t = 0; t < 1000; t += 1) sim.frame(1);
  const v = sim.capV.get('c:c');
  const expect = 6 * (1 - Math.exp(-1 / 1.0005));
  assert.ok(Math.abs(v - expect) < 0.02, `${v} vs ${expect}`);
  // 16ms ステップでもほぼ同じ（後退オイラー法は安定）
  const sim2 = new Sim();
  sim2.setProject(proj);
  for (let t = 0; t < 1008; t += 16) sim2.frame(16);
  assert.ok(Math.abs(sim2.capV.get('c:c') - 6 * (1 - Math.exp(-1.008 / 1.0005))) < 0.1);
  // プログラムからの読み取り (dt=0) では電圧は変わらない
  const before = sim.capV.get('c:c');
  sim.dirty = true;
  sim.readMcuPin(0);
  assert.equal(sim.capV.get('c:c'), before);
});

console.log(`\n${n} tests passed`);
process.exit(0);
