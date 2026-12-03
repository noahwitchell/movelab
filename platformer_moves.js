import { L, mid, vis, settings } from './common.js?v=4';

// ---------------- move detection ----------------
export class Moves {
  constructor() { this.reset(); }
  reset() {
    this.base = null; this.hist = []; this.steps = []; this.kneeArmed = [true, true]; this.jumpArmed = true;
    this.duck = false; this.lane = 0; this.climbSw = []; this.leader = null; this.lastClimbSw = 0;
    this.lastAtk = [0, 0]; this.glideSince = 0; this.glide = false; this.running = false; this.climbing = false; this.dbg = {}; this.st = { run: 0, climb: false, duck: false, lane: 0, glide: false };
  }
  setBase(b) {
    this.base = b;
    b.kneeOff = [b.lm[L.LKN].y - b.hmid.y, b.lm[L.RKN].y - b.hmid.y];
    b.ankY = (b.lm[L.LAN].y + b.lm[L.RAN].y) / 2;
  }
  update(f) {
    const ev = [];
    if (!f.lm || !this.base) return ev;
    const b = this.base, T = b.T, s = settings.sens, now = f.t, lm = f.lm;
    this.hist.push({ t: now, lm }); while (this.hist.length && now - this.hist[0].t > 1500) this.hist.shift();
    const sm = mid(lm[L.LSH], lm[L.RSH]), hm = mid(lm[L.LHIP], lm[L.RHIP]);
    const d = this.dbg;

    // JUMP: hips and feet both rise above standing height
    const rise = (b.hmid.y - hm.y) / T;
    const ankOk = vis(lm[L.LAN]) && vis(lm[L.RAN]);
    const ankRise = ankOk ? (b.ankY - (lm[L.LAN].y + lm[L.RAN].y) / 2) / T : rise;
    if (this.jumpArmed && rise > 0.22 * s && ankRise > 0.12 * s) { ev.push('jump'); this.jumpArmed = false; }
    if (!this.jumpArmed && rise < 0.08) this.jumpArmed = true;
    d.rise = rise;

    // DUCK: shoulders drop well below standing height
    const drop = (sm.y - b.smid.y) / T;
    if (!this.duck && drop > 0.35 * s) { this.duck = true; ev.push('duck'); }
    else if (this.duck && drop < 0.2 * s) this.duck = false;
    d.drop = drop;

    // RUN: knees take turns lifting (relative to the hips, so jumps and squats don't count)
    const lifts = [L.LKN, L.RKN].map((ki, i) => vis(lm[ki], 0.4) ? (b.kneeOff[i] - (lm[ki].y - hm.y)) / T : 0);
    for (const i of [0, 1]) {
      const o = 1 - i;
      if (this.kneeArmed[i] && lifts[i] > 0.12 * s && lifts[o] < 0.08 * s) { this.kneeArmed[i] = false; this.steps.push(now); ev.push('step'); }
      if (!this.kneeArmed[i] && lifts[i] < 0.05 * s) this.kneeArmed[i] = true;
    }
    while (this.steps.length && now - this.steps[0] > 2000) this.steps.shift();
    const n = this.steps.length;
    const cadence = n >= 3 ? Math.min(6, (n - 1) / Math.max(0.2, (this.steps[n - 1] - this.steps[0]) / 1000)) : 0;
    const runningRaw = n >= 3 && now - this.steps[n - 1] < 700;
    d.lift = lifts;

    // CLIMB: hands take turns reaching above the head
    const up = [L.LWR, L.RWR].map((wi) => vis(lm[wi], 0.5) ? (b.smid.y - lm[wi].y) / T : -9);
    const thr = 0.7 * s;
    let leader = null;
    if (up[0] > thr && up[0] - up[1] > 0.3) leader = 0; else if (up[1] > thr && up[1] - up[0] > 0.3) leader = 1;
    if (leader !== null && leader !== this.leader) {
      if (this.leader !== null) { this.climbSw.push(now); this.lastClimbSw = now; ev.push('rung'); }
      this.leader = leader;
    }
    if (up[0] < 0.2 && up[1] < 0.2) this.leader = null;
    while (this.climbSw.length && now - this.climbSw[0] > 2000) this.climbSw.shift();
    const climbing = this.climbSw.length >= 1 && now - this.climbSw[this.climbSw.length - 1] < 1100;
    if (climbing && !this.climbing) ev.push('climb');
    this.climbing = climbing;
    d.up = up;

    const running = runningRaw && !climbing;
    if (running && !this.running) ev.push('run');
    this.running = running;

    // LEFT / RIGHT: lean or step (shoulder center moves sideways from where you calibrated)
    const dx = (sm.x - b.smid.x) / T;
    const prevLane = this.lane;
    if (dx > 0.45 * s) this.lane = 1; else if (dx < -0.45 * s) this.lane = -1; else if (Math.abs(dx) < 0.25 * s) this.lane = 0;
    if (this.lane !== prevLane) ev.push(this.lane > 0 ? 'right' : this.lane < 0 ? 'left' : 'center');
    d.dx = dx;

    // CHOP / SWING: fast wrist movement (speed measured over the last ~120 ms, in torso-lengths per second)
    const past = this.hist.find((h) => now - h.t <= 120);
    d.v = d.v || [[0, 0], [0, 0]];
    if (past && now - past.t > 40) {
      const dt = (now - past.t) / 1000;
      [L.LWR, L.RWR].forEach((wi, k) => {
        const p = lm[wi], q = past.lm[wi];
        if (!vis(p, 0.5) || !vis(q, 0.5)) return;
        const vx = (p.x - q.x) / dt / T, vy = (p.y - q.y) / dt / T;
        d.v[k] = [vx, vy];
        if (now - this.lastAtk[k] < 450 || now - this.lastClimbSw < 900 || this.running) return;
        const wasHigh = this.hist.some((h) => now - h.t < 350 && h.lm[wi].y < mid(h.lm[L.LSH], h.lm[L.RSH]).y);
        if (vy > 4.5 * s && vy > 1.5 * Math.abs(vx) && wasHigh) { ev.push('chop'); this.lastAtk[k] = now; }
        else if (Math.abs(vx) > 5 * s && Math.abs(vx) > 1.5 * Math.abs(vy) && p.y < hm.y + 0.2 * T && p.y > sm.y - 0.7 * T) { ev.push('swing'); this.lastAtk[k] = now; }
      });
    }

    // GLIDE: both arms straight out to the sides at shoulder height
    const wl = lm[L.LWR], wr = lm[L.RWR];
    const out = vis(wl) && vis(wr) && Math.abs(wl.x - sm.x) > 1.1 * T && Math.abs(wr.x - sm.x) > 1.1 * T &&
      (wl.x - sm.x) * (wr.x - sm.x) < 0 && Math.abs(wl.y - sm.y) < 0.4 * T && Math.abs(wr.y - sm.y) < 0.4 * T;
    if (out) { if (!this.glideSince) this.glideSince = now; } else this.glideSince = 0;
    const glideNow = !!this.glideSince && now - this.glideSince > 150;
    if (glideNow && !this.glide) ev.push('glide');
    this.glide = glideNow;

    this.st = { run: running ? cadence : 0, climb: climbing, duck: this.duck, lane: this.lane, glide: this.glide };
    return ev;
  }
}
