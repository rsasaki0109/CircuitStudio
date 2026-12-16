// 全サンプルを読み込み、コードを数秒間シミュレーションしてエラーが出ないか確認する
import { EXAMPLES } from '../js/examples.js';
import { Sim } from '../js/sim.js';
import { Runtime } from '../js/runtime.js';

let failed = 0;
for (const ex of EXAMPLES) {
  const project = ex.make();
  const sim = new Sim();
  sim.setProject(project);
  const errors = [], warns = [];
  let serial = '';
  const rt = new Runtime(sim, {
    serial: (s) => (serial += s), error: (m, l) => errors.push(`L${l}: ${m}`), warn: (m) => warns.push(m), stopped() {},
  });
  // ボタンを押した状態にしておく
  for (const p of project.parts) if (p.type === 'button') sim.ui(p).pressed = true;
  sim.dirty = true;
  await rt.start(project.code);
  const maxI = new Map();
  const frames = 60 * 4;
  for (let f = 0; f < frames; f++) {
    await rt.runFrame(1000 / 60);
    const v = sim.frame(1000 / 60);
    for (const [id, i] of v.dI) maxI.set(id, Math.max(maxI.get(id) || 0, i));
  }
  rt.stop();
  const lit = [...maxI].filter(([, i]) => i > 1e-4).map(([id, i]) => `${id}=${(i * 1000).toFixed(1)}mA`);
  const bad = errors.length || (sim.warnings || []).length || sim.burned.size;
  if (bad) failed++;
  console.log(`${bad ? '✗' : '✓'} ${ex.title}  vt=${(rt.vt / 1000).toFixed(2)}s`);
  console.log(`   lit: ${lit.join(' ') || '-'}`);
  if (errors.length) console.log('   errors:', errors);
  if (warns.length) console.log('   warns:', warns);
  if ((sim.warnings || []).length) console.log('   circuit warnings:', sim.warnings);
  if (serial) console.log('   serial:', JSON.stringify(serial.slice(0, 120)));
}
console.log(failed ? `${failed} example(s) failed` : 'all examples OK');
process.exit(failed ? 1 : 0);
