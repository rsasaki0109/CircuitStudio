# ⚡ CircuitStudio

ブラウザだけで遊べる **電子工作 & マイコン（Arduino 互換）シミュレータ** です。
ブレッドボードに部品を並べて配線し、Arduino 言語でプログラムを書いて ▶ 実行 すると、LED が光ったりサーボが動いたりします。
インストール不要・ビルド不要の静的サイトなので、GitHub Pages でそのまま公開できます。

![screenshot](docs/screenshot.png)

## できること

- **回路エディタ**: 部品をドラッグで配置、ピンをクリックして配線、`R` で回転。部品の足をブレッドボードの穴に重ねると自動で接続されます
- **本物の電気回路として計算**: 節点解析による DC 回路シミュレーション。オームの法則どおりに電流が流れ、
  - 抵抗なしで LED をつなぐと **焼損**
  - ピンから 40mA を超えると警告、電源の **ショート** も検出
  - LED を逆向きにつなぐと光らない
  - コンデンサの充電・放電（時定数 τ = RC）を時間を追ってシミュレーション
  - トランジスタ（遮断・増幅・飽和）、MOSFET、リレーで大電流や別電源の回路をスイッチング
  - 何もつながっていない入力ピンは **フローティング**（値が不安定）
- **マイコン**: Arduino 風の C/C++ スケッチをそのまま実行
  - `pinMode` `digitalWrite` `digitalRead` `analogRead` `analogWrite`(PWM) `delay` `millis` `micros` `tone` `noTone`
  - `Serial.begin/print/println/available/read/readStringUntil/parseInt`
  - `Servo` / `LiquidCrystal_I2C` / `Adafruit_NeoPixel` ライブラリ、`pulseIn`、`map` `constrain` `random` `bitRead` など
  - 関数・配列（多次元）・`static` 変数・`#define`・整数の割り算 などに対応
- **部品**: マイコンボード、ブレッドボード、抵抗、LED（6色）、RGB LED、タクトスイッチ、スライドスイッチ、ボリューム、光センサー(CdS)、電池、ブザー、DCモーター、コンデンサ、ダイオード、トランジスタ (NPN)、MOSFET (Nch)、リレー、サーボ、7セグLED、LCD 16×2 (I2C)、ネオピクセル、超音波距離センサー、温度センサー、電圧計、電流計
- **シリアルモニタ**: 出力の表示と、マイコンへの文字列送信
- **シリアルプロッタ**: `Serial.println` の数値をリアルタイムにグラフ化（`a:1, b:2` 形式で複数系列）
- **🎓 課題モード**: Lチカ → 配線 → ボタン → PWM → シリアル → トランジスタ → サーボ → 7セグ → 超音波センサー → コンデンサ の 10 ステップ。実行中の回路の動きを自動判定してクリアを表示（進み具合はブラウザに保存）
- **保存と共有**: ブラウザへの自動保存、JSON ファイルの保存/読み込み、回路とコードを丸ごと含んだ **共有 URL**
- **サンプル 21 種**: Lチカ、ボタン、ボリューム、信号機、7セグ、サーボ、メロディ、自動ライト、電池回路、RGB、シリアル通信、LCD、ネオピクセル、超音波パーキング警報、温度計、シリアルプロッタ、トランジスタでモーター、リレー、コンデンサの充放電グラフ、ゆっくり消える LED

## 使い方

| 操作 | 方法 |
| --- | --- |
| 部品を追加 | 左の部品をクリック、またはキャンバスへドラッグ |
| 移動 / 回転 / 削除 | ドラッグ / `R` / `Delete` |
| 配線 | ピンをクリック → 別のピンをクリック（途中の空白クリックで折れ点、`Esc` で取り消し）。ピンからピンへのドラッグでも可 |
| 配線を削除 | 配線をダブルクリック、または選択して `Delete` |
| 接続の確認 | ピンにマウスを乗せると、同じネットのピンが光り電圧が表示されます |
| 実行 | ▶ 実行 または `Ctrl` + `Enter` |
| 部品の操作 | ボタンは押している間 ON、スイッチはクリックで切替、ボリューム・光センサーはドラッグ |
| 表示 | ホイールでズーム、空白をドラッグでスクロール、⤢ で全体表示 |
| 元に戻す | `Ctrl` + `Z` / `Ctrl` + `Y` |
| スマホ・タブレット | 下のタブで「部品 / 回路 / コード」を切替。2本指でズーム・移動、ピンをタップ → タップで配線、部品を選ぶと 回転・複製・削除・設定 ボタン |

課題は `#lesson=blink` のように URL で直接開けます（`blink` `led` `button` `pwm` `serial` `transistor` `servo` `seg7` `ultrasonic` `capacitor`）。

URL に `#example=traffic` のように付けると、サンプルを直接開けます（`blink` `led` `button` `pot` `traffic` `seg7` `servo` `buzzer` `ldr` `battery` `rgb` `serial` `lcd` `neopixel` `ultrasonic` `thermo` `plotter` `transistor` `relay` `rc` `fade`）。

## GitHub Pages で公開する

1. このリポジトリを GitHub に push する
2. リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にする
3. `main` ブランチに push すると `.github/workflows/pages.yml` がテストを実行してから自動でデプロイします
   （`https://<ユーザー名>.github.io/<リポジトリ名>/` で公開されます）

ワークフローを使わない場合は、Source を「Deploy from a branch」→ `main` / `(root)` にするだけでも動きます。

## ローカルで動かす

ES Modules を使っているので、`file://` ではなく HTTP サーバー経由で開いてください。

```sh
python3 -m http.server 8000
# → http://localhost:8000 を開く
```

テスト（Node.js 18 以上）:

```sh
npm test
```

## しくみ

| ファイル | 役割 |
| --- | --- |
| `js/components.js` | 部品の定義（ピン配置・電気モデル・SVG 描画） |
| `js/sim.js` | ネットリスト構築（配線・ブレッドボード内部接続・重なったピン）と DC 回路ソルバー（節点解析 + 区分線形のダイオード・トランジスタ・MOSFET + コンデンサの時間変化）。PWM は1フレーム内で時間平均 |
| `js/transpiler.js` | Arduino スケッチ → 非同期 JavaScript への変換（行番号を保持）。`delay()` やループで処理を譲り、ブラウザが固まらないようにしています |
| `js/runtime.js` | Arduino API と仮想時間スケジューラ（`millis()` は仮想時間。速度変更に対応） |
| `js/plotter.js` | シリアルプロッタ（数値の抽出と Canvas 描画） |
| `js/editor.js` | シンタックスハイライト付きの軽量コードエディタ |
| `js/main.js` | 画面・操作・保存/共有 |
| `js/lessons.js` | 課題モード（出発点の回路と、回路の動きを調べるクリア判定） |
| `js/examples.js` | サンプル回路とスケッチ |

## 制限事項

- 回路は直流（DC）の定常状態として解いています。コンデンサは画面の1フレームごとに時間を進めて計算します（後退オイラー法）。コイルの逆起電力などは未対応です。トランジスタ・MOSFET は簡易的な区分線形モデルです
- スケッチは本物の AVR マイコンではなく JavaScript に変換して実行します。`int` は 16 ビットではなく 32 ビットで、ポインタ・構造体・クラス定義・関数マクロ・割り込みは未対応です
- `#include` は無視されます（`Servo` `Wire` `LiquidCrystal_I2C` `Adafruit_NeoPixel` は組み込みで利用可能）
