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

- `TDM/Web/index.html` — ゲーム本体（No.001-L v0.9.0、iOS の共有・振動ブリッジ込み）
- `TDM/App.swift` — WKWebView、共有シート、ハプティクス、JavaScript ダイアログ
- `TDM/Info.plist` — 表示名 `Dribble Maker`、輸出コンプライアンス（非対象暗号なし）
- `TDM/Assets.xcassets/AppIcon.appiconset/AppIcon.png` — 採用アイコン 1024×1024 RGB（アルファなし）
- `TDM.xcodeproj` — scheme `TDM`、Bundle ID・Team・Version 設定済み
- `tools/archive.sh` — macOS + Xcode での手元 Archive / IPA 生成用
- `tools/regression.cjs` — Node.js + Playwright によるブラウザ回帰テスト（下記）
- `tools/motion-check.cjs` — WebGL 実描画で全50技×3種の足×3方向の動作・接触・姿勢を検査（下記）
- `tools/smoke_browser.py` — 同じ検証の Python 版（Python + Playwright + Chromium 環境用）
- `tools/mocap-preview.cjs` — 同じ技を「旧版 / 技術レイヤーのみ / 本物モーション込み」で並べて撮る比較用（下記）
- `tools/bvh2clip.py` / `tools/bvh2tdm.py` / `tools/build-mocap-clips.sh` — CMU Mocap の BVH を
  `TDM_MOCAP`（17関節の方向クリップ）へ変換するスクリプトと再生成手順
- `docs/moves-technique.md` — 50技の実技（足の運び・体重移動・上体・腕）の整理と実装箇所
- `docs/mocap-credits.md` — モーション素材の出典・ライセンス（アプリ内の設定にも表示）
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

## No.001-K モーション（2026-12-17）

3Dキャラの動きを二層にした。

1. **技術レイヤー（`MECH`）** — 振付が決めた足の状態から体の使い方を解く。
   軸足側への重心移動（骨盤が最大 20〜48% 移動）、片脚支持での沈み込みと2歩周期の上下動、
   肩と腰の逆捻り（最大 ±8°）、踏み込み側への体の横傾き、踏み出す足と反対の腕の振りと
   バランスの開き、胸の前傾を首で戻す視線の安定。腕は肘を軽く曲げて解く（最大長の 88.5%）。
   系統ごとの強さは `MECH.F`（重心移動・沈み・上下動・肩・腕・傾き）で決めている。
2. **本物モーション（`TDM_MOCAP`）** — CMU Mocap の実データ（バスケのドリブル踏み 3種、
   サッカーのキック）を「平均姿勢からの差分」として重ねる。遊脚の軌道、骨盤の揺れ、
   脊柱の上下動、腕の振りが本物の揺らぎを持ち、技固有の接地位置・ボール接触は振付のまま
   固定される。ボール接触の前後 0.3 秒と技の端では重みを 0 にし、継ぎ目で飛ばない。

50技の実技の整理は `docs/moves-technique.md`、素材の出典は `docs/mocap-credits.md`。

- 回帰テスト: 50/50 有限・接触失敗 0（`pass: true`）
- WebGL モーション検査: 58,770 ポーズすべて有限、接触失敗 0、最大球面誤差 19.6mm
- 1フレームあたりの足の最大移動量（120fps）は 18技中17技で旧版と同等かそれ以下
  （`tripleScissors` の 0.36m/フレームは旧版からの既知の高速動作）

### 比較スクリーンショット

```
NODE_PATH=<playwright-core の node_modules> \
TDM_BASE_HTML=<旧版 index.html の実体パス> \
node tools/mocap-preview.cjs <出力先> body,scissors,elastico,roulette 150
```

`<move>_base_<n>.png` / `<move>_off_<n>.png`（技術レイヤーのみ）/ `<move>_on_<n>.png`
（本物モーション込み）と、足の最小高さ・1フレーム最大移動量・接触失敗をまとめた
`preview.json` を出力する。2026-12-17 の比較画像は `downloads/dribble-mocap-preview/`。

## No.001-L モーション（2026-12-18）— 足とボールの本物化

Build 104 の 0.25x スロー再生で「足がその場で足踏みしているだけ」「ボールが選手と一緒に
滑っている」と判定されたため、振付エンジンを作り直した。旧版の弱点は、ボールの道筋が
**選手に固定された相対値**（常に足元 0.45m）で、足のキーも数十 cm の範囲に収まっていたこと。
No.001-L は次の 3 点を設計から変えている。

1. **ボール軌道ファースト（`ballCurve`）** — 技ごとに、選手の歩みに対して「どれだけ前に
   転がっているか（lead）」でボールを書き、押し出しは `hard`（瞬間的に速く出て減速）、
   転がりは `out`（減速しながら流れる）で表現する。lead は技の終わりまでに必ず 0.44m へ
   戻る（選手が追いつく）ので、ボールは「足を離れて転がり、選手が追いかける」動きになる。
   ボールは後ろへは転がらない（単調クランプ）。ドラッグ系（pull / V / L / cruyff）だけは
   足裏で引く後退を許可する。
2. **足先の接地 IK（`walk` / `Tk` / `Ek`）** — 接地はワールド座標の固定点、踏み出しは
   15〜20cm の蹴り上げを持つ弧、接触は「ボールのどの面（インサイド／アウトサイド／足裏／
   つま先）に、いつ当たるか」で解く。接触の前後 32ms はボールが足に当たったまま（`dwell`）
   なので、足がボールを貫通したり、当たった瞬間に足が通り過ぎたりしない。
   技の終わりの立ち位置は次技の開始位置と一致（`Ek`＝終点基準キー）し、技のつなぎ目で
   足もボールも飛ばない（実測 1 フレーム最大 11mm、大半は 3mm 未満）。
3. **体重と上体（`MECH`）** — 軸足側へ骨盤が乗り（最大 52%）、接触の瞬間に腰が沈み
   （系統により 4〜8cm、全体で 11〜13cm の上下）、肩が腰と逆に捻れ、踏み込み側へ上体が
   傾き、腕がバランスを取って開く。フェイント系は上体・肩・頭を逆へ大きく傾ける。

技ごとの差別化（例）

| 技 | ボール | 足 |
| --- | --- | --- |
| ダブルタッチ | 内側で真横へ約 0.34m 弾き、軸足を踏み替えて逆足インサイドで前へ | 両足が交互に踏み替え、1 歩ずつ接地 |
| シザース | 円弧の間はほぼ静止（数 cm 転がるだけ）→ 抜き足で押し出し | 跨ぎ足がボール上 30〜36cm を通る大きな円弧＋明確な踏み込み |
| エラシコ | 外へ 0.34m 出して、同じ足の内側で 0.6m 切り返す V 字 | 同じ足が 2 回、足首の向きを変えて接触 |
| ルーレット | 軸足を中心に半径 0.47m の弧を描いて 1 周し、元の位置へ戻る | 軸足ピボット＋遠足が 1 周 |
| ボディフェイント | 触るまで静止 → 抜く方向へ 0.3m | 軸足を置いて体重を乗せ替え、上体を 20° 傾ける |

- 回帰テスト: 50/50 有限・接触失敗 0（`docs/verification-browser.json`）
- WebGL モーション検査: 58,770 ポーズ有限・接触失敗 0・最大球面誤差 20.6mm・
  24技ミックス（守備あり）接触失敗 0（`docs/verification-motion.json`）
- メッシュ干渉（`CONTACT_AUDIT`）: 77 接触のうち最深でも球面から 4.6mm 内側（サッカーボール
  の圧縮分程度）で、足がボールを突き抜ける箇所はない
- 守備にボールを奪われた場面の接触は `skipped` として記録し、振付の失敗（`misses`）とは
  分けて数える

### 0.25x スローの比較素材

```
NODE_PATH=<playwright-core の node_modules> \
node tools/slowmo-capture.cjs <出力先> double,scissors,elastico,roulette,body
```

`<出力先>/<before|after>/<move>/<nnn>.png`（0.25x 相当の 48 コマ）を書き出す。
2026-12-18 の比較素材（0.25x 動画 mp4・足元アップ／真上・横の連続コマ）は
`downloads/dribble-maker-v2-preview/`。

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
