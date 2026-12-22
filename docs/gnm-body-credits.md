# マネキン素体 GNM Body の出典とライセンス（No.001-T）

『Dribble Maker』の表示モード「マネキン」の素体を、Google の **GNM Body**（Apache License 2.0）に差し替えました。
アプリ内（設定 → クレジット欄）にも「マネキン素体: Google GNM Body v4.0（Apache License 2.0）」と表示しています。

## 出典

- リポジトリ: <https://github.com/google/gnm>（Apache License 2.0 — 全文は `docs/licenses/GNM-Apache-2.0.txt`）
- 技術文書: <https://google.github.io/GNM/body/index.html>
- モデル重み: `google/gnm-v4` の `v4_0/gnm_body.npz`
  - URL: <https://huggingface.co/google/gnm-v4/resolve/main/v4_0/gnm_body.npz>
  - サイズ: 78,725,750 bytes / sha256 `262c7a3ff1a3b28926b3b251324a58c465eace7a8d1950c9da28f41db3556353`
  - GNM Body プレビュー版（2026-12-21 リリース）を公式手順（`gnm.shape.gnm_numpy.GNM.from_remote` が参照する公開 CDN）から取得
- ライセンス確認: リポジトリ `LICENSE` および `gnm/shape/README_BODY.md` の表記はいずれも Apache License 2.0（商用・非商用とも可、クレジット表記とライセンス写しの同梱が条件）

## 何を変えて同梱しているか（加工内容）

元の重み（npz 78MB）をそのままは同梱せず、WebGL 用の軽量 `.glb` に焼き直したものだけを HTML に埋め込んでいます
（`downloads/dribble-maker-gnm/work/build_gnm.py` → `gnm_body_mannequin.glb` 395,724 bytes → base64 527,632 文字を `TDM/Web/index.html` の `GNM_BODY_GLB` に埋込）。

| 項目 | 元モデル | 同梱版 |
| --- | --- | --- |
| 頂点数 / 三角形数 | 37,105 頂点 / 74,000 三角形（全身＋頭部＋手＋眼球・歯・舌） | **6,519 頂点 / 13,000 三角形**（肌＋眼球のみ） |
| 関節 | 64 制御関節＋24 ツイスト補助（88 ジョイント） | ゲームの RIG と同じ **17 関節**へ畳み込み（制御関節 64→17、ツイスト補助はドライバへ加算） |
| スキニング | 元の LBS ウェイト | 畳み込み後 top-4 正規化、2 回ラプラシアン平滑 |
| 姿勢 | A ポーズ（1.708 m、接地） | ゲームのレスト骨格（骨盤 .9771 m、直立・足首 .087 m）に bind ポーズでワープ（X ミラー、足は回転なしで平行移動、肩は胸の変換を継承、手先は前腕整列、つま先は足継承） |
| 体型 | テンプレート（identity=0） | identity 4 成分のみ微調整（slim athletic: `idv[61]=−0.45, idv[62]=−0.20, idv[69]=−0.25`、その他 0） |
| 配色 | テクスチャなし（頂点色） | `COLOR_0` を clay `[.730,.705,.670]` ＋ 濃紺トランクス `[.360,.405,.480]`（GNM 座標 y .615–.998・|x|<.3）に塗り分け |
| ファイル形式 | npz（Python） | glTF 2.0 バイナリ（`.glb`）：POSITION/NORMAL/COLOR_0(u8×4)/JOINTS_0(u8×4)/WEIGHTS_0(f32×4)＋u16 インデックス |

- 元の GNM の座標系（+Y 上）はゲーム座標（キャラクター左 = −X）に合わせて X をミラーし、面の向き（winding）を反転しています。
- 高さは 1.766 m（bounding box y min 0.0086 / max 1.775）で、ゲームの 17 関節 RIG の骨長・身長感に合わせてあります。
- 眼球（GNM の eyeball コンポーネント）は残してあります。歯・舌は非表示のため削除。
- マネキン表示のときだけ GNM Body を描画します。**ウェア／骨格／スティック** の既存 3 モードは従来どおりです。

## 表示上の扱い

- マネキンはこれまでどおり単色シェーディング（`uni.kind=4`、material `.86, 0`、マップなし）で、スタジオ照明の影・リムライトはそのまま乗ります。
- リグは毎フレーム同じ 17 関節のポーズ（`RIG.pose`）でスキンします。GNM 素体の関節位置はこの RIG に一致させてあるので、既存の 50 技・全監査はそのまま成立します。

## ライセンス文

Apache License 2.0 の全文は `docs/licenses/GNM-Apache-2.0.txt`（上流 `google/gnm` の `LICENSE` をそのままコピー）。
