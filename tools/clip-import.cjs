#!/usr/bin/env node
// Dribble Maker — external motion import.
//
// Converts a dance/capture export into the clip format the studio already uses
// (one entry of TDM_MOCAP: per-frame joint directions + hip offsets), so a real
// dribble captured with Kimodo / Move.ai / DeepMotion / Mixamo can replace the
// procedural floor of one technique family without touching the app bundle.
//
//   node tools/clip-import.cjs <input.bvh|input.glb|input.gltf> <out.json> [--key NAME] [--fps 30] [--start 0] [--dur 2]
//
// Output:
//   {"key":..., "source":..., "license":..., "fps":30, "frames":N,
//    "dur":seconds, "loop":false, "closed":false,
//    "hips":[[x,y,z]...], "dirs":[[51 floats]...]}
//
// The 17 joints are the studio rig's: Hips Spine Chest Neck Head
// UpperArm_L LowerArm_L Hand_L UpperArm_R LowerArm_R Hand_R
// UpperLeg_L LowerLeg_L Foot_L UpperLeg_R LowerLeg_R Foot_R
// Source bones are matched by name (Mixamo / CMU / common Rigify names); a joint
// with no match keeps the rig's own rest direction, so a partial skeleton still
// produces a usable clip.
//
// The file only describes motion; nothing is downloaded and no service is used.
'use strict';
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------- 17-joint map
const RIG = ['Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'UpperArm_L', 'LowerArm_L', 'Hand_L', 'UpperArm_R', 'LowerArm_R', 'Hand_R',
  'UpperLeg_L', 'LowerLeg_L', 'Foot_L', 'UpperLeg_R', 'LowerLeg_R', 'Foot_R'];
const PARENT = [-1, 0, 1, 2, 3, 2, 5, 6, 2, 8, 9, 0, 11, 12, 0, 14, 15];
const ALIASES = {
  Hips: ['hips', 'hip', 'pelvis', 'root', 'bip01', 'bip01pelvis'],
  Spine: ['spine', 'spine1', 'abdomen', 'lowerback', 'bip01spine', 'bip01spine1'],
  Chest: ['chest', 'spine2', 'spine3', 'torso', 'upperchest', 'bip01spine2', 'bip01spine3'],
  Neck: ['neck', 'bip01neck'],
  Head: ['head', 'bip01head'],
  UpperArm_L: ['leftarm', 'lupperarm', 'upperarm_l', 'leftupperarm', 'shoulder_l', 'larm', 'bip01luparm'],
  LowerArm_L: ['leftforearm', 'llowerarm', 'lowerarm_l', 'leftlowerarm', 'forearm_l', 'bip01lforearm'],
  Hand_L: ['lefthand', 'lhand', 'hand_l', 'bip01lhand'],
  UpperArm_R: ['rightarm', 'rupperarm', 'upperarm_r', 'rightupperarm', 'shoulder_r', 'rarm', 'bip01ruparm'],
  LowerArm_R: ['rightforearm', 'rlowerarm', 'lowerarm_r', 'rightlowerarm', 'forearm_r', 'bip01rforearm'],
  Hand_R: ['righthand', 'rhand', 'hand_r', 'bip01rhand'],
  UpperLeg_L: ['leftupleg', 'lthigh', 'upperleg_l', 'leftupperleg', 'thigh_l', 'lleg', 'lefthip', 'bip01lthigh'],
  LowerLeg_L: ['leftleg', 'lshin', 'lowerleg_l', 'leftlowerleg', 'shin_l', 'lcalf', 'leftcalf', 'bip01lcalf'],
  Foot_L: ['leftfoot', 'lfoot', 'foot_l', 'bip01lfoot'],
  UpperLeg_R: ['rightupleg', 'rthigh', 'upperleg_r', 'rightupperleg', 'thigh_r', 'rleg', 'righthip', 'bip01rthigh'],
  LowerLeg_R: ['rightleg', 'rshin', 'lowerleg_r', 'rightlowerleg', 'shin_r', 'rcalf', 'rightcalf', 'bip01rcalf'],
  Foot_R: ['rightfoot', 'rfoot', 'foot_r', 'bip01rfoot'],
};
// The studio rig's own rest directions (bone -> child, or bone -> parent for a
// leaf). Used when a source joint has no match so a partial skeleton still keeps
// a human silhouette instead of pointing every unmapped bone to the sky.
const RESTDIR = [[0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0],
  [-0.643, -0.766, 0], [-0.643, -0.766, 0], [-0.643, -0.766, 0],
  [0.643, -0.766, 0], [0.643, -0.766, 0], [0.643, -0.766, 0],
  [-0.007, -1, 0.024], [-0.009, -0.997, -0.083], [-0.009, -0.997, -0.083],
  [0.007, -1, 0.024], [0.009, -0.997, -0.083], [0.009, -0.997, -0.083]];
const clean = s => String(s || '').toLowerCase().replace(/^mixamorig[:_]?/, '').replace(/^bip\d+[:_]?/, '')
  .replace(/[^a-z0-9]/g, '');

// ------------------------------------------------------------------- vectors
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const qmul = (a, b) => {
  const v = add(add(mul(a.slice(0, 3), b[3]), mul(b.slice(0, 3), a[3])), cross(a, b));
  return [...v, a[3] * b[3] - dot(a.slice(0, 3), b.slice(0, 3))];
};
const qnorm = q => { const l = Math.hypot(...q) || 1; return q.map(v => v / l); };
const qrot = (q, v) => {
  const u = q.slice(0, 3), t = mul(cross(u, v), 2);
  return add(add(v, mul(t, q[3])), cross(u, t));
};
const qaxis = (axis, a) => { const n = norm(axis), s = Math.sin(a / 2); return [n[0] * s, n[1] * s, n[2] * s, Math.cos(a / 2)]; };
const qslerp = (a, b, w) => {
  let c = b.slice();
  if (dot(a, b) < 0) c = c.map(v => -v);
  const q = qnorm([0, 1, 2, 3].map(i => a[i] + (c[i] - a[i]) * w));
  return q;
};
const qidentity = [0, 0, 0, 1];

// ------------------------------------------------------------------ BVH parse
function parseBVH(text) {
  const lines = text.split(/\r?\n/);
  const nodes = [];
  const stack = [];
  let i = 0;
  for (; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const m = /^(ROOT|JOINT)\s+(.+)$/i.exec(line);
    if (m) {
      const node = { name: m[2].trim(), parent: stack.length ? stack[stack.length - 1] : -1, offset: [0, 0, 0], channels: [], kids: [] };
      nodes.push(node);
      if (node.parent >= 0) nodes[node.parent].kids.push(nodes.length - 1);
      stack.push(nodes.length - 1);
      continue;
    }
    if (/^\{/.test(line)) continue;
    if (/^\}/.test(line)) { stack.pop(); continue; }
    if (/^End Site/i.test(line)) {
      // an end site is a leaf marker: read its offset and keep it unnamed
      const site = { name: nodes[stack[stack.length - 1]].name + '_end', parent: stack[stack.length - 1], offset: [0, 0, 0], channels: [], kids: [], end: true };
      nodes.push(site); nodes[site.parent].kids.push(nodes.length - 1);
      stack.push(nodes.length - 1);
      continue;
    }
    const off = /^OFFSET\s+(.+)$/i.exec(line);
    if (off) { nodes[stack[stack.length - 1]].offset = off[1].trim().split(/\s+/).map(Number); continue; }
    const ch = /^CHANNELS\s+(.+)$/i.exec(line);
    if (ch) {
      const parts = ch[1].trim().split(/\s+/);
      const n = +parts.shift();
      nodes[stack[stack.length - 1]].channels = parts.slice(0, n);
      continue;
    }
    if (/^MOTION/i.test(line)) break;
  }
  const rest = lines.slice(i);
  let frames = 0, frameTime = 1 / 30, at = 0;
  for (; at < rest.length; at++) {
    if (/^Frames:/i.test(rest[at])) frames = +rest[at].split(':')[1].trim();
    if (/^Frame Time:/i.test(rest[at])) { frameTime = +rest[at].split(':')[1].trim(); at++; break; }
  }
  const data = [];
  for (let k = at; k < rest.length; k++) {
    const row = rest[k].trim();
    if (!row) continue;
    const v = row.split(/\s+/).map(Number);
    if (v.length) data.push(v);
  }
  return { nodes, frames: frames || data.length, frameTime, data };
}

function channelQuat(order, values) {
  // BVH rotations are applied in the order the channels are listed
  let q = qidentity;
  for (let k = 0; k < order.length; k++) {
    const o = order[k];
    const t = o[0].toLowerCase();
    const axis = t === 'x' ? [1, 0, 0] : t === 'y' ? [0, 1, 0] : [0, 0, 1];
    q = qmul(q, qaxis(axis, values[k] * Math.PI / 180));
  }
  return q;
}

function bvhFrames(bvh, fps, start, dur) {
  const { nodes, frameTime, data } = bvh;
  const nIn = data.length;
  const step = Math.max(1, Math.round((1 / fps) / frameTime));
  const first = Math.min(nIn - 1, Math.max(0, Math.round(start / frameTime)));
  const count = Math.max(2, Math.round(dur * fps));
  const out = [];
  for (let f = 0; f < count; f++) {
    const row = data[Math.min(nIn - 1, first + f * step)];
    // local transforms, then world
    const world = nodes.map(() => ({ p: [0, 0, 0], q: qidentity.slice() }));
    let ch = 0;
    nodes.forEach((node, idx) => {
      let trans = node.offset.slice();
      const rotOrder = [], rotVals = [];
      for (const c of node.channels) {
        const type = c.toLowerCase();
        if (type.endsWith('position')) trans[type === 'xposition' ? 0 : type === 'yposition' ? 1 : 2] = row[ch];
        else { rotOrder.push(c); rotVals.push(row[ch]); }
        ch++;
      }
      const local = channelQuat(rotOrder, rotVals);
      if (node.parent < 0) {
        world[idx] = { p: trans, q: local };
      } else {
        const p = world[node.parent];
        world[idx] = { p: add(p.p, qrot(p.q, trans)), q: qnorm(qmul(p.q, local)) };
      }
    });
    out.push(world);
  }
  return out;
}

// ----------------------------------------------------------------- glTF parse
function readGLTF(file) {
  const buf = fs.readFileSync(file);
  let json, bin = null;
  if (buf.readUInt32LE(0) === 0x46546c67) {              // 'glTF'
    let off = 12;
    while (off < buf.length) {
      const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4);
      const chunk = buf.slice(off + 8, off + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
      if (type === 0x004e4942) bin = chunk;
      off += 8 + len + ((4 - (len % 4)) % 4);
    }
  } else {
    json = JSON.parse(buf.toString('utf8'));
    if (json.buffers && json.buffers[0] && json.buffers[0].uri && !/^data:/.test(json.buffers[0].uri)) {
      bin = fs.readFileSync(path.join(path.dirname(file), json.buffers[0].uri));
    } else if (json.buffers && json.buffers[0] && /^data:/.test(json.buffers[0].uri || '')) {
      bin = Buffer.from(json.buffers[0].uri.split(',')[1], 'base64');
    }
  }
  return { json, bin };
}

const COMP = { 5120: ['Int8', 1], 5121: ['Uint8', 1], 5122: ['Int16', 2], 5123: ['Uint16', 2], 5125: ['Uint32', 4], 5126: ['Float32', 4] };
const NUM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function accessor(gl, bin, index) {
  const a = gl.accessors[index];
  const bv = gl.bufferViews[a.bufferView];
  const [type, size] = COMP[a.componentType];
  const n = NUM[a.type];
  const stride = bv.byteStride || n * size;
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const out = [];
  for (let i = 0; i < a.count; i++) {
    const vals = [];
    for (let k = 0; k < n; k++) {
      const o = base + i * stride + k * size;
      vals.push(type === 'Float32' ? bin.readFloatLE(o)
        : type === 'Uint16' ? bin.readUInt16LE(o)
          : type === 'Uint32' ? bin.readUInt32LE(o)
            : type === 'Int16' ? bin.readInt16LE(o)
              : type === 'Uint8' ? bin.readUInt8(o) : bin.readInt8(o));
    }
    out.push(n === 1 ? vals[0] : vals);
  }
  return out;
}

function gltfFrames(file, fps, start, dur) {
  const { json: gl, bin } = readGLTF(file);
  if (!bin && gl.buffers && gl.buffers.length) throw new Error('glTF binary buffer missing');
  const nodes = gl.nodes || [];
  const parents = nodes.map(() => -1);
  nodes.forEach((n, i) => (n.children || []).forEach(c => { parents[c] = i; }));
  const trs = nodes.map(n => ({
    t: n.translation ? n.translation.slice() : [0, 0, 0],
    r: n.rotation ? n.rotation.slice() : qidentity.slice(),
  }));
  // animations
  const anim = (gl.animations || [])[0];
  const tracks = { t: new Map(), r: new Map() };
  if (anim) {
    for (const ch of anim.channels) {
      const s = anim.samplers[ch.sampler];
      if (!s) continue;
      const times = accessor(gl, bin, s.input);
      const vals = accessor(gl, bin, s.output);
      if (ch.target.path === 'rotation') tracks.r.set(ch.target.node, { times, vals, step: s.interpolation === 'STEP' });
      if (ch.target.path === 'translation') tracks.t.set(ch.target.node, { times, vals, step: s.interpolation === 'STEP' });
    }
  }
  const sample = (track, t, rest, isQuat) => {
    if (!track) return rest;
    const { times, vals, step } = track;
    if (!times.length) return rest;
    if (t <= times[0]) return vals[0];
    if (t >= times[times.length - 1]) return vals[vals.length - 1];
    let i = 0;
    while (i < times.length - 2 && times[i + 1] < t) i++;
    const w = step ? 0 : (t - times[i]) / Math.max(1e-9, times[i + 1] - times[i]);
    if (!isQuat) return vals[i].map((v, k) => v + (vals[i + 1][k] - v) * w);
    return qslerp(vals[i], vals[i + 1], w);
  };
  // clip length from the animation, then resample at fps
  let t0 = Infinity, t1 = -Infinity;
  for (const tr of tracks.r.values()) { t0 = Math.min(t0, tr.times[0]); t1 = Math.max(t1, tr.times[tr.times.length - 1]); }
  for (const tr of tracks.t.values()) { t0 = Math.min(t0, tr.times[0]); t1 = Math.max(t1, tr.times[tr.times.length - 1]); }
  if (!isFinite(t0)) { t0 = 0; t1 = 1; }
  const from = t0 + (start || 0);
  const to = Math.min(t1, from + (dur || (t1 - t0)));
  const count = Math.max(2, Math.round(((to - from) || 1) * fps));
  const out = [];
  for (let f = 0; f < count; f++) {
    const t = from + (to - from) * f / (count - 1);
    const world = nodes.map((_, idx) => ({ p: [0, 0, 0], q: qidentity.slice() }));
    nodes.forEach((node, idx) => {
      const localT = sample(tracks.t.get(idx), t, trs[idx].t, false);
      const localR = qnorm(sample(tracks.r.get(idx), t, trs[idx].r, true));
      if (parents[idx] < 0) world[idx] = { p: localT.slice(), q: localR };
      else {
        const p = world[parents[idx]];
        world[idx] = { p: add(p.p, qrot(p.q, localT)), q: qnorm(qmul(p.q, localR)) };
      }
    });
    out.push(world);
  }
  return { frames: out, nodes };
}

// ------------------------------------------------------------ build one clip
function buildClip({ nameByIndex, parent, worlds, key, source }) {
  const byName = new Map();
  Object.entries(nameByIndex).forEach(([i, n]) => byName.set(clean(n), +i));
  const pick = (joint) => {
    for (const alias of ALIASES[joint]) {
      if (byName.has(alias)) return byName.get(alias);
    }
    // partial match (LeftUpLeg vs LeftUpperLeg …)
    for (const [n, i] of byName) for (const alias of ALIASES[joint]) if (n.includes(alias) || alias.includes(n)) return i;
    return -1;
  };
  const map = RIG.map(pick);
  const kids = RIG.map(() => []);
  PARENT.forEach((p, i) => { if (p >= 0) kids[p].push(i); });
  const dirs = [], hips = [];
  const first = worlds[0];
  const hipIdx = map[0] >= 0 ? map[0] : 0;
  const h0 = first[hipIdx] ? first[hipIdx].p[1] : 1;
  const height = Math.abs(h0) > 1e-3 ? h0 : 1;
  for (const w of worlds) {
    const row = [];
    for (let i = 0; i < 17; i++) {
      const s = map[i];
      let d;
      if (s < 0) { d = RESTDIR[i].slice(); }
      else if (kids[i].length && map[kids[i][0]] >= 0) d = norm(sub(w[map[kids[i][0]]].p, w[s].p));
      else if (parent[s] >= 0) d = norm(sub(w[s].p, w[parent[s]].p));
      else d = RESTDIR[i].slice();
      if (!(Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) > 1e-6)) d = RESTDIR[i].slice();
      row.push(d[0], d[1], d[2]);
    }
    dirs.push(row);
    const hp = w[hipIdx].p;
    hips.push([(hp[0] - first[hipIdx].p[0]) / height, (hp[1] - first[hipIdx].p[1]) / height, (hp[2] - first[hipIdx].p[2]) / height]);
  }
  return {
    key: key || path.basename(source).replace(/\.[^.]+$/, ''),
    source: path.basename(source), license: 'check the source tool\'s terms; recorded here for the app credit',
    credit: 'Imported motion — verify that the export may be redistributed before shipping',
    fps: 30, frames: dirs.length, dur: +(dirs.length / 30).toFixed(3), loop: false, closed: false,
    hips, dirs,
  };
}

// -------------------------------------------------------------------- main
function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error('usage: node tools/clip-import.cjs <input.bvh|.glb|.gltf> <out.json> [--key NAME] [--fps 30] [--start 0] [--dur 2]');
    process.exit(2);
  }
  const [input, output] = args;
  const opt = (name, def) => {
    const i = args.indexOf('--' + name);
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
  };
  const fps = +opt('fps', 30), start = +opt('start', 0), dur = +opt('dur', 0);
  const ext = path.extname(input).toLowerCase();
  let clip;
  if (ext === '.bvh') {
    const bvh = parseBVH(fs.readFileSync(input, 'utf8'));
    const worlds = bvhFrames(bvh, fps, start, dur || (bvh.frames * bvh.frameTime));
    const nameByIndex = {};
    bvh.nodes.forEach((n, i) => { nameByIndex[i] = n.name; });
    const parent = bvh.nodes.map(n => n.parent);
    clip = buildClip({ nameByIndex, parent, worlds, key: opt('key', undefined), source: input });
  } else if (ext === '.glb' || ext === '.gltf') {
    const { frames, nodes } = gltfFrames(input, fps, start, dur);
    const nameByIndex = {};
    nodes.forEach((n, i) => { nameByIndex[i] = n.name || ''; });
    const parent = nodes.map(() => -1);
    nodes.forEach((n, i) => (n.children || []).forEach(c => { parent[c] = i; }));
    clip = buildClip({ nameByIndex, parent, worlds: frames, key: opt('key', undefined), source: input });
  } else {
    throw new Error('unsupported input: ' + ext + ' (use .bvh, .glb or .gltf; convert .fbx to .glb in the export tool)');
  }
  clip.fps = fps;
  clip.dur = +(clip.frames / fps).toFixed(3);
  fs.writeFileSync(output, JSON.stringify(clip));
  const matched = RIG.filter((j, i) => clip.dirs[0].slice(i * 3, i * 3 + 3).some(v => Math.abs(v) > 1e-6));
  console.log(JSON.stringify({ out: output, frames: clip.frames, dur: clip.dur, joints: matched.length, key: clip.key }, null, 1));
}

if (require.main === module) {
  try { main(); } catch (e) { console.error('clip-import: ' + e.message); process.exit(1); }
}
module.exports = { parseBVH, bvhFrames, gltfFrames, buildClip, RIG, PARENT, ALIASES };
