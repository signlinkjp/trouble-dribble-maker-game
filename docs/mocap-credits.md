# モーション素材の出典とライセンス

No.001-K で埋め込んだ動きの出典です。アプリ内（設定 → モーション素材）にも表示しています。

## CMU Graphics Lab Motion Capture Database

- URL: <https://mocap.cs.cmu.edu/>
- ライセンス: 「free for all uses」（商用利用可・クレジット表記不要）
- 使用: subject 6 trial 12 / 13 / 14（バスケットボールのドリブル）、subject 10 trial 1（サッカーのキック）
- 同梱形態: **BVH の生データは同梱していません。** 変換した「17関節の方向ベクトル列」
  （`TDM_MOCAP`）のみを HTML に埋め込んでいます。変換スクリプトは `tools/bvh2tdm.py`、
  再生成手順は `tools/build-mocap-clips.sh`。

## 100STYLE（今回は未使用）

- Mason, Starke & Komura (2022) "Real-Time Style Modelling of Human Locomotion via
  Feature-wise Transformations and Local Motion Phases", PACMCGIT,
  doi:10.1145/3522618 / Zenodo 8127870、ライセンスは CC BY 4.0。
- No.001-K では変換を試しましたが、Zenodo 版 BVH は各ボーンの rest offset が
  ボーン自身の軸方向に書かれており（直立でない T ポーズ）、元リグなしでは
  正しくリターゲットできないため採用していません。使用する場合はクレジット表記
  （上記論文・CC BY 4.0）が必要です。

## 自前の振付

50技の足さばき・ボールの道筋・接触点はすべて本アプリ用の手続き的キーフレーム
（`CH` ブロック）で、外部素材ではありません。

## 外部モーションの受け皿（No.001-M）

Kimodo / Move.ai / DeepMotion / Mixamo 等で書き出した `.glb` / `.bvh` は
`tools/clip-import.cjs` で `TDM_MOCAP` 形式に変換し、スタジオの「外部モーション」から
系統ごとに差し替えられます（手順は `docs/motion-import.md`）。

2026-12-18 に「ログイン不要・商用可の本物のサッカードリブル」を探しましたが、
そのまま使える `.glb/.fbx/.bvh` は見つかりませんでした。CMU にはドリブルの収録がなく
（サッカーはキックのみ、使用済み）、Mixamo・Move.ai・DeepMotion・Plask は
アカウントまたは有料枠が必要です。素材を足す場合は、出典・ライセンス・再配布可否を
ここに追記し、設定画面のクレジットも更新してください。

## No.001-N 試作（2026-12-18）で追加した CMU クリップ

同じ CMU Motion Capture Database（`free for all uses`、クレジット不要・商用可）の
subject 78「Basketball movement patterns」から、身体の使い方（フェイント・切り返し・
ドライブ・スピン）がサッカーのドリブルに近いものを 4 本選び、`TDM_MOCAP` へ変換して
内蔵しました（BVH は cgspeed の変換版 `cgspeed.com` を GitHub ミラー
`konyshevgmbh/cmu-mocap` から取得。生 BVH は同梱せず、変換後の方向クリップのみ）。

| key | CMU ファイル | モーション名 | 使う技 |
| --- | --- | --- | --- |
| `feintL` | `078_78_20.bvh` | FeintLeftMoveRight | シザース（`scissors` 系） |
| `tightR` | `078_78_09.bvh` | RunningTighterLeft | エラシコ（`elastico` 系） |
| `driveLR` | `078_78_34.bvh` | LeftDrive (right then left) | ダブルタッチ（`double` 系） |
| `spinR` | `078_78_17.bvh` | OffensiveMoveSpinRight | マルセイユルーレット（`roulette` 系） |

変換コマンドは `tools/build-mocap-clips.sh` の末尾（No.001-N）に記載。
