# 外部モーション（動画→3D）の差し替え手順

Kimodo / Move.ai / DeepMotion / Mixamo / Plask などで書き出した動きを、Dribble Maker の
1 技（技の系統）に差し替えるための入口です。アプリ本体（HTML）を書き換えずに試せます。

## 1. 書き出し

- **`.glb`**（推奨）または **`.bvh`** で書き出してください。Mixamo は「FBX Binary」ではなく
  「glTF Binary (.glb)」を選ぶとそのまま通ります。
- `.fbx` はブラウザでも Node でも素直に読めないため、書き出しツール側で `.glb` に変換してから
  渡してください。
- 30fps 程度、1〜3 秒、1 人ぶんの骨格（Hips から始まる木）であれば十分です。

## 2. 変換

```
node tools/clip-import.cjs my-dribble.glb TDM-my-dribble.json --key myDribble --fps 30
node tools/clip-import.cjs cmu/010_10_01.bvh TDM-kick.json --key myKick --start 4 --dur 1.7
```

- 出力は `TDM_MOCAP` と同じ形（`{key, frames, dur, hips, dirs}`）。`dirs` は 17 関節 × 3 の
  方向ベクトル、`hips` は腰の移動量（立ち高さで正規化）です。
- 関節は名前で対応付けます（Mixamo の `mixamorig:LeftUpLeg`、CMU の `LeftUpLeg`、
  Rigify 系の `thigh.L` など）。見つからない関節はリグの初期方向で埋めるので、
  骨格が欠けていても破綻しません。
- 変換結果は `node -e "..."` などで中身を確認できます（`frames`・`dur`・先頭フレームの `dirs`）。

## 3. アプリで差し替える

1. アプリ（または `TDM/Web/index.html`）で「3D ドリブルスタジオ」を開く。
2. 「外部モーション（clip JSON）」の**差し替える技の系統**を選ぶ
   （例：インサイド系、シザース系、加速系…）。
3. 「読み込み」から変換した JSON を選ぶ。
4. その系統の技が、内蔵モーションの代わりに読み込んだクリップで動く
   （ボール接触・足の踏み込み・ボールの道筋は従来の振付のまま。クリップは「床（腰・背骨・
   腕・遊脚）」を担当します）。
5. 「解除」で内蔵モーションに戻る。

読み込んだクリップはそのセッション内だけ有効です。製品に載せるときは、変換した JSON を
`TDM/Web/index.html` の `TDM_MOCAP` に追記し、出典とライセンスを
`docs/mocap-credits.md` と設定画面のクレジットに書いてください。

## 注意

- 外部クリップの**再配布可否**は書き出し元の規約で決まります。Mixamo は Adobe アカウントの
  規約、Move.ai / DeepMotion は各プランの商用条件を確認してください。
- ここで用意しているのは「受け皿」です。アプリには CMU Mocap の変換済みクリップ以外の
  外部素材は同梱していません。
