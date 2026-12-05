// Fist tracking for the target-punch game.
// For each hand: where the fist is on screen, how "far out" it is (0 = at your chin, 1 = full punch),
// and a punch event at the moment a fast punch reaches full extension.
import { L, mid, vis, settings, dist2, dist3, sub3 } from './common.js?v=6';

const HAND = [
  { sh: L.LSH, el: L.LEL, wr: L.LWR, pk: 17, ix: 19 }, // your left hand
  { sh: L.RSH, el: L.REL, wr: L.RWR, pk: 18, ix: 20 }, // your right hand
];
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export class FistTracker {
  constructor() { this.reset(); }
  reset() {
    this.base = null; this.anchor = null;
    this.h = [0, 1].map(() => ({ pos: null, R: 0, cues: {}, hist: [], armedT: 0, armed: true, rising: null, seen: false }));
  }
  // baseline: hands up in a guard, standing still
  setBase(frames) {
    const SW = med(frames.map((f) => dist2(f.lm[L.LSH], f.lm[L.RSH])));
    const ratio = [0, 1].map((k) => med(frames.map((f) => fistSize(f, k) / dist2(f.lm[L.LSH], f.lm[L.RSH]))));
    const c = frames.map((f) => headCenter(f));
    this.base = { SW, ratio, center: { x: med(c.map((p) => p.x)), y: med(c.map((p) => p.y)) } };
    this.anchor = { ...this.base.center, SW };
  }
  update(f) {
    const ev = [];
    if (!this.base || !f.lm) { for (const h of this.h) h.seen = false; return ev; }
    const lm = f.lm, w = f.w, s = settings.sens, now = f.t;
    const SW = dist2(lm[L.LSH], lm[L.RSH]);
    // the target area follows you slowly (so you can shift around), but not during a quick dodge
    const hc = headCenter(f), k = 1 / (f.fps ? f.fps * 3 : 90);
    this.anchor.x += (hc.x - this.anchor.x) * k; this.anchor.y += (hc.y - this.anchor.y) * k; this.anchor.SW += (SW - this.anchor.SW) * k;
    for (const k2 of [0, 1]) {
      const H = HAND[k2], h = this.h[k2];
      if (!vis(lm[H.wr], 0.4) || !vis(lm[H.ix], 0.3)) { h.seen = false; h.rising = null; continue; }
      h.seen = true;
      // fist center: between the knuckles, nudged toward the wrist
      const kn = mid(lm[H.pk], lm[H.ix]);
      h.pos = { x: kn.x * 0.75 + lm[H.wr].x * 0.25, y: kn.y * 0.75 + lm[H.wr].y * 0.25 };
      // close/far cues
      const g = fistSize(f, k2) / (SW || 1) / (this.base.ratio[k2] || 1); // fist looks bigger when it's closer to the camera
      const cueSize = clamp01((g - 1.05) / 0.55);
      let cueExt = 0, cueZ = 0;
      if (w) {
        const armLen = dist3(w[H.sh], w[H.el]) + dist3(w[H.el], w[H.wr]) || 0.6;
        const rel = sub3(w[H.wr], w[H.sh]);
        cueExt = clamp01((Math.hypot(rel.x, rel.y, rel.z) / armLen - 0.5) / 0.4); // arm straightening (any direction)
        cueZ = clamp01((-rel.z / armLen - 0.3) / 0.45);                           // hand moving toward the camera
      }
      const R = 0.4 * cueExt + 0.3 * cueZ + 0.3 * cueSize;
      h.R = R; h.cues = { ext: cueExt, z: cueZ, size: cueSize, g };
      // fist speed (meters/second, relative to the shoulder) over the last ~70 ms
      let v = 0;
      const rel = w ? sub3(w[H.wr], w[H.sh]) : null;
      const pv = h.hist.find((x) => now - x.t <= 75);
      if (rel && pv && pv.rel && now - pv.t > 25) v = Math.hypot(rel.x - pv.rel.x, rel.y - pv.rel.y, rel.z - pv.rel.z) / ((now - pv.t) / 1000);
      h.v = v;
      h.hist.push({ t: now, R, pos: h.pos, rel, v }); while (h.hist.length && now - h.hist[0].t > 600) h.hist.shift();
      // punch = R goes from "at the chin" to "full reach" quickly, then we take the moment it peaks
      const lo = 0.32, hi = 0.55 * s;
      if (R < lo) { h.armed = true; h.armedT = now; }
      if (!h.rising && h.armed && R > hi) {
        // must be a quick jump in reach (a punch), not a slow reach out
        const prev = h.hist.find((x) => now - x.t <= 250) || h.hist[0];
        if (now - h.armedT < 450 && R - prev.R >= 0.38) h.rising = { R, pos: h.pos, t: now, t0: now, vmax: 0 };
        h.armed = false;
      }
      if (h.rising) {
        const p = h.rising;
        if (R >= p.R) { p.R = R; p.pos = h.pos; p.t = now; }
        p.vmax = Math.max(p.vmax, ...h.hist.filter((x) => now - x.t <= 300).map((x) => x.v));
        if (R < p.R - 0.07 || now - p.t > 110 || now - p.t0 > 400) {
          // only a fast movement counts as a punch (a slow reach out doesn't)
          if (p.vmax >= 1.5 * s) ev.push({ type: 'punch', hand: k2, pos: p.pos, t: p.t, R: p.R, speed: p.vmax });
          h.rising = null;
        }
      }
    }
    return ev;
  }
  // body-relative coordinates (units of shoulder width, from the head/upper-chest center) <-> landmark space
  toLm(u, v) { const a = this.anchor; return { x: a.x + u * a.SW, y: a.y + v * a.SW }; }
  dist(p, q) { return Math.hypot(p.x - q.x, p.y - q.y) / this.anchor.SW; }
  head(f) { return f && f.lm ? f.lm[L.NOSE] : null; }
}

function fistSize(f, k) {
  const H = HAND[k], lm = f.lm;
  return dist2(lm[H.pk], lm[H.ix]); // knuckle width: grows as the fist nears the camera (wrist-to-knuckle length would shrink when pointing at it)
}
function headCenter(f) { const n = f.lm[L.NOSE], sm = mid(f.lm[L.LSH], f.lm[L.RSH]); return { x: (n.x + sm.x) / 2, y: (n.y + sm.y) / 2 }; }
function med(a) { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] || 0; }
