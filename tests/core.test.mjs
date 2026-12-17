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

console.log(`\n${n} tests passed`);
process.exit(0);
