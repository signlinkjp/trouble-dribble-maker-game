#!/usr/bin/env python3
"""BVH (CMU / 100STYLE-SOMA / Mixamo-named) -> IAI!! 3D clip JSON.

Same output shape as tools/fbx2clip.py of the IAI!! repository:

    {"name":..., "fps":..., "duration":..., "frames":N, "hipsRest":m,
     "bones": {"Hips": {"d":[x,y,z,w, ...per frame], "q":[x,y,z,w], "dir":[x,y,z]}, ...},
     "hips": [[x,y,z], ...]}

Retarget rule (identical to fbx2clip.py):
    D = AnimWorld * inverse(SourceRestWorld)          (per bone, per frame)
so the clip carries only "how the bone turned from its own rest".
`dir` is that bone's rest direction in world (bone -> child), `q` its rest
world orientation; the browser lines the target A-pose up to them.

For BVH the source rest pose is the zero-rotation pose, so the rest world
orientation of every joint is identity. A BVH bone however does *not* run
down its local +Y the way Mixamo/Grab3D bones do, so a rest frame per joint
is built first: R = rotation(+Y -> rest bone direction). Then
    SourceRestWorld = R,   D = AnimWorld * inverse(R)
and `dir` = R * +Y = the rest bone direction, which is what the browser uses
to swing our bone onto the source's animated direction.

Usage:
    python3 bvh2clip.py <in.bvh> <out.json> [--name NAME] [--boneset cmu|soma] [--fps 30] [--start s] [--dur s]
"""
import json
import math
import sys

import numpy as np

UP = np.array([0.0, 1.0, 0.0])

# ---------------------------------------------------------------- quaternions


def qmul(a, b):
    ax, ay, az, aw = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    bx, by, bz, bw = b[..., 0], b[..., 1], b[..., 2], b[..., 3]
    return np.stack([
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ], axis=-1)


def qnorm(q):
    return q / np.maximum(1e-12, np.linalg.norm(q, axis=-1, keepdims=True))


def qconj(q):
    out = q.copy()
    out[..., :3] *= -1
    return out


def qrot(q, v):
    """rotate vector v (3,) or (T,3) by quaternion q (4,) or (T,4)."""
    q = np.asarray(q, dtype=float)
    v = np.asarray(v, dtype=float)
    u, w = q[..., :3], q[..., 3:4]
    t = 2 * np.cross(u, v)
    return v + w * t + np.cross(u, t)


def axis_angle(axis, ang):
    axis = axis / max(1e-12, np.linalg.norm(axis))
    s = math.sin(ang / 2)
    return np.array([axis[0] * s, axis[1] * s, axis[2] * s, math.cos(ang / 2)])


def from_to(a, b):
    """shortest-arc quaternion taking unit a to unit b."""
    a = a / max(1e-12, np.linalg.norm(a))
    b = b / max(1e-12, np.linalg.norm(b))
    d = float(np.dot(a, b))
    if d < -0.999999:
        axis = np.cross(a, [1.0, 0.0, 0.0])
        if np.linalg.norm(axis) < 1e-6:
            axis = np.cross(a, [0.0, 1.0, 0.0])
        return axis_angle(axis, math.pi)
    q = np.array([*np.cross(a, b), 1.0 + d])
    return qnorm(q)


def euler_quat(rots, order):
    """rots: (T,3) degrees. order: list like ['Z','Y','X'] -> R = R_order[0]*R_order[1]*..."""
    T = rots.shape[0]
    out = np.tile(np.array([0.0, 0.0, 0.0, 1.0]), (T, 1))
    for axis in order:
        ang = np.deg2rad(rots[:, 'XYZ'.index(axis)])
        half = ang / 2
        s = np.sin(half)
        v = np.zeros((T, 3))
        v[:, 'XYZ'.index(axis)] = s
        q = np.concatenate([v, np.cos(half)[:, None]], axis=1)
        out = qmul(out, q)
    return qnorm(out)


# ---------------------------------------------------------------- BVH parsing


class Joint:
    def __init__(self, name, parent, offset):

        self.name = name
        self.parent = parent
        self.offset = np.array(offset, dtype=float)
        self.channels = []
        self.children = []
        self.index = -1


def parse_bvh(path):
    text = open(path, 'r', encoding='utf-8', errors='replace').read()
    lines = text.replace('\r', '').split('\n')
    joints = []
    stack = []
    by_name = {}
    i = 0
    motion_at = None
    while i < len(lines):
        line = lines[i].strip()
        tok = line.split()
        if not tok:
            i += 1
            continue
        if tok[0] == 'MOTION':
            motion_at = i
            break
        if tok[0] in ('ROOT', 'JOINT'):
            name = tok[1]
            j = Joint(name, stack[-1] if stack else None, [0, 0, 0])
            j.index = len(joints)
            joints.append(j)
            if j.parent is not None:
                j.parent.children.append(j)
            by_name[name] = j
            stack.append(j)
        elif tok[0] == 'End':
            # 'End Site' block: its OFFSET belongs to no channel; consume the
            # block's closing brace but leave the enclosing joint on the stack
            while i < len(lines) and lines[i].strip() != '}':
                i += 1
        elif tok[0] == 'OFFSET':
            if stack:
                stack[-1].offset = np.array([float(x) for x in tok[1:4]], dtype=float)
        elif tok[0] == 'CHANNELS':
            if stack:
                stack[-1].channels = tok[2:]
        elif tok[0] == '}':
            if stack:
                stack.pop()
        i += 1
    if motion_at is None:
        raise ValueError('no MOTION section')
    frames = int(lines[motion_at + 1].split(':')[1])
    frame_time = float(lines[motion_at + 2].split(':')[1])
    data = np.array([[float(x) for x in lines[motion_at + 3 + k].split()]
                     for k in range(frames)], dtype=float)
    return joints, by_name, data, frame_time


def fk(joints, data):
    """world rotation (T,4) and world position (T,3) per joint."""
    T = data.shape[0]
    wr = [None] * len(joints)
    wp = [None] * len(joints)
    base = 0
    for j in joints:
        # global column of this joint's channel block
        cols = {name: base + k for k, name in enumerate(j.channels)}
        base += len(j.channels)
        rots = np.zeros((T, 3))
        for a in 'XYZ':
            if f'{a}rotation' in cols:
                rots[:, 'XYZ'.index(a)] = data[:, cols[f'{a}rotation']]
        # channel listing order gives the multiplication order
        order = [c[0].upper() for c in j.channels if c.endswith('rotation')]
        local = euler_quat(rots, order) if order else np.tile(np.array([0, 0, 0, 1.0]), (T, 1))
        lpos = np.zeros((T, 3))
        for a in 'XYZ':
            if f'{a}position' in cols:
                lpos[:, 'XYZ'.index(a)] = data[:, cols[f'{a}position']]
        if j.parent is None:
            wp[j.index] = lpos
            wr[j.index] = local
        else:
            wr[j.index] = qnorm(qmul(wr[j.parent.index], local))
            wp[j.index] = wp[j.parent.index] + qrot(wr[j.parent.index], j.offset + lpos)
    return wr, wp


# ---------------------------------------------------------------- name maps

CMU = {
    'Hips': 'Hips', 'LowerBack': 'Spine', 'Spine': 'Spine01', 'Spine1': 'Spine02',
    'Neck': 'neck', 'Neck1': 'Head', 'Head': 'Head',
    'LeftShoulder': 'LeftShoulder', 'LeftArm': 'LeftArm', 'LeftForeArm': 'LeftForeArm', 'LeftHand': 'LeftHand',
    'RightShoulder': 'RightShoulder', 'RightArm': 'RightArm', 'RightForeArm': 'RightForeArm', 'RightHand': 'RightHand',
    'LeftUpLeg': 'LeftUpLeg', 'LeftLeg': 'LeftLeg', 'LeftFoot': 'LeftFoot', 'LeftToeBase': 'LeftToeBase',
    'RightUpLeg': 'RightUpLeg', 'RightLeg': 'RightLeg', 'RightFoot': 'RightFoot', 'RightToeBase': 'RightToeBase',
}

SOMA = {
    'Hips': 'Hips', 'Spine1': 'Spine', 'Spine2': 'Spine01', 'Chest': 'Spine02',
    'Neck1': 'neck', 'Neck2': 'Head', 'Head': 'Head',
    'LeftShoulder': 'LeftShoulder', 'LeftArm': 'LeftArm', 'LeftForeArm': 'LeftForeArm', 'LeftHand': 'LeftHand',
    'RightShoulder': 'RightShoulder', 'RightArm': 'RightArm', 'RightForeArm': 'RightForeArm', 'RightHand': 'RightHand',
    'LeftLeg': 'LeftUpLeg', 'LeftShin': 'LeftLeg', 'LeftFoot': 'LeftFoot', 'LeftToeBase': 'LeftToeBase',
    'RightLeg': 'RightUpLeg', 'RightShin': 'RightLeg', 'RightFoot': 'RightFoot', 'RightToeBase': 'RightToeBase',
}

TARGET_ORDER = ['Hips', 'Spine', 'Spine01', 'Spine02', 'neck', 'Head',
                'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
                'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
                'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
                'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase']


def pick_map(joints):
    names = {j.name for j in joints}
    if 'LowerBack' in names:
        return CMU, 'cmu'
    if 'Spine1' in names and 'Chest' in names:
        return SOMA, 'soma'
    raise ValueError('unknown skeleton: %s' % sorted(names)[:10])


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        print(__doc__)
        return 1
    src, dst = args[0], args[1]
    name = None
    fps_out = None
    start_s = 0.0
    dur_s = None
    k = 2
    while k < len(args):
        if args[k] == '--name':
            name = args[k + 1]
            k += 2
        elif args[k] == '--fps':
            fps_out = float(args[k + 1])
            k += 2
        elif args[k] == '--start':
            start_s = float(args[k + 1])
            k += 2
        elif args[k] == '--dur':
            dur_s = float(args[k + 1])
            k += 2
        else:
            raise SystemExit('bad arg %s' % args[k])

    joints, by_name, data, frame_time = parse_bvh(src)
    src_fps = 1.0 / frame_time if frame_time > 0 else 30.0
    name_map, kind = pick_map(joints)
    wr, wp = fk(joints, data)

    # time window
    i0 = max(0, int(round(start_s * src_fps)))
    i1 = data.shape[0]
    if dur_s is not None:
        i1 = min(i1, i0 + int(round(dur_s * src_fps)))
    idx = np.arange(i0, i1)

    # optional resample
    if fps_out and abs(fps_out - src_fps) > 0.01:
        step = src_fps / fps_out
        t_out = np.arange(0, len(idx) / src_fps, 1.0 / fps_out)
        sel = np.clip((t_out * src_fps).astype(int), 0, len(idx) - 1)
        idx = idx[sel]
        out_fps = fps_out
    else:
        out_fps = src_fps
    T = len(idx)

    # bone rest direction + rest frame per source joint (bone -> first child, else bone -> parent-dir)
    rest_dir = {}
    rest_frame = {}
    for j in joints:
        if j.children:
            d = j.children[0].offset
        else:
            d = np.array([0.0, -1.0, 0.0])
        if np.linalg.norm(d) < 1e-9:
            d = np.array([0.0, 1.0, 0.0])
        d = d / np.linalg.norm(d)
        rest_dir[j.index] = d
        # BVH rest = zero rotations, so the rest world rotation of every joint
        # is identity: D = AnimWorld and dir = the raw rest bone direction.
        rest_frame[j.index] = np.array([0.0, 0.0, 0.0, 1.0])

    hips = by_name.get('Hips')
    hips_rest = wp[hips.index][idx[0]]
    # 1 unit -> metres: normalise so the source's standing hip height is 1.0 m
    unit = 1.0 / max(1e-6, float(hips_rest[1]))
    out = {
        'name': name or src.split('/')[-1].replace('.bvh', ''),
        'fps': round(out_fps, 3),
        'duration': round((T - 1) / out_fps, 4),
        'frames': T,
        'hipsRest': 1.0,
        'sourceHipsUnits': round(float(hips_rest[1]), 4),
        'bones': {},
        'hips': [],
        'source': src.split('/')[-1],
        'skeleton': kind,
    }

    inv_cache = {}
    for j in joints:
        tgt = name_map.get(j.name)
        if tgt is None:
            continue
        if tgt in out['bones']:
            continue
        R = rest_frame[j.index]
        dq = qnorm(qmul(wr[j.index][idx], qconj(R)))  # D = AnimWorld * inv(R)
        flat = np.round(dq[:, [0, 1, 2, 3]].reshape(-1), 4).tolist()
        # no 'q': the browser then does the plain swing retarget
        # (our rest bone dir -> the source's animated bone dir)
        out['bones'][tgt] = {
            'd': flat,
            'dir': [round(float(v), 4) for v in rest_dir[j.index]],
        }

    # hips translation in metres, relative to the first frame of the window
    if hips is not None:
        pos = (wp[hips.index][idx] - hips_rest) * unit
        out['hips'] = [[round(float(v), 4) for v in p] for p in pos]

    # keep the browser bone order
    out['bones'] = {b: out['bones'][b] for b in TARGET_ORDER if b in out['bones']}
    missing = [b for b in TARGET_ORDER if b not in out['bones']]
    if missing:
        out['missing'] = missing

    with open(dst, 'w', encoding='utf-8') as fh:
        json.dump(out, fh, separators=(',', ':'))
    size = len(json.dumps(out, separators=(',', ':')))
    print('%s -> %s  %d frames @ %.2ffps  %.2fs  bones %d  %d bytes  missing %s'
          % (src, dst, T, out_fps, out['duration'], len(out['bones']), size, missing))
    return 0


if __name__ == '__main__':
    sys.exit(main())
