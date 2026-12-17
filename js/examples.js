// サンプルプロジェクト
import { getDef, BB_ROWS, BB_RAILS, G } from './components.js';
import { keyPos } from './sim.js';

const BBX = 580, BBY = 80;

function hole(name) {
  const m = /^([a-j]|[TB][+-])(\d+)$/.exec(name);
  const y = m[1].length === 1 ? BB_ROWS[m[1]] : BB_RAILS[m[1]];
  return [BBX + (+m[2] - 1) * G, BBY + y];
}
function P(id, type, at, props = {}, rot = 0) {
  const [x, y] = typeof at === 'string' ? hole(at) : at;
  return { id, type, x, y, rot, props: { ...getDef(type).defaults, ...props } };
}
const bb = (h) => 'bb|' + h;
const mcu = (p) => 'mcu|' + p;
let wid = 0;
/** route: { up: y } / { down: y } で、ピン → y → 目的のx → 目的ピン の直角配線 */
function W(a, b, color, route) {
  return { id: 'w' + ++wid, a, b, color, route };
}
function build(name, parts, wires, code) {
  const project = { version: 1, name, parts, wires: [], code: code.trim() + '\n' };
  project.parts = parts;
  for (const w of wires) {
    const pa = keyPos(project, w.a), pb = keyPos(project, w.b);
    if (!pa || !pb) throw new Error('bad wire ' + w.a + ' ' + w.b);
    let pts = [];
    if (w.route && w.route.y != null) pts = [[pa[0], w.route.y], [w.route.x ?? pb[0], w.route.y]];
    if (w.route && w.route.pts) pts = w.route.pts;
    if (w.route && w.route.x != null && w.route.y != null) pts.push([w.route.x, pb[1]]);
    project.wires.push({ id: w.id, a: w.a, b: w.b, color: w.color, pts });
  }
  return project;
}

const MCU = () => P('mcu', 'mcu', [40, 80]);
const BB = () => P('bb', 'breadboard', [BBX, BBY]);
const GND_TOP = () => W(mcu('GND1'), bb('T-30'), 'black', { y: 10 });
// LED + 抵抗（D9, 10列目）
const ledOnD9 = (color = 'red') => [
  [P('r1', 'resistor', 'b10', { r: 220 }), P('led1', 'led', 'e14', { color })],
  [W(mcu('D9'), bb('a10'), 'orange', { y: 40 }), W(bb('a15'), bb('T-15'), 'black')],
];
// 下側の電源レールとA0配線
const bottomPower = (c5 = 30, cg = 29) => [
  W(mcu('5V'), bb('B+' + c5), 'red', { y: 480 }),
  W(mcu('GND2'), bb('B-' + cg), 'black', { y: 460 }),
];

export const EXAMPLES = [];
function ex(id, title, desc, make, opts = {}) { EXAMPLES.push({ id, title, desc, make, ...opts }); }

ex('blink', '1. Lチカ（ボード上のLED）', 'はじめの一歩。13番ピンにつながったLEDを点滅させます。', () =>
  build('Lチカ', [MCU()], [], `
// Lチカ: ボード上の LED（13番ピン）を点滅させます
// ▶ 実行 を押してみよう。delay の数字を変えると速さが変わります。

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);   // 13番ピンを出力に
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH); // 点灯
  delay(500);                      // 0.5秒待つ
  digitalWrite(LED_BUILTIN, LOW);  // 消灯
  delay(500);
}
`));

ex('led', '2. LEDと抵抗（ブレッドボード）', 'D9 → 抵抗 → LED → GND。抵抗を外すとどうなる？', () => {
  const [parts, wires] = ledOnD9('red');
  return build('LEDと抵抗', [MCU(), BB(), ...parts], [...wires, GND_TOP()], `
// ブレッドボードの LED を点滅させます
// 回路: D9 → 220Ω → LED(+) → LED(−) → GND
// ヒント: 抵抗を選んで値を変えると明るさが変わります。
//         抵抗を削除して LED を直結すると…焼損します！

const int LED_PIN = 9;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(9600);
  Serial.println("LED blink start");
}

void loop() {
  digitalWrite(LED_PIN, HIGH);
  Serial.println("ON");
  delay(1000);
  digitalWrite(LED_PIN, LOW);
  Serial.println("OFF");
  delay(1000);
}
`);
});

ex('button', '3. ボタンでLED', 'INPUT_PULLUP を使ったスイッチ入力。押している間だけ点灯。', () => {
  const [parts, wires] = ledOnD9('green');
  return build('ボタンでLED', [MCU(), BB(), ...parts, P('sw1', 'button', 'e3')],
    [...wires, W(mcu('D2'), bb('a3'), 'blue', { y: 50 }), W(bb('a5'), bb('T-5'), 'black'), GND_TOP()], `
// ボタンを押している間だけ LED を点灯します
// ボタンの赤いキャップをクリック（長押し）してみよう。
// INPUT_PULLUP: 押していないと HIGH、押すと GND につながり LOW になります。

const int BUTTON_PIN = 2;
const int LED_PIN = 9;
int lastState = HIGH;

void setup() {
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int state = digitalRead(BUTTON_PIN);
  if (state == LOW) {
    digitalWrite(LED_PIN, HIGH);
  } else {
    digitalWrite(LED_PIN, LOW);
  }
  if (state != lastState) {
    Serial.println(state == LOW ? "押された！" : "離された");
    lastState = state;
  }
  delay(10);
}
`);
});

ex('pot', '4. ボリュームで明るさ調整', 'analogRead で読んだ値を analogWrite(PWM) で LED の明るさに。', () => {
  const [parts, wires] = ledOnD9('blue');
  return build('ボリュームで明るさ', [MCU(), BB(), ...parts, P('pot1', 'pot', 'h20', { value: 0.3 })],
    [...wires, GND_TOP(), ...bottomPower(),
      W(bb('j20'), bb('B-20'), 'black'), W(bb('j22'), bb('B+22'), 'red'),
      W(bb('j21'), mcu('A0'), 'yellow', { pts: [[980, 440], [320, 440]] })], `
// ボリューム（可変抵抗）で LED の明るさを変えます
// つまみをドラッグして回してみよう。値はシリアルモニタに表示されます。

const int POT_PIN = A0;
const int LED_PIN = 9;   // ~ が付いた PWM ピン

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int value = analogRead(POT_PIN);          // 0〜1023
  int brightness = map(value, 0, 1023, 0, 255);
  analogWrite(LED_PIN, brightness);         // 0〜255
  Serial.print("A0 = ");
  Serial.print(value);
  Serial.print("  電圧 = ");
  Serial.print(value * 5.0 / 1023.0);
  Serial.println(" V");
  delay(200);
}
`);
});

ex('traffic', '5. 信号機', '3つのLEDを順番に点灯。配列と関数の練習。', () => {
  const parts = [MCU(), BB()];
  const wires = [GND_TOP()];
  const conf = [['red', 3, 'D10', 40], ['yellow', 11, 'D11', 30], ['green', 19, 'D12', 20]];
  conf.forEach(([color, c, pin, lane], i) => {
    parts.push(P('r' + i, 'resistor', 'b' + c, { r: 220 }), P('led' + i, 'led', 'e' + (c + 4), { color }));
    wires.push(W(mcu(pin), bb('a' + c), ['#e53935', '#fdd835', '#43a047'][i], { y: lane }), W(bb('a' + (c + 5)), bb('T-' + (c + 5)), 'black'));
  });
  return build('信号機', parts, wires, `
// 信号機: 赤 → 青(緑) → 黄 → 赤 … を繰り返します

const int RED = 10;
const int YELLOW = 11;
const int GREEN = 12;

void light(int pin, int ms) {
  digitalWrite(RED, LOW);
  digitalWrite(YELLOW, LOW);
  digitalWrite(GREEN, LOW);
  digitalWrite(pin, HIGH);
  delay(ms);
}

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(GREEN, OUTPUT);
}

void loop() {
  light(RED, 3000);
  light(GREEN, 3000);
  // 黄色は点滅させてみる
  for (int i = 0; i < 3; i++) {
    light(YELLOW, 300);
    digitalWrite(YELLOW, LOW);
    delay(300);
  }
}
`);
});

ex('seg7', '6. 7セグLEDでカウント', '0〜9 を表示。配列で点灯パターンを管理します。A0〜A2 もデジタル出力に使えます。', () =>
  build('7セグカウンタ', [MCU(), BB(), P('seg', 'seg7', 'c12'), P('r1', 'resistor', 'i14', { r: 100 })], [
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
// 7セグメントLEDで 0〜9 をカウントアップします
// セグメント:    a
//              f   b
//                g
//              e   c
//                d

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

void showDigit(int n) {
  for (int i = 0; i < 7; i++) {
    digitalWrite(segPins[i], digits[n][i]);
  }
}

void setup() {
  for (int i = 0; i < 7; i++) {
    pinMode(segPins[i], OUTPUT);
  }
  Serial.begin(9600);
}

void loop() {
  for (int n = 0; n < 10; n++) {
    showDigit(n);
    Serial.println(n);
    delay(1000);
  }
}
`));

ex('servo', '7. サーボをボリュームで操作', 'Servo ライブラリ。ボリュームの角度にサーボが追従します。', () =>
  build('サーボ', [MCU(), BB(), P('pot1', 'pot', 'h20', { value: 0.5 }), P('sv', 'servo', [1240, 400])], [
    ...bottomPower(27, 26),
    W(bb('j20'), bb('B-20'), 'black'), W(bb('j22'), bb('B+22'), 'red'),
    W(bb('j21'), mcu('A0'), 'yellow', { pts: [[980, 440], [320, 440]] }),
    W(bb('B-30'), 'sv|GND', '#7b4a1e'),
    W(bb('B+30'), 'sv|VCC', 'red', { pts: [[1260, 380]] }),
    W(mcu('D9'), 'sv|SIG', 'orange', { pts: [[260, 20], [1340, 20], [1340, 460], [1280, 460]] }),
  ], `
#include <Servo.h>

// ボリュームを回すとサーボモーターの角度が変わります

Servo myServo;

void setup() {
  myServo.attach(9);
  Serial.begin(9600);
}

void loop() {
  int value = analogRead(A0);
  int angle = map(value, 0, 1023, 0, 180);
  myServo.write(angle);
  Serial.print("angle: ");
  Serial.println(angle);
  delay(50);
}
`));

ex('buzzer', '8. ブザーでメロディ', 'tone() で音を鳴らします（🔊 をオンに）。ボタンを押すと演奏。', () =>
  build('メロディ', [MCU(), BB(), P('sw1', 'button', 'e8'), P('bz', 'buzzer', 'e16')], [
    W(mcu('D8'), bb('a16'), 'orange', { y: 20 }),
    W(mcu('D2'), bb('a8'), 'blue', { y: 40 }),
    W(bb('a10'), bb('T-10'), 'black'),
    W(bb('a18'), bb('T-18'), 'black'),
    GND_TOP(),
  ], `
// ボタンを押すとブザーで「きらきら星」を演奏します
// 画面右上の 🔊 がオンになっているか確認してね

#define NOTE_C4 262
#define NOTE_D4 294
#define NOTE_E4 330
#define NOTE_F4 349
#define NOTE_G4 392
#define NOTE_A4 440

const int BUZZER = 8;
const int BUTTON = 2;

int melody[] = {
  NOTE_C4, NOTE_C4, NOTE_G4, NOTE_G4, NOTE_A4, NOTE_A4, NOTE_G4,
  NOTE_F4, NOTE_F4, NOTE_E4, NOTE_E4, NOTE_D4, NOTE_D4, NOTE_C4
};
int beats[] = {1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 2};

void playMelody() {
  int n = sizeof(melody) / sizeof(melody[0]);
  for (int i = 0; i < n; i++) {
    int duration = 300 * beats[i];
    tone(BUZZER, melody[i], duration * 0.9);
    delay(duration);
  }
  noTone(BUZZER);
}

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  Serial.begin(9600);
  Serial.println("ボタンを押してね");
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {
    Serial.println("♪ 演奏中...");
    playMelody();
  }
}
`));

ex('ldr', '9. 光センサーで自動ライト', 'CdS と抵抗の分圧回路。暗くなると LED が点きます。', () => {
  const [parts, wires] = ledOnD9('yellow');
  return build('自動ライト', [MCU(), BB(), ...parts, P('ldr1', 'ldr', 'h20', { light: 0.7 }), P('r2', 'resistor', 'i22', { r: 10000 })],
    [...wires, GND_TOP(), ...bottomPower(),
      W(bb('j20'), bb('B+20'), 'red'),
      W(bb('j22'), mcu('A0'), 'yellow', { pts: [[1000, 440], [320, 440]] }),
      W(bb('j26'), bb('B-26'), 'black')], `
// 光センサー(CdS)で周りが暗くなったら LED を点けます
// CdS の☀マークをドラッグして明るさを変えてみよう。
// 回路: 5V → CdS → A0 → 10kΩ → GND （明るいほど A0 の電圧が上がる）

const int SENSOR = A0;
const int LED_PIN = 9;
const int THRESHOLD = 400;   // これより暗いと点灯

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int light = analogRead(SENSOR);
  Serial.print("明るさ: ");
  Serial.println(light);

  if (light < THRESHOLD) {
    // 暗いほど明るく光らせる
    int b = map(light, 0, THRESHOLD, 255, 30);
    analogWrite(LED_PIN, b);
  } else {
    analogWrite(LED_PIN, 0);
  }
  delay(200);
}
`);
});

ex('battery', '10. 電池とLED（マイコンなし）', '電池・スイッチ・抵抗・LED の基本回路。電圧計と電流計で測ってみよう。', () =>
  build('電池とLED', [
    P('bat', 'battery', [80, 320], { v: 9 }),
    P('sw', 'switch', [220, 200], { on: true }),
    P('am', 'ammeter', [320, 200]),
    P('r1', 'resistor', [420, 200], { r: 1000 }),
    P('led', 'led', [560, 200], { color: 'green' }),
    P('vm', 'voltmeter', [440, 280]),
  ], [
    W('bat|+', 'sw|1', 'red', { pts: [[160, 200]] }),
    W('sw|2', 'am|+', 'red'),
    W('am|-', 'r1|1', 'red'),
    W('r1|2', 'led|A', 'red'),
    W('led|K', 'bat|-', 'black', { pts: [[640, 200], [640, 420], [80, 420]] }),
    W('vm|+', 'r1|1', '#e53935'),
    W('vm|-', 'r1|2', '#333'),
  ], `
// この回路はマイコンを使いません（コードは不要です）。
// 電池をつなぐだけで回路は常にシミュレーションされています。
//
// やってみよう:
//  ・スイッチをクリックして ON/OFF
//  ・抵抗の値を 1kΩ → 330Ω → 100Ω と変えて、電流計の値と LED の明るさを比べる
//  ・オームの法則: 電圧計の値(V) ÷ 抵抗(Ω) = 電流(A) になっているか確かめる
//  ・抵抗を 10Ω にすると…？

void setup() {
}

void loop() {
}
`));

ex('rgb', '11. RGB LEDで虹色', '3色を PWM で混ぜてフルカラー表示。', () =>
  build('RGB LED', [MCU(), BB(),
    P('rgb', 'rgbled', 'i20'),
    P('rr', 'resistor', 'c20', { r: 220 }, 1), P('rg', 'resistor', 'c22', { r: 220 }, 1), P('rb', 'resistor', 'c23', { r: 220 }, 1),
  ], [
    W(mcu('D11'), bb('a23'), '#1e88e5', { y: 20 }),
    W(mcu('D10'), bb('a22'), '#43a047', { y: 30 }),
    W(mcu('D9'), bb('a20'), '#e53935', { y: 40 }),
    W(bb('j21'), bb('B-21'), 'black'),
    W(mcu('GND2'), bb('B-1'), 'black', { y: 440 }),
  ], `
// RGB LED で虹色にゆっくり変化させます
// R=9, G=10, B=11 番ピン（すべて PWM 対応）

const int R_PIN = 9;
const int G_PIN = 10;
const int B_PIN = 11;

void setColor(int r, int g, int b) {
  analogWrite(R_PIN, r);
  analogWrite(G_PIN, g);
  analogWrite(B_PIN, b);
}

void setup() {
  pinMode(R_PIN, OUTPUT);
  pinMode(G_PIN, OUTPUT);
  pinMode(B_PIN, OUTPUT);
}

void loop() {
  for (int h = 0; h < 360; h += 3) {
    // 色相 h を RGB に変換
    float x = (1 - abs(fmod(h / 60.0, 2) - 1)) * 255;
    if (h < 60)       setColor(255, x, 0);
    else if (h < 120) setColor(x, 255, 0);
    else if (h < 180) setColor(0, 255, x);
    else if (h < 240) setColor(0, x, 255);
    else if (h < 300) setColor(x, 0, 255);
    else              setColor(255, 0, x);
    delay(30);
  }
}
`));

ex('serial', '12. シリアル通信でLED操作', 'シリアルモニタから "on" / "off" を送って LED を操作します。', () => {
  const [parts, wires] = ledOnD9('red');
  return build('シリアル通信', [MCU(), BB(), ...parts], [...wires, GND_TOP()], `
// シリアルモニタの入力欄に on / off と入力して送信してみよう

const int LED_PIN = 9;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(9600);
  Serial.println("コマンド: on / off / blink");
}

void loop() {
  if (Serial.available() > 0) {
    String cmd = Serial.readStringUntil('\\n');
    cmd.trim();   // 前後の空白を取り除く
    if (cmd == "on") {
      digitalWrite(LED_PIN, HIGH);
      Serial.println("LED ON");
    } else if (cmd == "off") {
      digitalWrite(LED_PIN, LOW);
      Serial.println("LED OFF");
    } else if (cmd == "blink") {
      for (int i = 0; i < 5; i++) {
        digitalWrite(LED_PIN, HIGH);
        delay(200);
        digitalWrite(LED_PIN, LOW);
        delay(200);
      }
      Serial.println("done");
    } else {
      Serial.print("不明なコマンド: ");
      Serial.println(cmd);
    }
  }
}
`);
});

// LCD をマイコンの右下に直結
const LCD_AT = [560, 360];
const lcdWires = () => [
  W(mcu('GND2'), 'lcd|GND', 'black', { y: 420 }),
  W(mcu('5V'), 'lcd|VCC', 'red', { y: 440 }),
  W(mcu('A4'), 'lcd|SDA', '#1e88e5', { y: 390 }),
  W(mcu('A5'), 'lcd|SCL', '#fdd835', { y: 380 }),
];

ex('lcd', '13. LCD に文字を表示', 'I2C 接続の 16×2 液晶。SDA→A4、SCL→A5 の4本だけで文字が出せます。', () =>
  build('LCD', [MCU(), P('lcd', 'lcd', LCD_AT)], lcdWires(), `
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

// アドレス 0x27、16文字×2行の LCD
LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup() {
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);   // 0文字目、0行目
  lcd.print("Hello, World!");
}

void loop() {
  lcd.setCursor(0, 1);   // 2行目
  lcd.print("Time: ");
  lcd.print(millis() / 1000);
  lcd.print(" s   ");
  delay(200);
}
`));

ex('neopixel', '14. ネオピクセルで虹色', 'Adafruit_NeoPixel ライブラリで 8 個のフルカラー LED を1本の信号線で制御します。', () =>
  build('ネオピクセル', [MCU(), P('np', 'neopixel', [240, 360], { count: 8 }, 2)], [
    W(mcu('GND2'), 'np|GND', 'black'),
    W(mcu('5V'), 'np|VCC', 'red'),
    W(mcu('D6'), 'np|DIN', '#43a047', { pts: [[340, 40], [-60, 40], [-60, 340], [200, 340]] }),
  ], `
#include <Adafruit_NeoPixel.h>

#define PIN 6        // データ線をつなぐピン
#define NUMPIXELS 8  // LED の数

Adafruit_NeoPixel strip(NUMPIXELS, PIN, NEO_GRB + NEO_KHZ800);

void setup() {
  strip.begin();
  strip.setBrightness(80);
}

void loop() {
  // 流れる虹
  for (long hue = 0; hue < 65536; hue += 1024) {
    for (int i = 0; i < NUMPIXELS; i++) {
      long h = hue + i * 65536L / NUMPIXELS;
      strip.setPixelColor(i, strip.ColorHSV(h));
    }
    strip.show();
    delay(20);
  }
}
`));

ex('ultrasonic', '15. 超音波センサーでパーキング警報', '距離が近いほどブザーの間隔が短くなります。センサーをドラッグして距離を変えよう。', () =>
  build('パーキングセンサー', [MCU(), BB(), P('us', 'ultrasonic', 'f20', { dist: 0.25 }), P('bz', 'buzzer', 'e10')], [
    ...bottomPower(),
    W(bb('j20'), bb('B+20'), 'red'),
    W(bb('j23'), bb('B-23'), 'black'),
    W(mcu('A1'), bb('j21'), '#fb8c00', { y: 440 }),
    W(mcu('A0'), bb('j22'), '#8e24aa', { y: 450 }),
    W(mcu('D8'), bb('a10'), 'orange', { y: 40 }),
    W(bb('a12'), bb('T-12'), 'black'),
    GND_TOP(),
  ], `
// 超音波センサー (HC-SR04) で距離を測り、近いほど速くブザーを鳴らします
// センサーの青い基板をドラッグすると距離が変わります（🔊 をオンに）

const int TRIG = A1;
const int ECHO = A0;
const int BUZZER = 8;

long readDistanceCm() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);    // 10µs のパルスを送る
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long duration = pulseIn(ECHO, HIGH);  // 反射が返るまでの時間 (µs)
  return duration / 58;                  // 音速から cm に換算
}

void setup() {
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  Serial.begin(9600);
}

void loop() {
  long cm = readDistanceCm();
  Serial.print("距離: ");
  Serial.print(cm);
  Serial.println(" cm");

  if (cm < 10) {
    tone(BUZZER, 1500);          // 近すぎ！鳴りっぱなし
    delay(100);
  } else if (cm < 60) {
    tone(BUZZER, 1500, 60);
    delay(cm * 8);               // 近いほど間隔が短い
  } else {
    noTone(BUZZER);
    delay(200);
  }
}
`));

ex('thermo', '16. 温度計（センサー + LCD）', '温度センサーのアナログ値を ℃ に換算して LCD に表示します。', () =>
  build('温度計', [MCU(), P('lcd', 'lcd', LCD_AT), P('tmp', 'tempsensor', [920, 520])], [
    ...lcdWires(),
    W(mcu('5V'), 'tmp|+', 'red', { y: 560 }),
    W(mcu('A0'), 'tmp|OUT', '#43a047', { y: 570 }),
    W(mcu('GND3'), 'tmp|-', 'black', { y: 580 }),
  ], `
#include <LiquidCrystal_I2C.h>

// 温度センサー (TMP36) の値を LCD に表示します
// センサーをドラッグすると温度が変わります

LiquidCrystal_I2C lcd(0x27, 16, 2);
const int SENSOR = A0;

void setup() {
  lcd.init();
  lcd.backlight();
  Serial.begin(9600);
}

void loop() {
  int raw = analogRead(SENSOR);
  float voltage = raw * 5.0 / 1023.0;
  float celsius = (voltage - 0.5) * 100.0;   // TMP36: 0.5V で 0℃、10mV/℃

  lcd.setCursor(0, 0);
  lcd.print("Temp: ");
  lcd.print(celsius, 1);
  lcd.print(" C   ");
  lcd.setCursor(0, 1);
  if (celsius >= 30) lcd.print("HOT!            ");
  else if (celsius <= 10) lcd.print("COLD!           ");
  else lcd.print("Comfortable     ");

  Serial.println(celsius);
  delay(500);
}
`));

ex('plotter', '17. シリアルプロッタでグラフ', 'ボリュームと光センサーの値をグラフ表示。📈 プロッタ タブを開いてつまみを回そう。', () =>
  build('シリアルプロッタ', [MCU(), BB(), P('pot1', 'pot', 'h5', { value: 0.3 }), P('ldr1', 'ldr', 'h12', { light: 0.6 }), P('r1', 'resistor', 'i14', { r: 10000 })], [
    ...bottomPower(),
    W(bb('j5'), bb('B-5'), 'black'), W(bb('j7'), bb('B+7'), 'red'),
    W(bb('j6'), mcu('A0'), 'yellow', { pts: [[680, 440], [320, 440]] }),
    W(bb('j12'), bb('B+12'), 'red'),
    W(bb('j14'), mcu('A1'), '#43a047', { pts: [[840, 430], [340, 430]] }),
    W(bb('j18'), bb('B-18'), 'black'),
  ], `
// シリアルプロッタ: Serial で出力した数値をグラフで見てみよう
// 右下の「📈 プロッタ」タブを開いて、ボリュームや光センサーを動かしてください。
// 書式: "名前:値" をカンマで区切って1行に出力すると、複数の線になります。

void setup() {
  Serial.begin(9600);
}

void loop() {
  int pot = analogRead(A0);     // ボリューム
  int light = analogRead(A1);   // 光センサー
  float wave = 512 + 300 * sin(millis() / 400.0);  // 計算で作った波

  Serial.print("pot:");
  Serial.print(pot);
  Serial.print(", light:");
  Serial.print(light);
  Serial.print(", wave:");
  Serial.println(wave);
  delay(50);
}
`), { plotter: true });

ex('transistor', '18. トランジスタでモーター', 'マイコンのピンでは流せない大電流を NPN トランジスタで制御。ボリュームで速さが変わります。', () =>
  build('トランジスタでモーター', [MCU(), BB(),
    P('rb', 'resistor', 'b7', { r: 1000 }), P('q1', 'npn', 'e10'),
    P('m1', 'motor', [900, 620]), P('d1', 'diode', 'g14'),
    P('pot1', 'pot', 'h22', { value: 0.6 }), P('bat', 'battery', [780, 560], { v: 9 })], [
    GND_TOP(), ...bottomPower(),
    W(mcu('D9'), bb('a7'), 'orange', { y: 40 }),
    W(bb('a10'), bb('T-10'), 'black'),
    W(bb('d12'), bb('f14'), '#8e24aa'),
    W(bb('j14'), 'm1|1', '#8e24aa', { y: 520 }),
    W(bb('j16'), 'm1|2', 'red', { y: 510 }),
    W('bat|+', 'm1|2', 'red', { pts: [[860, 640], [940, 640]] }),
    W('bat|-', bb('B-11'), 'black'),
    W(bb('j22'), bb('B-22'), 'black'), W(bb('j24'), bb('B+24'), 'red'),
    W(bb('j23'), mcu('A0'), 'yellow', { pts: [[1040, 440], [320, 440]] }),
  ], `
// トランジスタ (NPN) でモーターを回します
// マイコンのピンは 40mA まで。モーターは数百mA 必要なので、
// ピン → 1kΩ → ベース で小さな電流を流し、コレクタ側の大電流を ON/OFF します。
//
// 回路: 9V(+) → モーター → コレクタ(C)、エミッタ(E) → GND
//       モーターと並列のダイオードは、OFF の瞬間の逆起電力からトランジスタを守ります。
// ヒント: ベースの抵抗を外して直結すると…？  hFE を変えるとどうなる？

const int MOTOR = 9;   // PWM ピン
const int POT = A0;

void setup() {
  pinMode(MOTOR, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int speed = map(analogRead(POT), 0, 1023, 0, 255);
  analogWrite(MOTOR, speed);   // PWM で速さを調整
  Serial.print("speed:");
  Serial.println(speed);
  delay(100);
}
`));

ex('relay', '19. リレーで別電源を切り替え', 'トランジスタでリレーを駆動し、9V 側の LED を切り替えます。カチッ、カチッ。', () =>
  build('リレー', [MCU(), BB(),
    P('rb', 'resistor', 'b2', { r: 1000 }), P('q1', 'npn', 'e5'),
    P('k1', 'relay', 'f9'), P('d1', 'diode', 'h9'),
    P('r1', 'resistor', 'h18', { r: 470 }), P('led1', 'led', 'g22', { color: 'red' }),
    P('r2', 'resistor', 'h24', { r: 470 }), P('led2', 'led', 'g28', { color: 'green' }),
    P('bat', 'battery', [760, 560], { v: 9 })], [
    GND_TOP(), ...bottomPower(),
    W(mcu('D7'), bb('a2'), 'orange', { y: 40 }),
    W(bb('a5'), bb('T-5'), 'black'),
    W(bb('d7'), bb('g9'), '#8e24aa'),
    W(bb('j10'), bb('j11'), 'red'), W(bb('j11'), bb('B+11'), 'red'),
    W(bb('i12'), bb('i18'), '#fb8c00'),
    W(bb('j14'), bb('j24'), '#43a047', { y: 360 }),
    W('bat|+', bb('j13'), 'red', { y: 520 }),
    W(bb('j29'), bb('j23'), 'black', { y: 370 }),
    W(bb('j23'), 'bat|-', 'black', { y: 540 }),
  ], `
// リレーで「別の電源(9V)」の回路を切り替えます
// マイコン → 1kΩ → トランジスタ → リレーのコイル（約70mA）
// リレーの接点: COM–NC（普段）→ 赤 LED、COM–NO（ON のとき）→ 緑 LED
// コイルと並列のダイオードは、OFF の瞬間に出る高電圧を逃がします。

const int RELAY = 7;

void setup() {
  pinMode(RELAY, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  digitalWrite(RELAY, HIGH);
  Serial.println("リレー ON  → 緑");
  delay(1000);
  digitalWrite(RELAY, LOW);
  Serial.println("リレー OFF → 赤");
  delay(1000);
}
`));

ex('rc', '20. コンデンサの充電・放電グラフ', 'D8 → 1kΩ → コンデンサ。A0 で電圧を測り、充電と放電のカーブを 📈 プロッタで観察します。', () =>
  build('コンデンサの充放電', [MCU(), BB(), P('r1', 'resistor', 'b10', { r: 1000 }), P('c1', 'capacitor', 'd14', { uf: 1000 })], [
    GND_TOP(),
    W(mcu('D8'), bb('a10'), 'orange', { y: 40 }),
    W(bb('a15'), bb('T-15'), 'black'),
    W(bb('e14'), bb('f14'), 'yellow'),
    W(mcu('A0'), bb('j14'), 'yellow', { y: 440 }),
  ], `
// コンデンサの充電と放電をグラフで見よう（📈 プロッタ タブ）
// 回路: D8 → 1kΩ → コンデンサ(+) 、コンデンサ(−) → GND。A0 でコンデンサの電圧を測ります。
// 時定数 τ = R × C = 1000Ω × 0.001F = 1秒。1τ で約63%、5τ でほぼ満タンになります。
// ヒント: 抵抗やコンデンサの値を変えると、カーブの速さが変わります。

const int CHARGE = 8;
unsigned long t0;
bool charging = true;

void setup() {
  pinMode(CHARGE, OUTPUT);
  digitalWrite(CHARGE, HIGH);   // 充電スタート
  Serial.begin(9600);
  t0 = millis();
}

void loop() {
  if (millis() - t0 >= 5000) {  // 5秒ごとに 充電 ⇔ 放電
    charging = !charging;
    digitalWrite(CHARGE, charging ? HIGH : LOW);
    t0 = millis();
  }
  float v = analogRead(A0) * 5.0 / 1023.0;
  Serial.print("電圧:");
  Serial.println(v);
  delay(50);
}
`), { plotter: true });

ex('fade', '21. コンデンサでゆっくり消える LED（マイコンなし）', 'ボタンを押して離すと、コンデンサにためた電気で LED がじわっと消えていきます。', () =>
  build('ゆっくり消えるLED', [BB(), P('sw1', 'button', 'f3'), P('c1', 'capacitor', 'f8', { uf: 2200 }),
    P('r1', 'resistor', 'h8', { r: 470 }), P('led1', 'led', 'f12', { color: 'yellow' }), P('bat', 'battery', [700, 520], { v: 9 })], [
    W(bb('j3'), bb('B+3'), 'red'),
    W(bb('j5'), bb('j8'), 'orange', { y: 360 }),
    W(bb('j9'), bb('B-9'), 'black'),
    W(bb('j13'), bb('B-13'), 'black'),
    W('bat|-', bb('B-4'), 'black', { y: 500 }),
    W('bat|+', bb('B+20'), 'red', { y: 500 }),
  ], `
// この回路はマイコンを使いません。ボタンを押して、離してみよう。
// 押している間: 電池 → コンデンサに充電 & LED 点灯
// 離した後:     コンデンサにたまった電気で LED が光り続け、だんだん暗くなる
// ヒント: コンデンサの容量や抵抗の値を変えると、消えるまでの時間が変わります。

void setup() {
}

void loop() {
}
`));

export { P, W, build, MCU, BB, bb, mcu, GND_TOP, bottomPower, ledOnD9 };

export function getExample(id) {
  const e = EXAMPLES.find((x) => x.id === id);
  return e ? e.make() : null;
}
