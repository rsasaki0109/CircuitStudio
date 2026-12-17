// 課題（チュートリアル）モード
// 各課題は「出発点の回路とコード」と、実行中に回路の実際の動きを調べる check() を持つ。
// check(ctx, st) → { done, msg }   ctx: { sim, runtime, project, serial }   st: 課題ごとの作業用オブジェクト
import { P, W, build, MCU, BB, bb, mcu, GND_TOP, bottomPower, ledOnD9 } from './examples.js';

const partsOf = (ctx, type) => ctx.project.parts.filter((p) => p.type === type);
const ledI = (ctx, p) => ctx.sim.accessor(p).I('d');
const anyLed = (ctx) => {
  let best = null, bi = 0;
  for (const p of partsOf(ctx, 'led')) { const i = ledI(ctx, p); if (!best || i > bi) { best = p; bi = i; } }
  return best ? { part: best, i: bi, burned: ctx.sim.accessor(best).burned('d') } : null;
};
const burnedLed = (ctx) => partsOf(ctx, 'led').some((p) => ctx.sim.accessor(p).burned('d'));
const pinOverCurrent = (ctx) => (ctx.sim.warnings || []).some((w) => w.includes('上限 40mA'));
const ON = 0.002, OFF = 0.0005;

export const LESSONS = [
  {
    id: 'blink',
    title: 'Lチカ — LED を点滅させよう',
    goal: 'ボード上の LED（13番ピン, LED_BUILTIN）を 点いたり消えたり させましょう。',
    steps: [
      '<code>setup()</code> の中で <code>pinMode(LED_BUILTIN, OUTPUT);</code> と書いて、13番ピンを出力にする',
      '<code>loop()</code> の中で <code>digitalWrite(LED_BUILTIN, HIGH);</code> → <code>delay(500);</code> → <code>LOW</code> → <code>delay(500);</code>',
      '▶ 実行 を押して、ボードの「L」の LED が点滅すればクリア',
    ],
    hint: 'loop() は何度もくり返し実行されます。HIGH で点灯、LOW で消灯。delay(ミリ秒) で待たないと、速すぎて点滅に見えません。',
    answer: `void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}`,
    make: () => build('課題1 Lチカ', [MCU()], [], `
// 🎓 課題1: ボード上の LED（13番ピン）を点滅させよう
// 右上の課題カードの手順を見ながら、下のコードを完成させてください。

void setup() {
  // ここで 13番ピン(LED_BUILTIN) を出力にしよう

}

void loop() {
  // ここで 点灯 → 待つ → 消灯 → 待つ を書こう

}
`),
    check(ctx, st) {
      const mcuPart = partsOf(ctx, 'mcu')[0];
      if (!mcuPart) return { msg: 'マイコンボードがありません' };
      const on = ctx.sim.accessor(mcuPart).I('L') > ON;
      if (st.prev !== undefined && on !== st.prev) st.flips = (st.flips || 0) + 1;
      st.prev = on;
      const n = st.flips || 0;
      if (n >= 4) return { done: true };
      return { msg: n ? `点滅を確認中…（${Math.min(4, n)}/4）` : on ? '点きっぱなしです。消灯と delay も入れよう' : 'LED が光るのを待っています…' };
    },
  },
  {
    id: 'led',
    title: '配線して LED を光らせよう',
    goal: 'ブレッドボードの LED を光らせましょう。コードは完成しています。足りないのは 配線 です。',
    steps: [
      'マイコンの <b>D9</b> ピンをクリック → ブレッドボードの <b>抵抗の左端と同じ列</b>の穴をクリックして配線',
      'LED の <b>−（短い足, 右側）</b>と同じ列の穴から、上の <b>青い − レール</b>へ配線（レールは GND につながっています）',
      '▶ 実行 して LED が光ればクリア。抵抗を通さず直結すると…焼損します！',
    ],
    hint: 'ブレッドボードは 縦5つの穴（a〜e、f〜j）が中でつながっています。ピンにマウスを乗せると、つながっている穴が光ります。電流の通り道: D9 → 抵抗 → LED(+) → LED(−) → GND',
    make: () => {
      const [parts] = ledOnD9('red');
      return build('課題2 配線', [MCU(), BB(), ...parts], [GND_TOP()], `
// 🎓 課題2: 配線して LED を光らせよう（コードはこのままで OK）

void setup() {
  pinMode(9, OUTPUT);
  digitalWrite(9, HIGH);   // D9 から 5V を出す
}

void loop() {
}
`);
    },
    check(ctx, st) {
      const l = anyLed(ctx);
      if (!l) return { msg: 'LED がありません' };
      if (burnedLed(ctx)) return { msg: '🔥 LED が焼損しました。抵抗を通して配線し直し、LED を選んで「交換する」' };
      if (l.i > ON && !pinOverCurrent(ctx)) {
        st.t = (st.t || 0) + 1;
        if (st.t > 20) return { done: true };
        return { msg: '光った！確認中…' };
      }
      st.t = 0;
      return { msg: 'LED に電流が流れていません。D9 → 抵抗 → LED → GND の順につながっているか確認しよう' };
    },
  },
  {
    id: 'button',
    title: 'ボタンで LED を操作しよう',
    goal: 'ボタンを 押している間だけ LED が光る ようにしましょう。配線とコードの両方が必要です。',
    steps: [
      'ボタンの左足と同じ列 → マイコンの <b>D2</b>、右足と同じ列 → <b>− レール (GND)</b> に配線',
      'コードの TODO を完成させる: <code>digitalRead(2)</code> が <code>LOW</code> のとき（押されたとき）LED を点灯',
      '▶ 実行 して、ボタンの赤いキャップを押したり離したりしてみよう',
    ],
    hint: 'INPUT_PULLUP にすると、ピンは普段 HIGH。ボタンを押すと GND につながって LOW になります。if (digitalRead(2) == LOW) { … } else { … }',
    answer: `void loop() {
  if (digitalRead(BUTTON) == LOW) {
    digitalWrite(LED, HIGH);
  } else {
    digitalWrite(LED, LOW);
  }
}`,
    make: () => {
      const [parts, wires] = ledOnD9('green');
      return build('課題3 ボタン', [MCU(), BB(), ...parts, P('sw1', 'button', 'e3')], [...wires, GND_TOP()], `
// 🎓 課題3: ボタンを押している間だけ LED を光らせよう

const int BUTTON = 2;
const int LED = 9;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);  // 押していないと HIGH、押すと LOW
  pinMode(LED, OUTPUT);
}

void loop() {
  // TODO: ボタンが押されていたら(LOW)点灯、そうでなければ消灯

}
`);
    },
    check(ctx, st) {
      const btns = partsOf(ctx, 'button');
      const l = anyLed(ctx);
      if (!btns.length || !l) return { msg: 'ボタンか LED がありません' };
      const pressed = btns.some((b) => ctx.sim.ui(b).pressed);
      if (pressed && l.i > ON) st.a = true;
      if (!pressed && l.i < OFF && st.a) st.b = true;
      if (pressed && l.i < OFF) st.bad = '押しているのに LED が消えています';
      else if (!pressed && l.i > ON) st.bad = '押していないのに LED が点いています';
      else st.bad = null;
      if (st.a && st.b) return { done: true };
      if (st.bad) return { msg: st.bad };
      return { msg: st.a ? 'いいね！ボタンを離すと消えるか確認中…' : 'ボタンの赤いキャップを押してみよう' };
    },
  },
  {
    id: 'pwm',
    title: 'ボリュームで明るさを変えよう',
    goal: 'ボリュームを回すと LED の明るさが なめらかに 変わるようにしましょう（PWM）。',
    steps: [
      '<code>analogRead(A0)</code> でボリュームの値（0〜1023）を読む',
      '<code>map(値, 0, 1023, 0, 255)</code> で 0〜255 に変換',
      '<code>analogWrite(9, 明るさ);</code> で出力。▶ 実行してつまみをドラッグして回してみよう',
    ],
    hint: 'digitalWrite は ON か OFF だけ。analogWrite は高速に ON/OFF をくり返して（PWM）、中間の明るさを作ります。~ マークのピン（3,5,6,9,10,11）で使えます。',
    answer: `void loop() {
  int value = analogRead(A0);
  int brightness = map(value, 0, 1023, 0, 255);
  analogWrite(9, brightness);
}`,
    make: () => {
      const [parts, wires] = ledOnD9('blue');
      return build('課題4 PWM', [MCU(), BB(), ...parts, P('pot1', 'pot', 'h20', { value: 0.5 })],
        [...wires, GND_TOP(), ...bottomPower(),
          W(bb('j20'), bb('B-20'), 'black'), W(bb('j22'), bb('B+22'), 'red'),
          W(bb('j21'), mcu('A0'), 'yellow', { pts: [[980, 440], [320, 440]] })], `
// 🎓 課題4: ボリュームで LED の明るさを変えよう

void setup() {
  pinMode(9, OUTPUT);
}

void loop() {
  // TODO: A0 を読んで、0〜255 に変換して、9番ピンに analogWrite

}
`);
    },
    check(ctx, st) {
      const l = anyLed(ctx);
      if (!l) return { msg: 'LED がありません' };
      st.max = Math.max(st.max || 0, l.i);
      st.samples = st.samples || [];
      st.samples.push(l.i);
      if (st.samples.length > 600) st.samples.shift();
      const max = st.max;
      const low = st.samples.some((i) => i < max * 0.15);
      const mid = st.samples.some((i) => i > max * 0.3 && i < max * 0.7);
      const high = st.samples.some((i) => i > max * 0.85);
      if (max > 0.004 && low && mid && high) return { done: true };
      const got = [low && '暗い', mid && '中くらい', high && '明るい'].filter(Boolean).join('・');
      return { msg: max < 0.001 ? 'LED が光っていません' : `つまみを端から端まで回してみよう（確認済み: ${got || 'なし'}）` };
    },
  },
  {
    id: 'serial',
    title: 'シリアルモニタで値を見よう',
    goal: 'ボリュームの値（A0）をシリアルモニタに表示しましょう。つまみを回すと数字が変わるはずです。',
    steps: [
      '<code>setup()</code> で <code>Serial.begin(9600);</code>',
      '<code>loop()</code> で <code>Serial.println(analogRead(A0));</code> と <code>delay(100);</code>',
      '▶ 実行してつまみを回す。📈 プロッタ タブでグラフも見られます',
    ],
    hint: 'Serial.println は値を表示して改行します。delay を入れないと大量に出力されて見づらくなります。',
    answer: `void setup() {
  Serial.begin(9600);
}

void loop() {
  Serial.println(analogRead(A0));
  delay(100);
}`,
    make: () => build('課題5 シリアル', [MCU(), BB(), P('pot1', 'pot', 'h20', { value: 0.2 })],
      [...bottomPower(), W(bb('j20'), bb('B-20'), 'black'), W(bb('j22'), bb('B+22'), 'red'),
        W(bb('j21'), mcu('A0'), 'yellow', { pts: [[980, 440], [320, 440]] })], `
// 🎓 課題5: ボリュームの値をシリアルモニタに表示しよう

void setup() {
  // TODO: シリアル通信を開始

}

void loop() {
  // TODO: A0 の値を表示して、少し待つ

}
`),
    check(ctx, st) {
      const nums = [];
      for (const line of ctx.serial.split('\n').slice(-40)) {
        const m = /(-?\d+(?:\.\d+)?)\s*$/.exec(line.trim());
        if (m) nums.push(+m[1]);
      }
      if (!nums.length) return { msg: 'シリアルモニタに数字が表示されるのを待っています…' };
      const a0 = (ctx.sim.readMcuPin(14).v * 1023) / 5;
      const last = nums[nums.length - 1];
      if (Math.abs(last - a0) > 25) { st.ok = 0; return { msg: `表示 ${last} が A0 の値（約 ${Math.round(a0)}）と違います` }; }
      st.vals = st.vals || new Set();
      st.vals.add(Math.round(last / 50));
      if (st.vals.size >= 4) return { done: true };
      return { msg: `表示 OK！つまみを回して値が変わるのを確かめよう（${st.vals.size}/4）` };
    },
  },
  {
    id: 'transistor',
    title: 'トランジスタでモーターを回そう',
    goal: 'モーターは数百mA 必要で、マイコンのピン（最大 40mA）では動かせません。トランジスタを通して回しましょう。',
    steps: [
      'マイコンの <b>D9</b> → <b>1kΩ 抵抗の左端</b>の列に配線（抵抗の右端はトランジスタの B につながっています）',
      'トランジスタの <b>E（左の足）</b>の列 → 上の <b>− レール (GND)</b> に配線',
      'コードは完成済み。▶ 実行してモーターが回ればクリア。モーターをピンに直結するとどうなるかも試してみよう',
    ],
    hint: 'NPN トランジスタは、B（ベース）に小さな電流を流すと、C（コレクタ）→ E（エミッタ）に hFE 倍の大きな電流が流れます。ベースの抵抗は、マイコンのピンを守るためのものです。',
    make: () => build('課題6 トランジスタ', [MCU(), BB(),
      P('rb', 'resistor', 'b7', { r: 1000 }), P('q1', 'npn', 'e10'),
      P('m1', 'motor', [900, 620]), P('d1', 'diode', 'g14'), P('bat', 'battery', [780, 560], { v: 9 })], [
      GND_TOP(), W(mcu('GND2'), bb('B-29'), 'black', { y: 460 }),
      W(bb('d12'), bb('f14'), '#8e24aa'),
      W(bb('j14'), 'm1|1', '#8e24aa', { y: 520 }),
      W(bb('j16'), 'm1|2', 'red', { y: 510 }),
      W('bat|+', 'm1|2', 'red', { pts: [[860, 640], [940, 640]] }),
      W('bat|-', bb('B-11'), 'black'),
    ], `
// 🎓 課題6: トランジスタでモーターを回そう（コードはこのままで OK）

void setup() {
  pinMode(9, OUTPUT);
}

void loop() {
  analogWrite(9, 200);   // 速さ 0〜255
}
`),
    check(ctx, st) {
      const motor = partsOf(ctx, 'motor')[0];
      if (!motor) return { msg: 'モーターがありません' };
      const r = ctx.sim.accessor(motor);
      const v = Math.abs(r.V('1') - r.V('2'));
      if (pinOverCurrent(ctx)) return { msg: '⚠ ピンに 40mA 以上流れています。ベースには抵抗を通そう' };
      const viaQ = partsOf(ctx, 'npn').some((q) => ctx.sim.accessor(q).I('qc') > 0.1);
      if (v > 3 && viaQ) {
        st.t = (st.t || 0) + 1;
        return st.t > 20 ? { done: true } : { msg: '回った！確認中…' };
      }
      st.t = 0;
      if (v > 0.5 && !viaQ) return { msg: 'モーターに電圧はかかっていますが、トランジスタを通っていません' };
      return { msg: 'モーターが止まっています。D9 → 抵抗 → B、E → GND を確認しよう' };
    },
  },
];

export const getLesson = (id) => LESSONS.find((l) => l.id === id) || null;
