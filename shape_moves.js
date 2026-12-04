// Shape matching: the game shows a body shape, you move your arms/head/shoulders to match it.
// Shapes are stored as arm ANGLES (on screen, as you see yourself in the mirror), so any body size matches.
// Angles: 0 = pointing right on screen, 90 = up, 180 = left, -90 = down.
// "L" = the arm on the left of the screen (your left arm, since the picture is mirrored).
import { L, mid, vis, settings } from './common.js?v=5';

export const SHAPES = [
  { id: 'T', name: 'T', L: [180, 180], R: [0, 0], tip: 'Arms straight out to the sides' },
  { id: 'Y', name: 'Y', L: [135, 135], R: [45, 45], tip: 'Arms up and out in a V' },
  { id: 'rocket', name: 'Rocket', L: [95, 95], R: [85, 85], tip: 'Both arms straight up' },
  { id: 'tri', name: 'Triangle', L: [78, 68], R: [102, 112], touch: true, tip: 'Hands meet in a point over your head' },
  { id: 'muscle', name: 'Goalpost', L: [180, 90], R: [0, 90], tip: 'Elbows out at shoulder height, hands up' },
  { id: 'W', name: 'W', L: [-125, 125], R: [-55, 55], tip: 'Elbows low and out, hands up' },
  { id: 'diamond', name: 'Diamond', L: [150, 25], R: [30, 155], tip: 'Hands together on top of your head' },
  { id: 'Lshape', name: 'L', L: [90, 90], R: [0, 0], flip: true, tip: 'One arm up, one straight out' },
  { id: 'disco', name: 'Disco', L: [-135, -135], R: [45, 45], flip: true, tip: 'One arm up high, the other down low, in a line' },
  { id: 'teapot', name: 'Teapot', L: [-115, -45], R: [20, 60], flip: true, tip: 'Hand on hip, other arm out and bent up' },
  { id: 'C', name: 'C (side bend)', L: [75, 10], R: [-80, -80], tilt: -15, flip: true, tip: 'Lean to the side, top arm arcs over your head' },
  { id: 'lowY', name: 'Squat Y', L: [135, 135], R: [45, 45], low: true, tip: 'Squat down, arms in a Y' },
  { id: 'lowT', name: 'Squat T', L: [180, 180], R: [0, 0], low: true, tip: 'Squat down, arms straight out' },
];

// left-right mirror of a shape
export function mirror(s) {
  const m = (a) => wrap(180 - a);
  return { ...s, L: s.R.map(m), R: s.L.map(m), tilt: s.tilt ? -s.tilt : s.tilt, mirrored: !s.mirrored };
}

const ARM = { L: { sh: L.LSH, el: L.LEL, wr: L.LWR }, R: { sh: L.RSH, el: L.REL, wr: L.RWR } };
const NEED = [L.NOSE, L.LSH, L.RSH, L.LEL, L.REL, L.LWR, L.RWR];
export const wrap = (a) => ((a + 540) % 360) - 180;
export const ang = (a, b) => Math.atan2(-(b.y - a.y), b.x - a.x) * 180 / Math.PI; // screen angle from a to b
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export class ShapeMatcher {
  constructor() { this.base = null; this.p = null; }
  // baseline: standing, arms relaxed at your sides
  setBase(frames) {
    const md = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    const SW = md(frames.map((f) => d2(f.lm[L.LSH], f.lm[L.RSH])));
    const seg = (a, b) => md(frames.map((f) => (d2(f.lm[ARM.L[a]], f.lm[ARM.L[b]]) + d2(f.lm[ARM.R[a]], f.lm[ARM.R[b]])) / 2));
    this.base = {
      SW, up: seg('sh', 'el') / SW, fore: seg('el', 'wr') / SW,
      smy: md(frames.map((f) => mid(f.lm[L.LSH], f.lm[L.RSH]).y)),
    };
    this.p = null;
  }
  // smoothed landmarks (cuts the jitter a held pose would otherwise show)
  smooth(f) {
    if (!f.lm) { this.p = null; return null; }
    const k = 0.5;
    if (!this.p) this.p = {};
    for (const i of NEED) {
      const q = f.lm[i], o = this.p[i];
      this.p[i] = o ? { x: o.x + (q.x - o.x) * k, y: o.y + (q.y - o.y) * k, v: q.v } : { ...q };
    }
    return this.p;
  }
  // How well does the current pose match shape s? Returns { score 0..1, ok, segs, unseen, drop }
  match(f, s) {
    const P = this.smooth(f);
    if (!P || !this.base) return { score: 0, ok: false, segs: [], unseen: true };
    const tolFull = 18 * settings.sens, tolZero = 55 * settings.sens; // degrees: full points within 18°, none past 55°
    const segScore = (d) => clamp01((tolZero - d) / (tolZero - tolFull));
    const segs = [];
    let unseen = false;
    for (const side of ['L', 'R']) {
      const A = ARM[side];
      const seen = vis(P[A.sh], 0.3) && vis(P[A.el], 0.3) && vis(P[A.wr], 0.3);
      if (!seen) unseen = true;
      const up = ang(P[A.sh], P[A.el]), fore = ang(P[A.el], P[A.wr]);
      for (const [j, a] of [[0, up], [1, fore]]) {
        const d = seen ? Math.abs(wrap(a - s[side][j])) : 180;
        segs.push({ key: side + (j ? ' forearm' : ' upper arm'), side, j, angle: a, want: s[side][j], d, s: seen ? segScore(d) : 0 });
      }
    }
    const SW = d2(P[L.LSH], P[L.RSH]) || this.base.SW;
    const tilt = ang(P[L.LSH], P[L.RSH]);
    if (s.tilt != null) {
      // leaning far enough counts as fully matched; leaning the wrong way scores 0
      const d = Math.sign(s.tilt) * (s.tilt - tilt) > 0 ? Math.abs(s.tilt - tilt) * 2.5 : 0;
      segs.push({ key: 'lean', angle: tilt, want: s.tilt, d, s: segScore(d) });
    }
    const drop = (mid(P[L.LSH], P[L.RSH]).y - this.base.smy) / this.base.SW; // shoulder-widths lower than standing
    if (s.low) segs.push({ key: 'squat', drop, want: 0.6, d: 0, s: clamp01(drop / (0.6 / settings.sens)) });
    let touch = null;
    if (s.touch) {
      touch = d2(P[L.LWR], P[L.RWR]) / SW;
      segs.push({ key: 'hands together', d: touch, s: clamp01((1.0 - touch) / 0.5) }); // full points under 0.5 shoulder widths apart
    }
    const score = segs.reduce((a, x) => a + x.s, 0) / segs.length;
    const ok = !unseen && score >= 0.8 && segs.every((x) => x.s >= 0.5);
    return { score, ok, segs, unseen, tilt, drop, touch, SW };
  }
  // Points of the target body for drawing, in landmark coords, anchored on the player's live shoulders.
  ghost(s) {
    const P = this.p, B = this.base;
    if (!P || !B) return null;
    const sm = mid(P[L.LSH], P[L.RSH]);
    const SW = d2(P[L.LSH], P[L.RSH]) || B.SW;
    const c = { x: sm.x, y: s.low ? B.smy + 0.8 * B.SW : sm.y };
    const t = (s.tilt || 0) * Math.PI / 180;
    const along = (o, a, len) => ({ x: o.x + Math.cos(a * Math.PI / 180) * len * SW, y: o.y - Math.sin(a * Math.PI / 180) * len * SW });
    const sh = { L: along(c, 180 + (s.tilt || 0), 0.5), R: along(c, s.tilt || 0, 0.5) };
    const out = { SW, center: c, sh, tilt: t, arms: {} };
    for (const side of ['L', 'R']) {
      const el = along(sh[side], s[side][0], B.up), wr = along(el, s[side][1], B.fore);
      out.arms[side] = { sh: sh[side], el, wr };
    }
    out.head = along(c, 90 + (s.tilt || 0), 0.75);
    out.hips = { L: along(sh.L, -90 + (s.tilt || 0), 1.5), R: along(sh.R, -90 + (s.tilt || 0), 1.5) };
    return out;
  }
}

function d2(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
