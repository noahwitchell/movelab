// Feeds synthetic body motion into the move detectors and prints what they detect.
// Run: node tests/sim.mjs
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
const { averageFrames, L } = await import('../common.js');
const { Moves } = await import('../platformer_moves.js');
const { Boxer, boxCfg, nameOf } = await import('../boxing_moves.js');

const FPS = 30, ASPECT = 0.75, SCALE = 0.35;
// standing pose in world meters (hip-centered, y down, z toward camera negative, x mirrored: your left = negative)
function standing() {
  const P = Array.from({ length: 33 }, () => ({ x: 0, y: -0.6, z: 0 }));
  const set = (i, x, y, z = 0) => (P[i] = { x, y, z });
  set(L.NOSE, 0, -0.68, -0.05);
  set(L.LSH, -0.18, -0.5); set(L.RSH, 0.18, -0.5);
  set(L.LEL, -0.22, -0.22); set(L.REL, 0.22, -0.22);
  set(L.LWR, -0.24, 0.05); set(L.RWR, 0.24, 0.05);
  set(L.LHIP, -0.1, 0); set(L.RHIP, 0.1, 0);
  set(L.LKN, -0.11, 0.45); set(L.RKN, 0.11, 0.45);
  set(L.LAN, -0.11, 0.88); set(L.RAN, 0.11, 0.88);
  return P;
}
const guard = () => {
  const P = standing();
  P[L.LEL] = { x: -0.22, y: -0.35, z: -0.12 }; P[L.REL] = { x: 0.22, y: -0.35, z: -0.12 };
  P[L.LWR] = { x: -0.1, y: -0.6, z: -0.18 }; P[L.RWR] = { x: 0.1, y: -0.6, z: -0.18 };
  return P;
};
// world pose + whole-body offset -> frame (2D landmarks are a simple projection)
function frame(t, W, off = { x: 0, y: 0 }) {
  const w = W.map((p) => ({ x: p.x, y: p.y, z: p.z, v: 1 }));
  const lm = W.map((p) => ({ x: ASPECT / 2 + (p.x + off.x) * SCALE, y: 0.5 + (p.y + off.y) * SCALE, z: 0, v: 1 }));
  const sm = { x: (lm[11].x + lm[12].x) / 2, y: (lm[11].y + lm[12].y) / 2 }, hm = { x: (lm[23].x + lm[24].x) / 2, y: (lm[23].y + lm[24].y) / 2 };
  return { t, lm, w, T: Math.hypot(sm.x - hm.x, sm.y - hm.y), fps: FPS, aspect: ASPECT };
}
const lerp = (a, b, k) => a + (b - a) * k;
const lerpP = (A, B, k) => A.map((p, i) => ({ x: lerp(p.x, B[i].x, k), y: lerp(p.y, B[i].y, k), z: lerp(p.z, B[i].z, k) }));
const bell = (k) => Math.sin(Math.PI * Math.min(1, Math.max(0, k)));

// run a scenario: poseAt(sec) -> {W, off}; returns detected events
function run(det, dur, poseAt, t0) {
  const out = [];
  for (let i = 0; i < dur * FPS; i++) {
    const s = i / FPS; const { W, off } = poseAt(s);
    for (const e of det.update(frame(t0 + s * 1000, W, off))) out.push(typeof e === 'string' ? e : e.type === 'punch' ? nameOf(e) + (e.form != null ? `(${e.form}%)` : '') : e.type === 'formdone' ? null : e.kind);
  }
  return out.filter(Boolean);
}
const summarize = (evs) => { const c = {}; for (const e of evs) c[e] = (c[e] || 0) + 1; return Object.entries(c).map(([k, v]) => `${k}×${v}`).join(' ') || '(nothing)'; };

// ---------------- platformer ----------------
console.log('PLATFORMER');
let t = 1000;
function newMoves() {
  const m = new Moves();
  m.setBase(averageFrames(Array.from({ length: 20 }, (_, i) => frame(i * 33, standing()))));
  return m;
}
const S = standing;
const scen = {
  'stand still': (s) => ({ W: S(), off: { x: 0, y: 0 } }),
  'jump (20 cm)': (s) => ({ W: S(), off: { x: 0, y: -0.2 * bell((s - 0.3) / 0.5) } }),
  'jog in place 3 steps/s': (s) => {
    const W = S(); const ph = s * 3 * Math.PI; // each knee lifts 1.5×/s
    for (const [kn, an, sgn] of [[L.LKN, L.LAN, 1], [L.RKN, L.RAN, -1]]) {
      const lift = Math.max(0, Math.sin(ph) * sgn) * 0.12;
      W[kn] = { ...W[kn], y: W[kn].y - lift, z: -lift }; W[an] = { ...W[an], y: W[an].y - lift * 1.3 };
    }
    return { W, off: { x: 0, y: -0.02 * Math.abs(Math.sin(ph)) } };
  },
  'climb hand over hand': (s) => {
    const W = S(); const ph = Math.floor(s / 0.45) % 2;
    W[ph ? L.LWR : L.RWR] = { x: ph ? -0.15 : 0.15, y: -1.0, z: 0 }; W[ph ? L.LEL : L.REL] = { x: ph ? -0.2 : 0.2, y: -0.78, z: 0 };
    W[ph ? L.RWR : L.LWR] = { x: ph ? 0.15 : -0.15, y: -0.75, z: 0 }; W[ph ? L.REL : L.LEL] = { x: ph ? 0.22 : -0.22, y: -0.62, z: 0 };
    return { W, off: { x: 0, y: 0 } };
  },
  'squat / duck': (s) => { const k = bell((s - 0.2) / 1.2); const W = S(); for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24]) W[i] = { ...W[i], y: W[i].y + 0.3 * k }; return { W, off: { x: 0, y: 0 } }; },
  'step right 30 cm and back': (s) => ({ W: S(), off: { x: 0.3 * bell((s - 0.2) / 1.4), y: 0 } }),
  'karate chop': (s) => { const W = S(); const k = s < 0.5 ? 0 : Math.min(1, (s - 0.5) / 0.15); W[L.RWR] = { x: 0.25, y: lerp(-0.85, -0.1, k), z: -0.1 }; W[L.REL] = { x: 0.25, y: lerp(-0.6, -0.3, k), z: 0 }; return { W, off: { x: 0, y: 0 } }; },
  'sideways swing': (s) => { const W = S(); const k = s < 0.5 ? 0 : Math.min(1, (s - 0.5) / 0.2); W[L.RWR] = { x: lerp(-0.5, 0.75, k), y: -0.45, z: -0.3 }; W[L.REL] = { x: lerp(-0.1, 0.45, k), y: -0.45, z: -0.1 }; return { W, off: { x: 0, y: 0 } }; },
  'arms out (glide)': (s) => { const W = S(); if (s > 0.3) { W[L.LWR] = { x: -0.85, y: -0.52, z: 0 }; W[L.RWR] = { x: 0.85, y: -0.52, z: 0 }; W[L.LEL] = { x: -0.5, y: -0.5, z: 0 }; W[L.REL] = { x: 0.5, y: -0.5, z: 0 }; } return { W, off: { x: 0, y: 0 } }; },
};
for (const [name, fn] of Object.entries(scen)) { const m = newMoves(); console.log(`  ${name.padEnd(26)} → ${summarize(run(m, 2.5, fn, t))}`); t += 5000; }

// ---------------- boxing ----------------
console.log('\nBOXING (orthodox: left hand leads)');
boxCfg.southpaw = false;
function newBoxer() {
  const b = new Boxer();
  b.setBase(averageFrames(Array.from({ length: 20 }, (_, i) => frame(i * 33, guard()))));
  return b;
}
// a punch: move one arm from guard to target and back
function punch(hand, wrist, elbow, rot = 0) {
  return (s) => {
    const G0 = guard(), G1 = guard();
    const wi = hand ? L.RWR : L.LWR, ei = hand ? L.REL : L.LEL;
    G1[wi] = wrist; G1[ei] = elbow;
    if (rot) { G1[L.LSH] = { ...G1[L.LSH], z: rot * (hand ? -1 : 1) }; G1[L.RSH] = { ...G1[L.RSH], z: -rot * (hand ? -1 : 1) }; }
    const k = s < 0.5 ? 0 : s < 0.62 ? (s - 0.5) / 0.12 : s < 0.75 ? 1 : s < 0.95 ? 1 - (s - 0.75) / 0.2 : 0;
    return { W: lerpP(G0, G1, k), off: { x: 0, y: 0 } };
  };
}
const bscen = {
  'guard, bouncing': (s) => ({ W: guard(), off: { x: 0, y: -0.04 * Math.abs(Math.sin(s * 6)) } }),
  'jab (lead straight)': punch(0, { x: -0.12, y: -0.52, z: -0.62 }, { x: -0.16, y: -0.51, z: -0.31 }),
  'cross (rear straight)': punch(1, { x: 0.02, y: -0.52, z: -0.66 }, { x: 0.1, y: -0.51, z: -0.33 }, 0.12),
  'lead hook': punch(0, { x: 0.12, y: -0.56, z: -0.38 }, { x: -0.32, y: -0.55, z: -0.3 }, 0.1),
  'rear hook': punch(1, { x: -0.12, y: -0.56, z: -0.38 }, { x: 0.32, y: -0.55, z: -0.3 }, 0.1),
  'rear uppercut (from low)': (s) => {
    const A = guard(), B = guard(), C = guard();
    B[L.RWR] = { x: 0.15, y: -0.22, z: -0.22 }; B[L.REL] = { x: 0.2, y: -0.12, z: -0.05 };
    C[L.RWR] = { x: 0.05, y: -0.7, z: -0.32 }; C[L.REL] = { x: 0.14, y: -0.4, z: -0.2 };
    C[L.LSH] = { ...C[L.LSH], z: 0.08 }; C[L.RSH] = { ...C[L.RSH], z: -0.08 };
    const W = s < 0.3 ? A : s < 0.5 ? lerpP(A, B, (s - 0.3) / 0.2) : s < 0.62 ? lerpP(B, C, (s - 0.5) / 0.12) : s < 0.75 ? C : s < 0.95 ? lerpP(C, A, (s - 0.75) / 0.2) : A;
    return { W, off: { x: 0, y: 0 } };
  },
  'block (fists to forehead)': (s) => { const A = guard(), B = guard(); B[L.LWR] = { x: -0.08, y: -0.76, z: -0.12 }; B[L.RWR] = { x: 0.08, y: -0.76, z: -0.12 }; B[L.LEL] = { x: -0.14, y: -0.5, z: -0.15 }; B[L.REL] = { x: 0.14, y: -0.5, z: -0.15 }; const k = s < 0.4 ? 0 : s < 0.55 ? (s - 0.4) / 0.15 : s < 1.4 ? 1 : s < 1.55 ? 1 - (s - 1.4) / 0.15 : 0; return { W: lerpP(A, B, k), off: { x: 0, y: 0 } }; },
  'jab-cross combo': (s) => s < 1 ? bscen['jab (lead straight)'](s) : bscen['cross (rear straight)'](s - 0.6),
  'slip right': (s) => { const W = guard(); const k = bell((s - 0.4) / 0.6); for (const i of [0, 11, 12, 13, 14, 15, 16]) W[i] = { ...W[i], x: W[i].x + 0.25 * k * (i === 0 ? 1 : 0.6) }; return { W, off: { x: 0, y: 0 } }; },
  'duck': (s) => { const k = bell((s - 0.4) / 0.7); return { W: guard(), off: { x: 0, y: 0.3 * k } }; },
};
for (const [name, fn] of Object.entries(bscen)) { const b = newBoxer(); console.log(`  ${name.padEnd(26)} → ${summarize(run(b, 2.0, fn, t))}`); t += 5000; }

// ---------------- target punch (fist tracker) ----------------
// uses a perspective camera so a fist really looks bigger as it comes toward the lens
const { FistTracker } = await import('../punch_moves.js?v=3');
console.log('\nTARGET PUNCH (fist tracker, camera 1.1 m away)');
const D = 1.1, F = 0.55;
function withHands(W) {
  const out = W.map((p) => ({ ...p }));
  for (const [wr, el, pk, ix] of [[L.LWR, L.LEL, 17, 19], [L.RWR, L.REL, 18, 20]]) {
    const a = out[wr], e = out[el]; const d = { x: a.x - e.x, y: a.y - e.y, z: a.z - e.z }; const n = Math.hypot(d.x, d.y, d.z) || 1;
    const kn = { x: a.x + d.x / n * 0.08, y: a.y + d.y / n * 0.08, z: a.z + d.z / n * 0.08 };
    out[pk] = { x: kn.x + 0.035, y: kn.y, z: kn.z }; out[ix] = { x: kn.x - 0.035, y: kn.y, z: kn.z };
  }
  return out;
}
function frameP(t, W0) {
  const W = withHands(W0);
  const w = W.map((p) => ({ x: p.x, y: p.y, z: p.z, v: 1 }));
  const lm = W.map((p) => { const k = F / (D + p.z); return { x: ASPECT / 2 + p.x * k, y: 0.45 + (p.y + 0.5) * k, z: 0, v: 1 }; });
  const sm = { x: (lm[11].x + lm[12].x) / 2, y: (lm[11].y + lm[12].y) / 2 }, hm = { x: (lm[23].x + lm[24].x) / 2, y: (lm[23].y + lm[24].y) / 2 };
  return { t, lm, w, T: Math.hypot(sm.x - hm.x, sm.y - hm.y), fps: FPS, aspect: ASPECT };
}
function newFists() { const ft = new FistTracker(); ft.setBase(Array.from({ length: 20 }, (_, i) => frameP(i * 33, guard()))); return ft; }
function runF(ft, dur, poseAt, t0) {
  const out = []; let maxR = [0, 0];
  for (let i = 0; i < dur * FPS; i++) { const s = i / FPS; for (const e of ft.update(frameP(t0 + s * 1000, poseAt(s)))) out.push(e); maxR = maxR.map((m, k) => Math.max(m, ft.h[k].R)); }
  return { out, maxR };
}
const P = (hand, wrist, elbow, dur = 0.12) => (s) => {
  const G0 = guard(), G1 = guard(); G1[hand ? L.RWR : L.LWR] = wrist; G1[hand ? L.REL : L.LEL] = elbow;
  const k = s < 0.5 ? 0 : s < 0.5 + dur ? (s - 0.5) / dur : s < 0.75 + dur ? 1 : s < 0.95 + dur ? 1 - (s - 0.75 - dur) / 0.2 : 0;
  return lerpP(G0, G1, k);
};
const fscen = {
  'guard, still': () => guard(),
  'guard, bouncing + small moves': (s) => { const W = guard(); W[L.LWR] = { ...W[L.LWR], x: W[L.LWR].x + 0.04 * Math.sin(s * 7), y: W[L.LWR].y + 0.04 * Math.cos(s * 5) }; return W; },
  'left straight at camera': P(0, { x: -0.1, y: -0.52, z: -0.6 }, { x: -0.15, y: -0.51, z: -0.3 }),
  'right punch up-right': P(1, { x: 0.45, y: -0.85, z: -0.4 }, { x: 0.3, y: -0.65, z: -0.2 }),
  'left punch low-left': P(0, { x: -0.45, y: -0.25, z: -0.42 }, { x: -0.3, y: -0.35, z: -0.2 }),
  'right slow reach (0.8 s, not a punch)': P(1, { x: 0.05, y: -0.52, z: -0.6 }, { x: 0.1, y: -0.51, z: -0.3 }, 0.8),
  'right slower punch (0.25 s)': P(1, { x: 0.05, y: -0.52, z: -0.6 }, { x: 0.1, y: -0.51, z: -0.3 }, 0.25),
  'left half-reach (stops short)': P(0, { x: -0.12, y: -0.55, z: -0.36 }, { x: -0.2, y: -0.45, z: -0.2 }),
};
for (const [name, fn] of Object.entries(fscen)) {
  const ft = newFists(); const { out, maxR } = runF(ft, 2.2, fn, t); t += 5000;
  const desc = out.map((e) => { const u = (e.pos.x - ft.anchor.x) / ft.anchor.SW, v = (e.pos.y - ft.anchor.y) / ft.anchor.SW; return `${'LR'[e.hand]} punch at (${u.toFixed(2)}, ${v.toFixed(2)}) reach ${e.R.toFixed(2)}`; });
  console.log(`  ${name.padEnd(38)} → ${desc.join('; ') || '(nothing)'}   [peak reach L ${maxR[0].toFixed(2)} R ${maxR[1].toFixed(2)}]`);
}

// ---------------- shape match ----------------
console.log('\n=== Shape match: each shape posed with noise vs every shape (✓ = would score) ===');
const { SHAPES, ShapeMatcher, mirror } = await import('../shape_moves.js');
function shapeFrame(sm, s, jit = 4, base) {
  // build a body from the shape's angles (like the ghost), add angle noise, project to landmarks
  const lm = Array.from({ length: 33 }, () => ({ x: 0.66, y: 0.5, v: 1 }));
  const SW = 0.18, c = { x: 0.66, y: s.low ? 0.35 + 0.8 * SW : 0.35 };
  const t = s.tilt || 0, n = () => (Math.random() * 2 - 1) * jit;
  const al = (o, a, len) => ({ x: o.x + Math.cos(a * Math.PI / 180) * len * SW, y: o.y - Math.sin(a * Math.PI / 180) * len * SW, v: 1 });
  const sh = { L: al(c, 180 + t + n(), 0.5), R: al(c, t + n(), 0.5) };
  lm[11] = sh.L; lm[12] = sh.R; lm[0] = al(c, 90 + t, 0.75);
  for (const [side, e, w] of [['L', 13, 15], ['R', 14, 16]]) { lm[e] = al(sh[side], s[side][0] + n(), 0.9); lm[w] = al(lm[e], s[side][1] + n(), 0.8); }
  return { t: 0, lm, fps: 30, aspect: 1.33 };
}
const sm = new ShapeMatcher();
const rest = { L: [-95, -92], R: [-85, -88] };
sm.setBase(Array.from({ length: 10 }, () => shapeFrame(null, rest, 1)));
let bad = 0;
for (const pose of SHAPES) {
  const hits = [];
  for (const target of SHAPES) {
    let okN = 0; for (let i = 0; i < 20; i++) { sm.p = null; if (sm.match(shapeFrame(sm, pose, 6), target).ok) okN++; }
    if (okN >= 10) hits.push(target.id);
  }
  const extra = { tri: ['rocket'], lowY: ['Y'], lowT: ['T'] }; // a squat Y is still a Y, etc.
  const fine = hits.includes(pose.id) && hits.every((h) => h === pose.id || (extra[pose.id] || []).includes(h));
  if (!fine) bad++;
  console.log(`${fine ? 'ok ' : 'XX '} posing ${pose.id.padEnd(8)} -> matches: ${hits.join(', ') || 'nothing'}`);
}
// mirrored shapes and resting pose
for (const s of SHAPES.filter((x) => x.flip)) { sm.p = null; const r = sm.match(shapeFrame(sm, mirror(s), 4), mirror(s)); sm.p = null; const r2 = sm.match(shapeFrame(sm, s, 4), mirror(s)); console.log(`${r.ok && !r2.ok ? 'ok ' : 'XX '} mirrored ${s.id}: mirror pose ${r.ok}, original pose ${r2.ok}`); if (!(r.ok && !r2.ok)) bad++; }
{ sm.p = null; const any = SHAPES.filter((s) => sm.match(shapeFrame(sm, rest, 4), s).ok).map((s) => s.id); console.log(`${any.length ? 'XX ' : 'ok '} arms resting matches: ${any.join(', ') || 'nothing'}`); if (any.length) bad++; }
console.log(bad ? `SHAPE TESTS: ${bad} problem(s)` : 'SHAPE TESTS: all pass');
