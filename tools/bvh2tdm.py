#!/usr/bin/env python3
"""BVH -> Dribble Maker 17-joint mocap clip (TDM_MOCAP entry).

Verified path: CMU Motion Capture Database BVH (Y-up, standard BVH channels).
The 100STYLE / SOMA mapping below is kept for reference but the Zenodo release
stores each bone's rest offset along the bone's own axis (a lying T-pose), which
this converter cannot rebuild without the source rig, so those files are not
used in the shipped clips.

The Dribble Maker rig (TDM/Web/index.html, PLAYER_ASSETS.rest / parent) has 17
joints and no clavicles, toes or fingers:

    Hips Spine Chest Neck Head
    UpperArm_L LowerArm_L Hand_L   UpperArm_R LowerArm_R Hand_R
    UpperLeg_L LowerLeg_L Foot_L   UpperLeg_R LowerLeg_R Foot_R

For every output frame this writes

    dirs[i] = world direction of the source bone that the rig joint i stands for
              (unit vector, already un-rooted and in hip units -- directions are
              scale free, so the rig's own bone lengths are used by the viewer)
    hips[i] = hip position relative to the first frame, divided by the standing
              hip height, horizontal drift removed (in-place) and root yaw
              removed, so it can be blended with an authored dribble stance.

Output JSON (one entry of TDM_MOCAP):

    {"key":..., "source":..., "credit":..., "license":...,
     "fps":30, "frames":N, "dur":s, "loop":bool, "closed":bool,
     "hips":[[x,y,z]...], "dirs":[[51 floats]...]}

Usage:
    python3 bvh2tdm.py <in.bvh> <out.json> --key jog [--start s] [--dur s]
                       [--fps 30] [--loop] [--mirror] [--yaw-follow 0]
                       [--trim-foot]  (clip window already in source frames)
"""
import json
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bvh2clip as B  # noqa: E402

JOINTS = ['Hips', 'Spine', 'Chest', 'Neck', 'Head',
          'UpperArm_L', 'LowerArm_L', 'Hand_L', 'UpperArm_R', 'LowerArm_R', 'Hand_R',
          'UpperLeg_L', 'LowerLeg_L', 'Foot_L', 'UpperLeg_R', 'LowerLeg_R', 'Foot_R']

# rig joint -> (source bone joint, source child joint); the direction is
# child_pos - joint_pos, i.e. the way the rig's own bone runs.
SEG = {
    'cmu': {
        'Hips': ('Hips', 'Spine'),
        'Spine': ('Spine', 'Spine1'),
        'Chest': ('Spine1', 'Neck1'),
        'Neck': ('Neck1', 'Head'),
        'Head': ('Neck1', 'Head'),
        'UpperArm_L': ('LeftArm', 'LeftForeArm'),
        'LowerArm_L': ('LeftForeArm', 'LeftHand'),
        'Hand_L': ('LeftForeArm', 'LeftHand'),
        'UpperArm_R': ('RightArm', 'RightForeArm'),
        'LowerArm_R': ('RightForeArm', 'RightHand'),
        'Hand_R': ('RightForeArm', 'RightHand'),
        'UpperLeg_L': ('LeftUpLeg', 'LeftLeg'),
        'LowerLeg_L': ('LeftLeg', 'LeftFoot'),
        'Foot_L': ('LeftFoot', 'LeftToeBase'),
        'UpperLeg_R': ('RightUpLeg', 'RightLeg'),
        'LowerLeg_R': ('RightLeg', 'RightFoot'),
        'Foot_R': ('RightFoot', 'RightToeBase'),
    },
    'soma': {
        'Hips': ('Hips', 'Spine1'),
        'Spine': ('Spine1', 'Spine2'),
        'Chest': ('Chest', 'Neck1'),
        'Neck': ('Neck1', 'Neck2'),
        'Head': ('Neck2', 'Head'),
        'UpperArm_L': ('LeftArm', 'LeftForeArm'),
        'LowerArm_L': ('LeftForeArm', 'LeftHand'),
        'Hand_L': ('LeftHand', 'LeftHandMiddle1'),
        'UpperArm_R': ('RightArm', 'RightForeArm'),
        'LowerArm_R': ('RightForeArm', 'RightHand'),
        'Hand_R': ('RightHand', 'RightHandMiddle1'),
        'UpperLeg_L': ('LeftLeg', 'LeftShin'),
        'LowerLeg_L': ('LeftShin', 'LeftFoot'),
        'Foot_L': ('LeftFoot', 'LeftToeBase'),
        'UpperLeg_R': ('RightLeg', 'RightShin'),
        'LowerLeg_R': ('RightShin', 'RightFoot'),
        'Foot_R': ('RightFoot', 'RightToeBase'),
    },
}

# mirror pairs (index in JOINTS)
MIRROR = {0: 0, 1: 1, 2: 2, 3: 3, 4: 4,
          5: 8, 6: 9, 7: 10, 8: 5, 9: 6, 10: 7,
          11: 14, 12: 15, 13: 16, 14: 11, 15: 12, 16: 13}

CREDIT = {
    'cmu': 'The CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu) is free for all uses; '
           'only these converted direction clips are embedded (no BVH data is redistributed).',
    'soma': '100STYLE dataset (Mason, Starke, Komura 2022, "Real-Time Style Modelling of Human '
            'Locomotion via Feature-Wise Transformations and Local Motion Phases"), '
            'https://doi.org/10.1145/3522618, licensed CC BY 4.0; direction clips were converted '
            'from the Zenodo release 8127870 and are redistributed under the same licence.',
}


def smooth_series(x, k):
    """centred moving average over frames, edges replicated."""
    if k <= 1:
        return x
    pad = k // 2
    xp = np.concatenate([np.repeat(x[:1], pad, 0), x, np.repeat(x[-1:], pad, 0)], axis=0)
    ker = np.ones(k) / k
    out = np.empty_like(x)
    for c in range(x.shape[1]):
        out[:, c] = np.convolve(xp[:, c], ker, mode='valid')
    return out


def main():
    src, dst = sys.argv[1], sys.argv[2]
    args = sys.argv[3:]
    start_s = 0.0
    dur_s = None
    fps_out = 30.0
    key = None
    loop = False
    mirror = False
    yaw_follow = 0.0
    inplace = True
    seam = None
    blend = 0
    sway = False
    k = 0
    while k < len(args):
        a = args[k]
        if a == '--start':
            start_s = float(args[k + 1]); k += 2
        elif a == '--dur':
            dur_s = float(args[k + 1]); k += 2
        elif a == '--fps':
            fps_out = float(args[k + 1]); k += 2
        elif a == '--key':
            key = args[k + 1]; k += 2
        elif a == '--loop':
            loop = True; k += 1
        elif a == '--mirror':
            mirror = True; k += 1
        elif a == '--yaw-follow':
            yaw_follow = float(args[k + 1]); k += 2
        elif a == '--keep-root':
            inplace = False; k += 1
        elif a == '--seam-search':
            seam = [float(x) for x in args[k + 1].split(',')]; k += 2
        elif a == '--blend':
            blend = int(args[k + 1]); k += 2
        elif a == '--sway':
            sway = True; k += 1
        else:
            raise SystemExit('bad arg ' + a)

    joints, by_name, data, frame_time = B.parse_bvh(src)
    src_fps = 1.0 / frame_time
    names = {j.name for j in joints}
    kind = 'cmu' if 'LowerBack' in names else 'soma'
    seg = SEG[kind]
    wr, wp = B.fk(joints, data)
    idx_of = {j.name: j.index for j in joints}

    def window_dirs(i0_, i1_, fps_out_):
        sel_ = np.arange(i0_, i1_)
        if abs(fps_out_ - src_fps) > 0.01:
            t_out = np.arange(0, len(sel_) / src_fps, 1.0 / fps_out_)
            sel_ = sel_[np.clip((t_out * src_fps).astype(int), 0, len(sel_) - 1)]
        return sel_

    if seam is not None and dur_s:
        best, best_err = None, 1e9
        step = max(1, int(round(seam[1] - seam[0]) * 100)) if False else 0.25
        x = seam[0]
        while x <= seam[1] + 1e-9:
            a0 = int(round(x * src_fps)); a1 = a0 + int(round(dur_s * src_fps))
            if a1 < data.shape[0]:
                sel_ = window_dirs(a0, a1, fps_out)
                fr0, fr1 = sel_[0], sel_[-1]
                err = 0.0
                for nm in JOINTS:
                    if nm in ('UpperArm_L', 'LowerArm_L', 'Hand_L', 'UpperArm_R', 'LowerArm_R', 'Hand_R'):
                        continue        # arm swing is layered softly; the gait seams are what show
                    p, q = SEG['cmu' if 'LowerBack' in {j.name for j in joints} else 'soma'][nm]
                    v0 = wp[idx_of[q]][fr0] - wp[idx_of[p]][fr0]
                    v1 = wp[idx_of[q]][fr1] - wp[idx_of[p]][fr1]
                    v0 /= max(1e-9, np.linalg.norm(v0)); v1 /= max(1e-9, np.linalg.norm(v1))
                    err = max(err, float(np.degrees(np.arccos(np.clip(np.dot(v0, v1), -1, 1)))))
                if err < best_err:
                    best_err, best = err, x
            x += step
        if best is not None:
            print('seam search: start %.2fs (seam %.1f deg)' % (best, best_err))
            start_s = best

    i0 = max(0, int(round(start_s * src_fps)))
    i1 = data.shape[0] if dur_s is None else min(data.shape[0], i0 + int(round(dur_s * src_fps)))
    sel = np.arange(i0, i1)
    if abs(fps_out - src_fps) > 0.01:
        step = src_fps / fps_out
        t_out = np.arange(0, len(sel) / src_fps, 1.0 / fps_out)
        sel = sel[np.clip((t_out * src_fps).astype(int), 0, len(sel) - 1)]
    T = len(sel)
    if T < 3:
        raise SystemExit('window too short')

    # ---- root yaw per frame (hips facing), smoothed
    fwd = np.array([0.0, 0.0, 1.0])
    f = B.qrot(wr[idx_of['Hips']][sel], fwd)
    yaw = np.unwrap(np.arctan2(f[:, 0], f[:, 2]))
    yaw_s = smooth_series(yaw[:, None], 9)[:, 0]
    yaw0 = yaw_s[0]
    unroot = (yaw_s - yaw0) * (1.0 - yaw_follow) if inplace else np.zeros(T)

    # ---- hip position: relative to frame 0, in standing hip heights, in place
    hip = wp[idx_of['Hips']][sel]
    hipH = float(hip[0][1])
    rel = (hip - hip[0]) / hipH
    if inplace:
        # remove the horizontal travel (linear trend) but keep sway/bob
        n = np.arange(T)
        for c in (0, 2):
            coef = np.polyfit(n, rel[:, c], 1)
            rel[:, c] -= np.polyval(coef, n)
    hips_rel = rel.copy()

    # rotate every horizontal component by -unroot (keeps body twist, drops the
    # clip's own global turning); vertical stays as captured
    cos_a = np.cos(-unroot)
    sin_a = np.sin(-unroot)

    dirs = np.zeros((T, len(JOINTS) * 3))
    for f_i, fr in enumerate(sel):
        c, s = cos_a[f_i], sin_a[f_i]
        for n_i, name in enumerate(JOINTS):
            a, b = seg[name]
            v = wp[idx_of[b]][fr] - wp[idx_of[a]][fr]
            n_ = np.linalg.norm(v)
            v = v / n_ if n_ > 1e-9 else np.array([0.0, 1.0, 0.0])
            dirs[f_i, n_i * 3:n_i * 3 + 3] = [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]

    hp = hips_rel.copy()
    x, z = hp[:, 0].copy(), hp[:, 2].copy()
    hp[:, 0] = x * cos_a + z * sin_a
    hp[:, 2] = -x * sin_a + z * cos_a

    if loop and blend > 1 and T > blend * 3:
        # close the cycle: the tail eases into the pose the loop restarts from,
        # so the phase wrap is a continuation instead of a jump
        for k in range(blend):
            w = (k + 1) / (blend + 1.0)
            j0, j1 = T - blend + k, 0
            for n_i in range(17):
                a0 = dirs[j0, n_i * 3:n_i * 3 + 3]
                b0 = dirs[j1, n_i * 3:n_i * 3 + 3]
                v = a0 * (1 - w) + b0 * w
                nv = np.linalg.norm(v)
                dirs[j0, n_i * 3:n_i * 3 + 3] = v / nv if nv > 1e-9 else a0
            hp[j0] = hp[j0] * (1 - w) + hp[j1] * w

    if sway:
        # No.001-N: one-shot clips (feint, drive, spin) carry a large slow
        # lateral excursion after the linear detrend; the studio only uses the
        # hip channel as pelvis sway, so keep just the short-period component:
        # subtract a centred moving average (~0.8 s) and clamp to +-0.14 hip heights.
        kw = max(3, int(round(0.8 * fps_out)) | 1)
        for c in (0, 2):
            v = hp[:, c]
            padk = kw // 2
            vp = np.concatenate([np.repeat(v[:1], padk), v, np.repeat(v[-1:], padk)])
            sm = np.convolve(vp, np.ones(kw) / kw, mode='valid')
            hp[:, c] = np.clip(v - sm, -0.14, 0.14)
    if mirror:
        d2 = np.zeros_like(dirs)
        for n_i, other in MIRROR.items():
            v = dirs[:, other * 3:other * 3 + 3].copy()
            v[:, 0] *= -1.0
            d2[:, n_i * 3:n_i * 3 + 3] = v
        dirs = d2
        hp[:, 0] *= -1.0

    out = {
        'key': key or os.path.basename(src).replace('.bvh', ''),
        'source': os.path.basename(src),
        'skeleton': kind,
        'license': 'CMU Motion Capture Database: free for all uses' if kind == 'cmu'
                   else '100STYLE (Mason, Starke, Komura 2022) CC BY 4.0',
        'credit': CREDIT[kind],
        'fps': round(fps_out, 3),
        'frames': T,
        'dur': round((T - 1) / fps_out, 3),
        'loop': loop,
        'mirror': mirror,
        'window': [round(float(i0 / src_fps), 2), round(float(i1 / src_fps), 2)],
        'joints': JOINTS,
        'hips': [[round(float(v), 3) for v in p] for p in hp],
        'dirs': [[round(float(v), 3) for v in row] for row in dirs],
    }
    with open(dst, 'w', encoding='utf-8') as fh:
        json.dump(out, fh, separators=(',', ':'))
    print('%s -> %s  key=%s  %d frames @%.1ffps  %.2fs  %d bytes  loop=%s mirror=%s'
          % (os.path.basename(src), os.path.basename(dst), out['key'], T, fps_out,
             out['dur'], os.path.getsize(dst), loop, mirror))
    return 0


if __name__ == '__main__':
    sys.exit(main())
