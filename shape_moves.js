// Shape matching for desk play: phone 1–2 ft away, it sees your head, shoulders and hands.
// A shape is mostly WHERE YOUR HANDS GO (bent arms are fine, elbows don't matter), plus optional head/shoulder moves.
// Hand targets are in shoulder-widths from the middle of your shoulders: u = right on screen, v = UP.
// "L" = the hand on the left of the screen (your left hand; the picture is mirrored). null = that hand is free.
// Extras: touch (hands together), lean (shoulder line tilt, degrees, - = lean toward screen right),
// tilt (head tilt, degrees, same sign), turn (look toward screen left -/right +), shrug.
import { L, mid, vis, settings } from './common.js?v=6';

export const SHAPES = [
  { id: 'touchdown', name: 'Touchdown', L: [-0.75, 1.3], R: [0.75, 1.3], tip: 'Both hands up, elbows bent' },
  { id: 'point', name: 'Point', L: [-0.06, 1.6], R: [0.06, 1.6], touch: true, tip: 'Hands together over your head' },
  { id: 'headpat', name: 'Hands on head', L: [-0.3, 1.2], R: [0.3, 1.2], tip: 'Both hands on top of your head' },
  { id: 'ears', name: 'Can\'t hear you', L: [-0.62, 0.72], R: [0.62, 0.72], tip: 'Hands cupped by your ears' },
  { id: 'binoculars', name: 'Binoculars', L: [-0.2, 0.85], R: [0.2, 0.85], tip: 'Hands up to your eyes' },
  { id: 'prayer', name: 'Palms together', L: [-0.05, 0.2], R: [0.05, 0.2], touch: true, tip: 'Palms together in front of your chest' },
  { id: 'shrug', name: 'Shrug', L: [-0.95, 0.35], R: [0.95, 0.35], shrug: true, tip: 'Palms up and out, shoulders up' },
  { id: 'wave', name: 'Wave', L: null, R: [0.8, 1.45], flip: true, tip: 'One hand up high' },
  { id: 'salute', name: 'Salute', L: null, R: [0.45, 0.9], flip: true, tip: 'Hand to your forehead' },
  { id: 'disco', name: 'Disco', L: [-1.0, 0.15], R: [0.8, 1.45], flip: true, tip: 'One hand high, the other low and out' },
  { id: 'thinker', name: 'Thinker', L: null, R: [0.1, 0.42], tilt: -10, flip: true, tip: 'Chin on your fist, head tilted' },
  { id: 'lean', name: 'Side lean', L: [-0.25, 1.2], R: null, lean: -10, flip: true, tip: 'Hand on your head, lean to the side' },
  { id: 'look', name: 'Look over there', L: [-1.0, 0.8], R: null, turn: -0.22, flip: true, tip: 'Turn your head and point the same way' },
];

export function mirror(s) {
  const m = (h) => (h ? [-h[0], h[1]] : null);
  const neg = (x) => (x == null ? x : -x);
  return { ...s, L: m(s.R), R: m(s.L), lean: neg(s.lean), tilt: neg(s.tilt), turn: neg(s.turn), mirrored: !s.mirrored };
}

const EYE = { L: 2, R: 5 }, EAR = { L: 7, R: 8 };
const NEED = [L.NOSE, EYE.L, EYE.R, EAR.L, EAR.R, L.LSH, L.RSH, L.LEL, L.REL, L.LWR, L.RWR];
const HANDS = { L: L.LWR, R: L.RWR };
export const ang = (a, b) => Math.atan2(-(b.y - a.y), b.x - a.x) * 180 / Math.PI;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class ShapeMatcher {
  constructor() { this.base = null; this.p = null; this.A = null; }
  // baseline: sitting normally, looking at the phone
  setBase(frames) {
    const md = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    const SW = md(frames.map((f) => d2(f.lm[L.LSH], f.lm[L.RSH])));
    const c = frames.map((f) => mid(f.lm[L.LSH], f.lm[L.RSH]));
    const m = (f) => this.measure(f.lm, SW);
    this.base = {
      SW, cx: md(c.map((p) => p.x)), cy: md(c.map((p) => p.y)),
      lean: md(frames.map((f) => m(f).lean)), tilt: md(frames.map((f) => m(f).tilt)),
      turn: md(frames.map((f) => m(f).turn)), neck: md(frames.map((f) => m(f).neck)),
      head: md(frames.map((f) => (mid(f.lm[L.LSH], f.lm[L.RSH]).y - f.lm[L.NOSE].y) / SW)), // nose height above shoulders
    };
    this.A = { x: this.base.cx, y: this.base.cy, SW };
    this.p = null;
  }
  measure(P, SW) {
    const sm = mid(P[L.LSH], P[L.RSH]), em = mid(P[EAR.L], P[EAR.R]);
    return {
      lean: ang(P[L.LSH], P[L.RSH]),                                  // shoulder line angle
      tilt: ang(P[EYE.L], P[EYE.R]),                                  // eye line angle
      turn: (P[L.NOSE].x - em.x) / (d2(P[EAR.L], P[EAR.R]) || 1),    // nose off-center between the ears
      neck: (sm.y - em.y) / SW,                                       // ears-to-shoulders height (shrinks in a shrug)
    };
  }
  smooth(f) {
    if (!f.lm) { this.p = null; return null; }
    if (!this.p) this.p = {};
    for (const i of NEED) {
      const q = f.lm[i], o = this.p[i];
      this.p[i] = o ? { x: o.x + (q.x - o.x) * 0.5, y: o.y + (q.y - o.y) * 0.5, v: q.v } : { ...q };
    }
    // the target area follows you slowly (sitting back, shifting in the chair), not during a quick move
    if (this.A && vis(f.lm[L.LSH], 0.5) && vis(f.lm[L.RSH], 0.5)) {
      const sm = mid(this.p[L.LSH], this.p[L.RSH]), k = 1 / ((f.fps || 30) * 1.5);
      this.A.x += (sm.x - this.A.x) * k; this.A.y += (sm.y - this.A.y) * k;
      this.A.SW += (d2(this.p[L.LSH], this.p[L.RSH]) - this.A.SW) * k;
    }
    return this.p;
  }
  target(h) { const A = this.A; return { x: A.x + h[0] * A.SW, y: A.y - h[1] * A.SW }; }
  // a hand only counts if the camera can actually see it
  inView(p, aspect) { return !!p && p.v >= 0.5 && p.x > 0.01 && p.x < aspect - 0.01 && p.y > 0.01 && p.y < 0.99; }
  // does the whole shape fit inside the camera picture right now?
  fits(s, aspect, margin = 0.07) {
    if (!this.A) return true;
    for (const side of ['L', 'R']) {
      if (!s[side]) continue;
      const t = this.target(s[side]);
      if (t.x < margin || t.x > aspect - margin || t.y < margin || t.y > 1 - margin) return false;
    }
    return true;
  }
  match(f, s) {
    const P = this.smooth(f);
    if (!P || !this.base) return { score: 0, ok: false, segs: [], unseen: ['you'] };
    const lz = settings.sens;
    const parts = [], unseen = [];
    for (const side of ['L', 'R']) {
      if (!s[side]) continue;
      const w = P[HANDS[side]], t = this.target(s[side]);
      const seen = this.inView(w, f.aspect);
      if (!seen) unseen.push(side === 'L' ? 'left hand' : 'right hand');
      const d = seen ? d2(w, t) / this.A.SW : 9;
      parts.push({ key: side === 'L' ? 'left hand' : 'right hand', side, d, s: clamp01((0.75 * lz - d) / (0.45 * lz)) }); // full within 0.3 shoulder-widths, none past 0.75
    }
    const M = this.measure(P, this.A.SW), B = this.base;
    const oneWay = (got, want, full) => clamp01((Math.sign(want) * got) / (Math.abs(want) * full)); // getting there (or past) counts
    if (s.touch) { const d = d2(P[L.LWR], P[L.RWR]) / this.A.SW; parts.push({ key: 'hands together', d, s: clamp01((0.9 * lz - d) / (0.45 * lz)) }); }
    if (s.lean != null) parts.push({ key: 'lean', got: M.lean - B.lean, want: s.lean, s: oneWay(M.lean - B.lean, s.lean, 0.8 / lz) });
    if (s.tilt != null) parts.push({ key: 'head tilt', got: M.tilt - B.tilt, want: s.tilt, s: oneWay(M.tilt - B.tilt, s.tilt, 0.8 / lz) });
    if (s.turn != null) parts.push({ key: 'head turn', got: M.turn - B.turn, want: s.turn, s: oneWay(M.turn - B.turn, s.turn, 0.8 / lz) });
    if (s.shrug) { const drop = (B.neck - M.neck) / B.neck; parts.push({ key: 'shrug', got: drop, want: 0.15, s: clamp01(drop / (0.15 / lz)) }); }
    const score = parts.reduce((a, x) => a + x.s, 0) / parts.length;
    const ok = !unseen.length && score >= 0.75 && parts.every((x) => x.s >= 0.4);
    return { score, ok, segs: parts, unseen, M };
  }
  // where to draw the target body (landmark coords)
  ghost(s) {
    const A = this.A, B = this.base;
    if (!A) return null;
    const SW = A.SW, c = { x: A.x, y: A.y };
    const t = ((s.lean || 0) * Math.PI) / 180;
    const sh = { L: { x: c.x - 0.5 * SW * Math.cos(t), y: c.y + 0.5 * SW * Math.sin(t) }, R: { x: c.x + 0.5 * SW * Math.cos(t), y: c.y - 0.5 * SW * Math.sin(t) } };
    const head = { x: c.x - Math.sin(t) * B.head * SW + (s.turn || 0) * SW * 0.4, y: c.y - Math.cos(t) * B.head * SW, r: 0.42 * SW };
    const arms = {};
    for (const side of ['L', 'R']) {
      if (!s[side]) continue;
      const H = this.target(s[side]), S = sh[side];
      arms[side] = { sh: S, el: elbow(S, H, 0.9 * SW, 0.85 * SW, side === 'L' ? -1 : 1), wr: H };
    }
    return { SW, center: c, sh, head, arms };
  }
}

// two-bone reach: elbow position for a shoulder S and hand H, bent outward/down like a relaxed arm
function elbow(S, H, a, b, out) {
  const dx = H.x - S.x, dy = H.y - S.y, d = Math.hypot(dx, dy) || 1e-6;
  if (d >= a + b - 1e-6) return { x: S.x + (dx / d) * a, y: S.y + (dy / d) * a };
  const x = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - x * x));
  const bx = S.x + (dx / d) * x, by = S.y + (dy / d) * x, nx = -dy / d, ny = dx / d;
  const e1 = { x: bx + nx * h, y: by + ny * h }, e2 = { x: bx - nx * h, y: by - ny * h };
  const pref = (e) => (e.x - S.x) * out + (e.y - S.y) * 0.5; // outward and lower
  return pref(e1) >= pref(e2) ? e1 : e2;
}
