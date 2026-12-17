// 課題（チュートリアル）モード
// 各課題は「出発点の回路とコード」と、実行中に回路の実際の動きを調べる check() を持つ。
// check(ctx, st) → { done, msg }   ctx: { sim, runtime, project, serial }   st: 課題ごとの作業用オブジェクト
import { P, W, build, MCU, BB, bb, mcu, GND_TOP, bottomPower, ledOnD9 } from './examples.js';
import { ultrasonicCm } from './components.js';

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
// 7セグの点灯パターン (a〜g) → 数字
const SEG_DIGITS = ['1111110', '0110000', '1101101', '1111001', '0110011', '1011011', '1011111', '1110000', '1111111', '1111011'];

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
  {
    id: 'servo',
    title: 'サーボをボリュームで動かそう',
    goal: 'ボリュームを回すと、サーボモーターが同じように 0〜180° 動くようにしましょう。',
    steps: [
      '<code>analogRead(A0)</code> でボリュームの値（0〜1023）を読む',
      '<code>map(値, 0, 1023, 0, 180)</code> で角度に変換',
      '<code>myServo.write(角度);</code> で動かす。▶ 実行して、つまみを端から端まで回そう',
    ],
    hint: 'サーボは「角度」を指定すると、その角度まで回って止まるモーターです。ラジコンやロボットの関節によく使われます。',
    answer: `void loop() {
  int value = analogRead(A0);
  int angle = map(value, 0, 1023, 0, 180);
  myServo.write(angle);
  delay(15);
}`,
    make: () => build('課題7 サーボ', [MCU(), BB(), P('pot1', 'pot', 'h20', { value: 0.2 }), P('sv', 'servo', [1240, 400])], [
      ...bottomPower(27, 26),
      W(bb('j20'), bb('B-20'), 'black'), W(bb('j22'), bb('B+22'), 'red'),
      W(bb('j21'), mcu('A0'), 'yellow', { pts: [[980, 440], [320, 440]] }),
      W(bb('B-30'), 'sv|GND', '#7b4a1e'),
      W(bb('B+30'), 'sv|VCC', 'red', { pts: [[1260, 380]] }),
      W(mcu('D9'), 'sv|SIG', 'orange', { pts: [[260, 20], [1340, 20], [1340, 460], [1280, 460]] }),
    ], `
#include <Servo.h>

// 🎓 課題7: ボリュームでサーボを動かそう

Servo myServo;

void setup() {
  myServo.attach(9);   // 9番ピンにサーボの信号線
}

void loop() {
  // TODO: A0 を読んで 0〜180 の角度に変換し、サーボを動かす

}
`),
    check(ctx, st) {
      const ang = ctx.runtime.servos.get(9);
      if (ang == null) return { msg: 'サーボが動いていません（myServo.write を使おう）' };
      const expect = (ctx.sim.readMcuPin(14).v / 5) * 180;
      if (Math.abs(ang - expect) > 12) return { msg: `サーボ ${Math.round(ang)}° ／ ボリュームの位置は約 ${Math.round(expect)}° です` };
      st.b = st.b || new Set();
      st.b.add(Math.min(4, Math.floor(expect / 36)));
      if (st.b.size >= 4) return { done: true };
      return { msg: `いいね！つまみを端から端まで回してみよう（${st.b.size}/4）` };
    },
  },
  {
    id: 'seg7',
    title: '7セグで 0〜9 を数えよう',
    goal: '7セグメント LED に 0, 1, 2 … 9 を順番に表示しましょう。表示用の関数はもう用意してあります。',
    steps: [
      '<code>showDigit(数字);</code> で 7セグに数字を表示できます',
      '<code>for (int n = 0; n < 10; n++) { … }</code> で 0〜9 をくり返し、それぞれ <code>delay(500);</code> で待つ',
      '▶ 実行して 0〜9 が全部表示されればクリア（速度 ×2 にすると早く確かめられます）',
    ],
    hint: '7セグは 7本の LED（a〜g）の組み合わせで数字を作ります。digits[n] に「どの棒を光らせるか」が入っています。',
    answer: `void loop() {
  for (int n = 0; n < 10; n++) {
    showDigit(n);
    delay(500);
  }
}`,
    make: () => build('課題8 7セグ', [MCU(), BB(), P('seg', 'seg7', 'c12'), P('r1', 'resistor', 'i14', { r: 100 })], [
      W(mcu('D5'), bb('a16'), '#7e57c2', { y: 20 }),
      W(mcu('D4'), bb('a15'), '#26a69a', { y: 30 }),
      W(mcu('D3'), bb('a13'), '#ef6c00', { y: 40 }),
      W(mcu('D2'), bb('a12'), '#1e88e5', { y: 50 }),
      W(mcu('A0'), bb('j15'), '#fdd835', { y: 500 }),
      W(mcu('A1'), bb('j13'), '#43a047', { y: 480 }),
      W(mcu('A2'), bb('j12'), '#ec407a', { y: 460 }),
      W(bb('j18'), bb('B-18'), 'black'),
      W(mcu('GND2'), bb('B-30'), 'black', { y: 520 }),
    ], `
// 🎓 課題8: 7セグで 0〜9 を数えよう

//              a  b  c   d   e   f  g
int segPins[] = {4, 5, A0, A1, A2, 3, 2};

int digits[10][7] = {
  {1,1,1,1,1,1,0}, // 0
  {0,1,1,0,0,0,0}, // 1
  {1,1,0,1,1,0,1}, // 2
  {1,1,1,1,0,0,1}, // 3
  {0,1,1,0,0,1,1}, // 4
  {1,0,1,1,0,1,1}, // 5
  {1,0,1,1,1,1,1}, // 6
  {1,1,1,0,0,0,0}, // 7
  {1,1,1,1,1,1,1}, // 8
  {1,1,1,1,0,1,1}  // 9
};

// 数字 n を 7セグに表示する
void showDigit(int n) {
  for (int i = 0; i < 7; i++) {
    digitalWrite(segPins[i], digits[n][i]);
  }
}

void setup() {
  for (int i = 0; i < 7; i++) {
    pinMode(segPins[i], OUTPUT);
  }
}

void loop() {
  // TODO: 0〜9 を順番に表示しよう

}
`),
    check(ctx, st) {
      const seg = partsOf(ctx, 'seg7')[0];
      if (!seg) return { msg: '7セグがありません' };
      const r = ctx.sim.accessor(seg);
      const pat = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => (r.I(k) > ON ? 1 : 0)).join('');
      const d = SEG_DIGITS.indexOf(pat);
      st.seen = st.seen || new Set();
      if (d >= 0) st.seen.add(d);
      if (st.seen.size === 10) return { done: true };
      return { msg: st.seen.size ? `表示できた数字: ${[...st.seen].sort((a, b) => a - b).join(' ')}（${st.seen.size}/10）` : '7セグに数字が表示されるのを待っています…' };
    },
  },
  {
    id: 'ultrasonic',
    title: '近づいたら LED で知らせよう',
    goal: '超音波センサーで距離を測り、物が 20cm より近いときだけ LED を点けましょう。',
    steps: [
      '距離を測る関数 <code>readDistanceCm()</code> は用意済み',
      '<code>if (cm < 20) { … } else { … }</code> で LED（9番ピン）を ON / OFF',
      '▶ 実行して、センサーの青い基板を <b>ドラッグ</b>して距離を変えてみよう（近い・遠い の両方を確かめます）',
    ],
    hint: '超音波センサーは、音を出してから はね返ってくるまでの時間で距離を測ります。音速から 1cm あたり約 58µs（往復）です。',
    answer: `void loop() {
  long cm = readDistanceCm();
  if (cm < 20) {
    digitalWrite(LED, HIGH);
  } else {
    digitalWrite(LED, LOW);
  }
  delay(100);
}`,
    make: () => {
      const [parts, wires] = ledOnD9('red');
      return build('課題9 超音波', [MCU(), BB(), ...parts, P('us', 'ultrasonic', 'f20', { dist: 0.3 })], [
        ...wires, GND_TOP(), ...bottomPower(),
        W(bb('j20'), bb('B+20'), 'red'),
        W(bb('j23'), bb('B-23'), 'black'),
        W(mcu('A1'), bb('j21'), '#fb8c00', { y: 440 }),
        W(mcu('A0'), bb('j22'), '#8e24aa', { y: 450 }),
      ], `
// 🎓 課題9: 物が 20cm より近いときだけ LED を点けよう

const int TRIG = A1;
const int ECHO = A0;
const int LED = 9;

long readDistanceCm() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  return pulseIn(ECHO, HIGH) / 58;
}

void setup() {
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(LED, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  long cm = readDistanceCm();
  Serial.println(cm);
  // TODO: 20cm より近ければ LED を点灯、そうでなければ消灯

  delay(100);
}
`);
    },
    check(ctx, st) {
      const us = partsOf(ctx, 'ultrasonic')[0];
      const l = anyLed(ctx);
      if (!us || !l) return { msg: 'センサーか LED がありません' };
      const cm = ultrasonicCm(us);
      if (cm < 17) {
        if (l.i > ON) st.near = true;
        else return { msg: `${cm}cm（近い）なのに LED が消えています` };
      } else if (cm > 23) {
        if (l.i < OFF) st.far = true;
        else return { msg: `${cm}cm（遠い）なのに LED が点いています` };
      }
      if (st.near && st.far) return { done: true };
      return { msg: st.near ? 'いいね！ 遠ざけたときに消えるかも確かめよう' : st.far ? `いま ${cm}cm。センサーをドラッグして 20cm より近づけてみよう` : `いま ${cm}cm` };
    },
  },
  {
    id: 'capacitor',
    title: 'コンデンサで LED をゆっくり消そう',
    goal: 'ボタンを離しても、LED がすぐには消えず 0.5 秒以上光り続けるようにしましょう。使うのはコンデンサです（マイコンは使いません）。',
    steps: [
      '右下に置いてあるコンデンサ（2200µF）の <b>＋（左の足）</b>を、ボタンと抵抗の間の列（<b>8列目</b>, 下側）に配線',
      'コンデンサの <b>−（右の足）</b>を、下の <b>青い − レール</b>に配線',
      '▶ 実行してボタンを押す → 離す。LED がじわっと消えればクリア',
    ],
    hint: 'ボタンを押している間にコンデンサに電気がたまり、離すとその電気が抵抗と LED を通って少しずつ流れ出します。消えるまでの時間は 抵抗 × 容量（時定数）で決まります。',
    make: () => build('課題10 コンデンサ', [BB(), P('sw1', 'button', 'f3'), P('c1', 'capacitor', [1000, 560], { uf: 2200 }),
      P('r1', 'resistor', 'h8', { r: 470 }), P('led1', 'led', 'f12', { color: 'yellow' }), P('bat', 'battery', [700, 520], { v: 9 })], [
      W(bb('j3'), bb('B+3'), 'red'),
      W(bb('j5'), bb('j8'), 'orange', { y: 360 }),
      W(bb('j13'), bb('B-13'), 'black'),
      W('bat|-', bb('B-4'), 'black', { y: 500 }),
      W('bat|+', bb('B+20'), 'red', { y: 500 }),
    ], `
// 🎓 課題10: コンデンサで LED をゆっくり消そう
// この課題はマイコンを使いません。配線したら ▶ 実行 を押して、ボタンを押したり離したりしてみよう。

void setup() {
}

void loop() {
}
`),
    check(ctx, st) {
      const l = anyLed(ctx);
      const btn = partsOf(ctx, 'button')[0];
      if (!l || !btn) return { msg: 'ボタンか LED がありません' };
      const t = ctx.runtime.vt;
      const pressed = !!ctx.sim.ui(btn).pressed;
      if (pressed) { st.rel = null; st.pressed = true; return { msg: l.i > ON ? '光った！ボタンを離してみよう' : '押しているのに光りません。配線を確認しよう' }; }
      if (st.pressed) { st.pressed = false; st.rel = t; }
      if (st.rel != null) {
        const dt = (t - st.rel) / 1000;
        if (l.i > ON) {
          if (dt >= 0.5) return { done: true };
          return { msg: `光り続けている… ${dt.toFixed(1)} 秒` };
        }
        const res = `離してから ${dt.toFixed(2)} 秒で消えました。`;
        st.rel = null;
        st.last = res + (partsOf(ctx, 'capacitor').some((c) => Math.abs(ctx.sim.accessor(c).V('+') - ctx.sim.accessor(c).V('-')) > 0.5) ? '' : ' コンデンサに電気がたまっていないようです');
      }
      return { msg: st.last || 'ボタンを押して、離してみよう' };
    },
  },
];

export const getLesson = (id) => LESSONS.find((l) => l.id === id) || null;
