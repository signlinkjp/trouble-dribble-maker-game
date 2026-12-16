# Dribble Maker — iOS / TestFlight

サッカーのドリブル創作アプリ **Dribble Maker**（旧称 TROUBLE DRIBBLE MAKER）の iOS 版。
単一 HTML のゲーム本体を WKWebView で包んだオフラインアプリで、ネットワークを使わず、
外部パッケージも追加していない。

- App Store Connect アプリ ID: `6847665899`
- Bundle ID: `jp.signlink.TroubleDribbleMaker`（リポジトリ名・Bundle ID は `trouble` のまま）
- Team ID: `TGBNH8WJV6`
- Version 0.9.0 / Build 1（初期値）
- 対応: iPhone、iOS 16 以上

アプリ名だけを `Dribble Maker` に変更した。ゲーム内容・50技・21クリップ・アニメーション・
音響・操作仕様・共有フォーマット（`TDM-1`）・保存キー（`tdm-v1-*`）は変更していない。

## 中身

- `TDM/Web/index.html` — ゲーム本体（No.001-J v0.9.0、iOS の共有・振動ブリッジ込み）
- `TDM/App.swift` — WKWebView、共有シート、ハプティクス、JavaScript ダイアログ
- `TDM/Info.plist` — 表示名 `Dribble Maker`、輸出コンプライアンス（非対象暗号なし）
- `TDM/Assets.xcassets/AppIcon.appiconset/AppIcon.png` — 採用アイコン 1024×1024 RGB（アルファなし）
- `TDM.xcodeproj` — scheme `TDM`、Bundle ID・Team・Version 設定済み
- `tools/archive.sh` — macOS + Xcode での手元 Archive / IPA 生成用
- `tools/regression.cjs` — Node.js + Playwright によるブラウザ回帰テスト（下記）
- `tools/motion-check.cjs` — WebGL 実描画で全50技×3種の足×3方向の動作・接触・姿勢を検査（下記）
- `tools/smoke_browser.py` — 同じ検証の Python 版（Python + Playwright + Chromium 環境用）
- `docs/ios-testflight.yml` — GitHub Actions の TestFlight ワークフロー。`.github/workflows/ios-testflight.yml` へコピーして使う
- `docs/verification-browser.json` — 2026-12-16 の回帰テスト結果
- `Reference/` — 素材監査、モーション生成スクリプト、旧検証記録、採用アイコン原画。Xcode のビルドには含めない

`Reference/` は配布用に整理し、改修前 HTML `base_no001_h.html`（6.4MB）と旧 `index.html`
（6.6MB）は収録していない。どちらも現在のゲーム本体と重複するため、原本が必要な場合は
No.001-I の配布 ZIP を参照する。

## No.001-J モーション（2026-12-17）

3Dキャラの動きを「技名どおり」に作り直した。従来は全技が同じ数本のモーションクリップと
汎用ステップの使い回しで、技の違いが足元に出ず、接地足が滑っていた。現在は技ごとに

- **ボールの道筋**（左右・前後にどこへ転がすか、技の固有パス）
- **接地足の足跡**（ワールド座標で固定。踏み替えは歩幅キーで表現し、滑らない）
- **技の足さばき**（シザースの足回し、エラシコの外→内、ルーレットの軸足ピボット＋遠足の Orbit、
  ヒール/ソール系の足裏、V/L の引いて押す など、技ごとの関節キー）
- **接触イベント**（技ごとに「どの足の・内側/外側/足裏/つま先で・いつ触るか」）

を定義し、腰・上体・腕・頭はその動きから自動で解く（体重移動、前傾、肩の捻り、逆腕の
スイング、ボールを見る頭の向き、踏み込みの沈み）。回転系は軸足を固定したまま体が回る
ピボット計算（`pivot`）と、足とボールが体と一緒に回る `orbit` を使う。

接触は「靴の面（内側・外側・足裏・つま先）がボール球面に接する足首位置」を靴形状から
逆算して配置し、`LAB` が毎回その到達性（脚の長さ・膝角度）と球面誤差を検査する。
失敗は `接触失敗` として画面に出る（従来の診断機能はそのまま）。

体の解き方は `RIG.pose` の攻撃側のみ新実装（`poseAttack`）。守備側は従来のモーション
クリップ駆動（`poseLegacy`）を維持。音声・UI・設定・多言語・保存キー・共有形式は不変。

## ブラウザ回帰テスト

```
NODE_PATH=<playwright-core の node_modules> node tools/regression.cjs [出力先]
```

`TDM/Web/index.html?tdmtest` を iPhone 幅 390×844 の Chromium で開き、モック iOS ブリッジ
（`tdmShare` / `tdmHaptic`）を差し込んで次を確認する。

- 50技すべての姿勢が有限（50/50）、通常条件の接触失敗 0
- モーションクリップ 21 本
- ボディフェイント → シザース → 加速（守備あり）の接触が成立
- JSON 共有（形式 `TDM-1`）とテキスト共有がネイティブブリッジに渡る、振動ブリッジが呼ばれる
- `<title>` とヘッダが `Dribble Maker`、保存キーが `tdm-v1-*`、JS 例外 0

2026-12-17 の実行結果は `docs/verification-browser.json`（`"pass": true`、50/50 有限・接触失敗 0）。
2026-12-16 も同じ順序を
改修前の No.001-I ページでも実行し、数値が一致することを確認している（名前変更による
挙動差なし）。加速のみ 1.45× にした条件では接触失敗が 1 件出るが、これは改修前から同じで
既知の許容範囲（`Reference/browser_test.json` の 292 ケース中 2 件未成立と同じ性質）。

## モーション検査（全技・全足・全方向）

```
NODE_PATH=<playwright-core の node_modules> node tools/motion-check.cjs [出力先]
```

WebGL（SwiftShader）で実描画し、50技 × 足 `R`/`L`/`A` × 方向 `forward`/`right`/`back`
の150通りと、24技を混ぜた守備ありの連続ドリブルを通して、姿勢の有限性・接触の到達性・
球面誤差（mm）・ボール距離を検査し、代表技のスクリーンショットと
`motion-check.json` を出力する。2026-12-17 の実行で 58,770 ポーズすべて有限、
接触失敗 0、最大球面誤差 19.6mm、ページ例外 0。

## 署名と配布

`docs/ios-testflight.yml` を `.github/workflows/` に置くと、Actions から手動実行できる。

必要なリポジトリ Secrets（Settings → Secrets and variables → Actions）:

| Secret | 値・入手先 |
| --- | --- |
| `APP_STORE_CONNECT_KEY_ID` | `A3HP7J8LCK`（App Store Connect → ユーザーとアクセス → 統合 → チームキー） |
| `APP_STORE_CONNECT_ISSUER_ID` | `a88c4a38-fcf8-44b6-afe8-0719ff0a8b2b`（同じ画面の Issuer ID） |
| `APP_STORE_CONNECT_PRIVATE_KEY` | `AuthKey_A3HP7J8LCK.p8` の中身をそのまま |
| `IOS_TEAM_ID` | `TGBNH8WJV6` |
| `IOS_DIST_CERT_P12_BASE64` | 署名方式 manual のときのみ: `base64 -w0 distribution.p12` |
| `IOS_DIST_CERT_PASSWORD` | 署名方式 manual のときのみ: その .p12 のパスワード |
| `IOS_PROVISIONING_PROFILE_NAME` | 署名方式 manual のときのみ: App Store 用プロファイル名（ポータル表記のまま） |
| `IOS_PROVISIONING_PROFILE_BASE64` | 任意: `base64 -w0 <profile>.mobileprovision`（無い場合は Xcode が取得） |

署名方式は 3 つ。

- `automatic`（既定）— App Store Connect キーだけで証明書とプロファイルを Xcode に作らせる。
  上の 4 つだけで動く。
- `manual` — 配布証明書とプロファイルを Secrets から使う。証明書の上限に当たる場合や
  固定プロファイルを使う場合。
- `none` — 署名なしのアーカイブのみ（ビルド検証用、Secrets 不要）。

ビルド番号は既定で `github.run_number + 100`、マーケティングバージョンはプロジェクトの
0.9.0。どちらも実行時に上書きできる。ワークフローは App Store の正式審査には提出せず、
外部テスターグループも作らない。アップロード後は App Store Connect の TestFlight で
内部グループ `Dribble Maker 内部`（テスター4名）にビルドを割り当てる。

## まだ確認していないこと

- macOS + Xcode での実コンパイル・actool・署名・IPA 書き出し・TestFlight アップロード
- 実機（WKWebView）での表示、動画書き出し、共有シート、ハプティクス、保存の維持
- GPU 性能、FPS、メモリ（ブラウザ検証環境は Canvas フォールバック描画）
