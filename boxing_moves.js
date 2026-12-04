import { L, vis, settings, dist3, sub3, angle3 } from './common.js?v=5';

export const boxCfg = { southpaw: false };
const LEAD = () => (boxCfg.southpaw ? 1 : 0); // 0 = your left hand, 1 = your right hand
// ---------------- punch & defense detection ----------------
// Uses MediaPipe's 3D "world" landmarks (meters), so punches thrown toward the camera still register.
const ARM = [{ sh: L.LSH, el: L.LEL, wr: L.LWR }, { sh: L.RSH, el: L.REL, wr: L.RWR }];
const TIPS = {
  ext: 'Reach all the way out: straighten the arm',
  bend: 'Keep the elbow bent about 90°',
  guard: 'Keep your other hand up by your chin',
  rot: 'Turn your hips and shoulders into it',
  snap: 'Snap it out faster',
  ret: 'Bring the hand straight back to your chin',
};
export const clamp01 = (v) => Math.max(0, Math.min(1, v));
function yaw(w) { const d = sub3(w[L.RSH], w[L.LSH]); return Math.atan2(d.z, d.x) * 180 / Math.PI; }

export class Boxer {
  constructor() { this.reset(); }
  reset() { this.base = null; this.hist = []; this.ip = [null, null]; this.lastEnd = [0, 0]; this.lock = [false, false]; this.lockT = [0, 0]; this.block = false; this.blockSince = 0; this.slip = 0; this.duck = false; this.pending = []; this.dbg = {}; this.bounceHist = []; this.bounce = 0; this.ref = null; }
  setBase(b) { this.base = b; this.ref = { x: b.lm[L.NOSE].x, y: b.lm[L.NOSE].y }; }
  update(f) {
    const ev = [];
    if (!f.lm || !f.w || !this.base) return ev;
    const now = f.t, w = f.w, lm = f.lm, s = settings.sens, T = this.base.T;
    this.hist.push({ t: now, w }); while (this.hist.length && now - this.hist[0].t > 1000) this.hist.shift();
    const past = this.hist.find((h) => now - h.t <= 70);
    const old = this.hist.find((h) => now - h.t <= 130) || this.hist[0];
    const nose = w[L.NOSE];
    for (const k of [0, 1]) {
      const a = ARM[k];
      if (!vis(lm[a.wr], 0.4)) { this.ip[k] = null; continue; }
      const rel = sub3(w[a.wr], w[a.sh]);
      let v = 0;
      if (past && now - past.t > 25) { const pr = sub3(past.w[a.wr], past.w[a.sh]); v = Math.hypot(rel.x - pr.x, rel.y - pr.y, rel.z - pr.z) / ((now - past.t) / 1000); }
      this.dbg['v' + k] = v;
      // after a punch, the hand is locked until it's back at the face (or 0.8 s), so pulling it back isn't a second punch
      if (this.lock[k] && ((dist3(w[a.wr], nose) < 0.3 && v < 1.0) || now - this.lockT[k] > 800)) this.lock[k] = false;
      let p = this.ip[k];
      if (!p && !this.lock[k] && v > 1.4 * s && now - this.lastEnd[k] > 120) {
        p = this.ip[k] = { k, t0: now, start: sub3(old.w[a.wr], old.w[a.sh]), yaw0: yaw(old.w), max: 0, end: rel, tEnd: now, peakV: v, elbow: 180, w: w, guardOther: 1 };
      }
      if (p) {
        const d = dist3(rel, p.start);
        p.peakV = Math.max(p.peakV, v);
        if (d > p.max) {
          p.max = d; p.end = rel; p.tEnd = now; p.w = w;
          p.elbow = angle3(w[a.sh], w[a.el], w[a.wr]);
          const armLen = dist3(w[a.sh], w[a.el]) + dist3(w[a.el], w[a.wr]);
          p.ext = Math.hypot(rel.x, rel.y, rel.z) / (armLen || 1);
          const o = ARM[1 - k];
          p.guardOther = Math.min(p.guardOther, clamp01((0.45 - dist3(w[o.wr], nose)) / 0.2));
        }
        const done = (v < 0.5 && now - p.t0 > 80) || now - p.t0 > 450 || d < p.max - 0.08;
        if (done) {
          this.ip[k] = null;
          const d3 = sub3(p.end, p.start);
          const downward = d3.y > Math.max(Math.abs(d3.x), -d3.z, 0.05); // a dip (e.g. winding up an uppercut) isn't a punch
          const endsAtFace = dist3(p.w[a.wr], p.w[L.NOSE]) < 0.2;          // hands coming up to block/guard aren't punches
          if (p.max > 0.2 * s && !downward && !endsAtFace) {
            const e = this.classify(p); ev.push(e); this.pending.push(e);
            this.lock[k] = true; this.lockT[k] = now; this.lastEnd[k] = now;
          } else if (downward) {
            // the dip was a wind-up: start tracking the next movement from its lowest point (an uppercut drives up from there)
            this.ip[k] = { ...p, t0: now, start: p.end, yaw0: yaw(p.w), max: 0, peakV: v, guardOther: 1 };
          }
        }
      }
    }
    // return-to-guard check (finishes the form score up to 700 ms after the punch)
    for (const e of this.pending) {
      const a = ARM[e.hand];
      const dn = dist3(w[a.wr], nose);
      if (!e.returned && dn < 0.28) { e.returned = true; e.retMs = now - e.tHit; }
      if (now - e.tHit > 700 || e.returned) {
        e.parts.ret = e.returned ? 1 : 0; e.final = true; this.finalize(e); ev.push({ type: 'formdone', ref: e });
      }
    }
    this.pending = this.pending.filter((e) => !e.final);

    // BLOCK: both fists up in front of the face, forearms vertical
    const wl = w[L.LWR], wr = w[L.RWR];
    // (fists at forehead height, above the nose; a normal guard sits lower, at the chin)
    const blockNow = dist3(wl, nose) < 0.24 && dist3(wr, nose) < 0.24 && wl.y < nose.y - 0.02 && wr.y < nose.y - 0.02 && wl.y < w[L.LEL].y && wr.y < w[L.REL].y && !this.ip[0] && !this.ip[1];
    if (blockNow) { if (!this.blockSince) this.blockSince = now; } else this.blockSince = 0;
    const blk = !!this.blockSince && now - this.blockSince > 220;
    if (blk && !this.block) ev.push({ type: 'block', kind: 'block', tHit: this.blockSince });
    this.block = blk;

    // SLIP / DUCK: quick head movement away from where it usually sits (reference drifts slowly so you can move around)
    const n2 = lm[L.NOSE];
    const dx = (n2.x - this.ref.x) / T, dy = (n2.y - this.ref.y) / T;
    this.dbg.hx = dx; this.dbg.hy = dy;
    if (!this.slip && Math.abs(dx) > 0.38 * s) { this.slip = Math.sign(dx); ev.push({ type: 'slip', kind: 'slip', dir: this.slip, tHit: now }); }
    else if (this.slip && Math.abs(dx) < 0.18 * s) this.slip = 0;
    if (!this.duck && dy > 0.4 * s) { this.duck = true; ev.push({ type: 'duck', kind: 'duck', tHit: now }); }
    else if (this.duck && dy < 0.2 * s) this.duck = false;
    if (!this.slip && !this.duck) { const k = Math.min(1, (f.fps ? 1 / f.fps : 0.033) / 2.5); this.ref.x += (n2.x - this.ref.x) * k; this.ref.y += (n2.y - this.ref.y) * k; }

    // BOUNCE: how much your hips are moving up and down (staying light on your feet)
    const hy = (lm[L.LHIP].y + lm[L.RHIP].y) / 2;
    this.bounceHist.push({ t: now, y: hy }); while (this.bounceHist.length && now - this.bounceHist[0].t > 1000) this.bounceHist.shift();
    let tv = 0; for (let i = 1; i < this.bounceHist.length; i++) tv += Math.abs(this.bounceHist[i].y - this.bounceHist[i - 1].y);
    this.bounce = tv / T; // torso-lengths of vertical travel per second
    return ev;
  }
  classify(p) {
    const d = sub3(p.end, p.start);
    const up = -d.y, fwd = -d.z, side = Math.abs(d.x);
    const straight = p.elbow >= 140 || p.ext >= 0.85;
    const lead = p.k === LEAD();
    let kind;
    if (straight && !(up > 0.12 && up > fwd * 1.2)) kind = lead ? 'jab' : 'cross';
    else if (up > Math.max(side, fwd) * 0.8 && up > 0.08) kind = 'uppercut';
    else kind = 'hook';
    const rot = Math.abs(yaw(p.w) - p.yaw0);
    const parts = {};
    if (kind === 'jab' || kind === 'cross') parts.main = clamp01((p.elbow - 120) / 45);
    else { const e = p.elbow; parts.main = e >= 65 && e <= 125 ? 1 : clamp01(1 - (Math.min(Math.abs(e - 65), Math.abs(e - 125))) / 40); }
    parts.guard = p.guardOther;
    parts.third = kind === 'jab' ? clamp01((p.peakV - 1.5) / 1.5) : clamp01(rot / 18);
    const e = { type: 'punch', kind, hand: p.k, lead, tHit: p.tEnd, parts, dbg: { up, fwd, side, elbow: p.elbow, ext: p.ext, rot, peakV: p.peakV, dist: p.max } };
    this.finalize(e);
    return e;
  }
  finalize(e) {
    const P = e.parts;
    const ret = P.ret == null ? 1 : P.ret;
    e.form = Math.round(P.main * 35 + P.guard * 25 + P.third * 25 + ret * 15);
    const keys = [['main', e.kind === 'jab' || e.kind === 'cross' ? 'ext' : 'bend'], ['guard', 'guard'], ['third', e.kind === 'jab' ? 'snap' : 'rot']];
    if (P.ret != null) keys.push(['ret', 'ret']);
    let worst = null; for (const [p, t] of keys) if (P[p] < 0.7 && (!worst || P[p] < P[worst[0]])) worst = [p, t];
    e.tip = worst ? TIPS[worst[1]] : 'Nice form!';
  }
}
export const nameOf = (e) => (e.type === 'punch' ? (e.kind === 'hook' || e.kind === 'uppercut' ? (e.lead ? 'lead ' : 'rear ') + e.kind : e.kind) : e.kind);
