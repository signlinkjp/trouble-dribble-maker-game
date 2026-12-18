#!/bin/sh
# Regenerate the captured-motion clips embedded as TDM_MOCAP in TDM/Web/index.html.
#
# Raw BVH files are NOT part of this repository (CMU Mocap and 100STYLE are
# redistributable in derived form only, and the app must stay a single offline
# HTML). Download them yourself, then:
#
#   sh tools/build-mocap-clips.sh /path/to/cmu-bvh /path/to/out
#
# CMU:      https://mocap.cs.cmu.edu/  (subject 6 = basketball dribble,
#           subject 10/11 = soccer kick; free for all uses)
# The resulting JSON files are pasted into the TDM_MOCAP block of index.html
# (tools/bvh2tdm.py writes one entry each, key = clip name).
set -e
SRC=${1:?usage: build-mocap-clips.sh <cmu-bvh-dir> <out-dir>}
OUT=${2:?usage: build-mocap-clips.sh <cmu-bvh-dir> <out-dir>}
mkdir -p "$OUT"
HERE=$(dirname "$0")

# dribble stepping, in place (2 cycles, seam closed at the end)
python3 "$HERE/bvh2tdm.py" "$SRC/006_06_12.bvh" "$OUT/jog.json" --key jog \
  --dur 2.0 --loop --seam-search 0,10 --blend 8
# crossover dribble
python3 "$HERE/bvh2tdm.py" "$SRC/006_06_14.bvh" "$OUT/cross.json" --key cross \
  --dur 2.0 --loop --seam-search 0,3 --blend 8
# low fast freestyle dribble, used for turning techniques
python3 "$HERE/bvh2tdm.py" "$SRC/006_06_13.bvh" "$OUT/turn.json" --key turn \
  --dur 2.0 --loop --seam-search 15,35 --blend 8
# soccer kick: wind-up -> strike -> follow-through
python3 "$HERE/bvh2tdm.py" "$SRC/010_10_01.bvh" "$OUT/kick.json" --key kick \
  --start 4.0 --dur 1.7

# No.001-N (feat/mocap-real-prototype): CMU subject 78 basketball movement patterns,
# one one-shot clip per showcase family. --sway keeps only the short-period hip
# sway/bob (a one-shot clip's slow lateral travel is not pelvis sway).
python3 "$HERE/bvh2tdm.py" "$SRC/078_78_20.bvh" "$OUT/feintL.json" --key feintL \
  --start 0 --dur 1.92 --fps 30 --sway
python3 "$HERE/bvh2tdm.py" "$SRC/078_78_09.bvh" "$OUT/tightR.json" --key tightR \
  --start 0 --dur 1.27 --fps 30 --sway
python3 "$HERE/bvh2tdm.py" "$SRC/078_78_34.bvh" "$OUT/driveLR.json" --key driveLR \
  --start 0 --dur 2.0 --fps 30 --sway
python3 "$HERE/bvh2tdm.py" "$SRC/078_78_17.bvh" "$OUT/spinR.json" --key spinR \
  --start 0 --dur 1.5 --fps 30 --sway
echo "clips written to $OUT"
