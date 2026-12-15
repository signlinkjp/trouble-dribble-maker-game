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

- `TDM/Web/index.html` — ゲーム本体（No.001-I v0.9.0、iOS の共有・振動ブリッジ込み）
- `TDM/App.swift` — WKWebView、共有シート、ハプティクス、JavaScript ダイアログ
- `TDM/Info.plist` — 表示名 `Dribble Maker`、輸出コンプライアンス（非対象暗号なし）
- `TDM/Assets.xcassets/AppIcon.appiconset/AppIcon.png` — 採用アイコン 1024×1024 RGB（アルファなし）
- `TDM.xcodeproj` — scheme `TDM`、Bundle ID・Team・Version 設定済み
- `tools/archive.sh` — macOS + Xcode での手元 Archive / IPA 生成用
- `tools/regression.cjs` — Node.js + Playwright によるブラウザ回帰テスト（下記）
- `tools/smoke_browser.py` — 同じ検証の Python 版（Python + Playwright + Chromium 環境用）
- `docs/ios-testflight.yml` — GitHub Actions の TestFlight ワークフロー。`.github/workflows/ios-testflight.yml` へコピーして使う
- `docs/verification-browser.json` — 2026-12-16 の回帰テスト結果
- `Reference/` — 素材監査、モーション生成スクリプト、旧検証記録、採用アイコン原画。Xcode のビルドには含めない

`Reference/` は配布用に整理し、改修前 HTML `base_no001_h.html`（6.4MB）と旧 `index.html`
（6.6MB）は収録していない。どちらも現在のゲーム本体と重複するため、原本が必要な場合は
No.001-I の配布 ZIP を参照する。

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

2026-12-16 の実行結果は `docs/verification-browser.json`（`"pass": true`）。同じ順序を
改修前の No.001-I ページでも実行し、数値が一致することを確認している（名前変更による
挙動差なし）。加速のみ 1.45× にした条件では接触失敗が 1 件出るが、これは改修前から同じで
既知の許容範囲（`Reference/browser_test.json` の 292 ケース中 2 件未成立と同じ性質）。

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
