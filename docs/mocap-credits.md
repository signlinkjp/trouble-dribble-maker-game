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
