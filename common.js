// MoveLab shared code: camera, body tracking, drawing, audio, beat clock, hands-free menu.
// Coordinates: every landmark is MIRRORED (the screen acts like a mirror) and in "height units":
//   y: 0 = top of camera image, 1 = bottom.   x: 0..aspect (left..right as you see it on screen).
// World landmarks (f.w) are MediaPipe's 3D estimate in meters, hip-centered, x mirrored, y down, z toward camera = negative.

export const BUILD = 'build 4';
const MP_VER = '0.10.14';
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const MODEL_URL = (m) =>
  `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${m}/float16/1/pose_landmarker_${m}.task`;

export const L = { NOSE: 0, LSH: 11, RSH: 12, LEL: 13, REL: 14, LWR: 15, RWR: 16, LHIP: 23, RHIP: 24, LKN: 25, RKN: 26, LAN: 27, RAN: 28 };
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];

export const settings = {
  get model() { return localStorage.getItem('ml_model') || 'lite'; },
  set model(v) { localStorage.setItem('ml_model', v); },
  get res() { return localStorage.getItem('ml_res') || 'sd'; },
  set res(v) { localStorage.setItem('ml_res', v); },
  get sens() { return parseFloat(localStorage.getItem('ml_sens') || '1'); },
  set sens(v) { localStorage.setItem('ml_sens', String(v)); },
};

// ---------- small math ----------
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 });
export const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const sub3 = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export function angle3(a, b, c) { // angle at b, degrees
  const u = sub3(a, b), v = sub3(c, b);
  const d = (u.x * v.x + u.y * v.y + u.z * v.z) / (Math.hypot(u.x, u.y, u.z) * Math.hypot(v.x, v.y, v.z) + 1e-9);
  return Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
}
export function angle2(a, b, c) { return angle3({ ...a, z: 0 }, { ...b, z: 0 }, { ...c, z: 0 }); }
export const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
export const vis = (p, th = 0.5) => p && p.v >= th;

// ---------- pose tracker ----------
export class PoseTracker {
  constructor({ video, onFrame, onStatus }) {
    this.video = video; this.onFrame = onFrame; this.onStatus = onStatus || (() => {});
    this.fps = 0; this.lastT = 0; this.lastTs = 0; this.running = false;
  }
  async start() {
    const res = settings.res === 'hd' ? { w: 1280, h: 720 } : { w: 640, h: 480 };
    const step = async (name, fn) => { this.stage = name; this.onStatus(name + '…'); try { return await fn(); } catch (e) { throw new Error(`${name} failed: ${e && e.message ? e.message : e}`); } };
    this.stream = await step('Starting camera', () => navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: res.w }, height: { ideal: res.h }, frameRate: { ideal: 30 } },
    }));
    this.video.srcObject = this.stream;
    this.video.muted = true; this.video.playsInline = true;
    await step('Playing camera video', () => this.video.play());
    const track = this.stream.getVideoTracks()[0];
    this.camSettings = track.getSettings ? track.getSettings() : {};
    const { PoseLandmarker, FilesetResolver } = await step('Downloading body tracker library', () => import(`${MP_URL}/vision_bundle.mjs`));
    const files = await step('Loading tracker engine (WebAssembly)', () => FilesetResolver.forVisionTasks(`${MP_URL}/wasm`));
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_URL(settings.model), delegate },
      runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    this.PoseLandmarker = PoseLandmarker; this.files = files; this.opts = opts;
    try { this.landmarker = await step(`Loading ${settings.model} model on GPU`, () => PoseLandmarker.createFromOptions(files, opts('GPU'))); this.delegate = 'GPU'; }
    catch (e) {
      console.warn(e); this.gpuError = e.message;
      this.landmarker = await step(`Loading ${settings.model} model on CPU (GPU said: ${e.message})`, () => PoseLandmarker.createFromOptions(files, opts('CPU'))); this.delegate = 'CPU';
    }
    // run one detection now so a tracking failure shows up here, not silently later
    if (!this.video.videoWidth) await step('Waiting for first camera frame', () => new Promise((r) => this.video.addEventListener('loadeddata', r, { once: true })));
    this.lastTs = performance.now();
    await step(`First tracking pass (${this.delegate})`, async () => this._detect(this.lastTs));
    this.onStatus('');
    this.running = true;
    this._loop();
  }
  _detect(t) {
    try { return this.landmarker.detectForVideo(this.video, t); }
    catch (e) {
      if (this.delegate === 'GPU' && !this.switching) { // GPU tracking broke: switch to CPU once
        this.switching = true; console.warn('GPU detect failed, switching to CPU', e); this.gpuError = e.message;
        this.PoseLandmarker.createFromOptions(this.files, this.opts('CPU')).then((l) => { this.landmarker = l; this.delegate = 'CPU'; this.switching = false; });
      }
      throw e;
    }
  }
  _loop() {
    const v = this.video;
    if (v.requestVideoFrameCallback) {
      const step = (now, meta) => { if (!this.running) return; this._process(meta); v.requestVideoFrameCallback(step); };
      v.requestVideoFrameCallback(step);
    } else {
      let lastVT = -1;
      const step = () => { if (!this.running) return; if (v.currentTime !== lastVT) { lastVT = v.currentTime; this._process(null); } requestAnimationFrame(step); };
      requestAnimationFrame(step);
    }
  }
  _process(meta) {
    const v = this.video;
    if (!v.videoWidth) return;
    let t0 = performance.now();
    if (t0 <= this.lastTs) t0 = this.lastTs + 0.01;
    this.lastTs = t0;
    let r;
    try { r = this._detect(t0); } catch (e) { this.lastError = e.message; return; }
    const t1 = performance.now();
    const inferMs = t1 - t0;
    if (this.lastT) { const dt = t1 - this.lastT; this.fps = this.fps ? this.fps * 0.9 + (1000 / dt) * 0.1 : 1000 / dt; }
    this.lastT = t1;
    const aspect = v.videoWidth / v.videoHeight;
    const f = { t: t1, inferMs, fps: this.fps, aspect, vw: v.videoWidth, vh: v.videoHeight, lm: null, w: null, T: 0,
      frameAge: meta && meta.captureTime ? t1 - meta.captureTime : null };
    if (r.landmarks && r.landmarks[0]) {
      f.lm = r.landmarks[0].map((p) => ({ x: (1 - p.x) * aspect, y: p.y, z: p.z, v: p.visibility ?? 1 }));
      if (r.worldLandmarks && r.worldLandmarks[0]) f.w = r.worldLandmarks[0].map((p) => ({ x: -p.x, y: p.y, z: p.z, v: p.visibility ?? 1 }));
      f.T = dist2(mid(f.lm[L.LSH], f.lm[L.RSH]), mid(f.lm[L.LHIP], f.lm[L.RHIP]));
    }
    this.onFrame(f);
  }
}

// ---------- drawing ----------
// Draw the mirrored camera image into rect (contain-fit). Returns a mapper from landmark coords to canvas pixels.
export function drawCamera(ctx, video, rect, alpha = 1, fit = 'contain') {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) return null;
  const s = fit === 'cover' ? Math.max(rect.w / vw, rect.h / vh) : Math.min(rect.w / vw, rect.h / vh);
  const dw = vw * s, dh = vh * s;
  const ox = rect.x + (rect.w - dw) / 2, oy = rect.y + (rect.h - dh) / 2;
  ctx.save();
  ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
  ctx.globalAlpha = alpha;
  ctx.translate(ox + dw, oy); ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, dw, dh);
  ctx.restore();
  const aspect = vw / vh;
  return { x: ox, y: oy, w: dw, h: dh, map: (p) => ({ x: ox + (p.x / aspect) * dw, y: oy + p.y * dh }) };
}

export function drawSkeleton(ctx, f, cam, color = '#4ef') {
  if (!f || !f.lm || !cam) return;
  ctx.save();
  ctx.lineWidth = Math.max(2, cam.w / 160); ctx.strokeStyle = color; ctx.lineCap = 'round';
  for (const [a, b] of BONES) {
    const pa = f.lm[a], pb = f.lm[b];
    if (!vis(pa, 0.3) || !vis(pb, 0.3)) continue;
    const A = cam.map(pa), B = cam.map(pb);
    ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
  }
  ctx.fillStyle = '#fff';
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    const p = f.lm[i]; if (!vis(p, 0.3)) continue;
    const P = cam.map(p); ctx.beginPath(); ctx.arc(P.x, P.y, Math.max(2.5, cam.w / 110), 0, 7); ctx.fill();
  }
  ctx.restore();
}

// Is the whole body (head to ankles) in view?
export function fullBodyInView(f) {
  if (!f || !f.lm) return false;
  return [L.NOSE, L.LSH, L.RSH, L.LHIP, L.RHIP, L.LAN, L.RAN].every((i) => vis(f.lm[i], 0.5) && f.lm[i].y > 0 && f.lm[i].y < 1);
}

// Average a list of frames into a baseline.
export function averageFrames(frames) {
  const n = frames.length; const lm = [];
  for (let i = 0; i < 33; i++) {
    let x = 0, y = 0, v = 0;
    for (const f of frames) { x += f.lm[i].x; y += f.lm[i].y; v += f.lm[i].v; }
    lm.push({ x: x / n, y: y / n, v: v / n });
  }
  let w = null;
  if (frames.every((f) => f.w)) {
    w = [];
    for (let i = 0; i < 33; i++) {
      let x = 0, y = 0, z = 0;
      for (const f of frames) { x += f.w[i].x; y += f.w[i].y; z += f.w[i].z; }
      w.push({ x: x / n, y: y / n, z: z / n });
    }
  }
  const T = frames.reduce((s, f) => s + f.T, 0) / n;
  return { lm, w, T, smid: mid(lm[L.LSH], lm[L.RSH]), hmid: mid(lm[L.LHIP], lm[L.RHIP]) };
}

// Collects ~1 s of frames after a countdown. Call feed(frame) every frame; returns baseline when done.
export class Calibrator {
  constructor(seconds = 3) { this.seconds = seconds; this.active = false; }
  start(needFullBody = true) { this.active = true; this.t0 = performance.now(); this.frames = []; this.needFull = needFullBody; this.msg = ''; }
  feed(f) {
    if (!this.active) return null;
    const el = (performance.now() - this.t0) / 1000;
    const ok = f.lm && (!this.needFull || fullBodyInView(f));
    if (!ok) { this.t0 = performance.now(); this.frames = []; this.msg = this.needFull ? 'Step back until your whole body (head to feet) is in view' : 'Step into view'; return null; }
    if (el < this.seconds) { this.msg = `Stand still… ${Math.ceil(this.seconds - el)}`; return null; }
    this.frames.push(f); this.msg = 'Hold still…';
    if (this.frames.length >= 20) { this.active = false; this.msg = ''; return averageFrames(this.frames); }
    return null;
  }
}

// ---------- audio ----------
export const audio = {
  ctx: null,
  ensure() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state !== 'running') this.ctx.resume();
    return this.ctx;
  },
  get outLatency() { const c = this.ctx; return c ? (c.outputLatency || 0) + (c.baseLatency || 0) : 0; },
  tone(freq = 880, dur = 0.08, gain = 0.25, when = 0, type = 'sine') {
    const c = this.ensure(); const t = when || c.currentTime;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
  },
  kick(when) {
    const c = this.ensure(); const t = when || c.currentTime;
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
    g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.3);
  },
  noise(when, dur, gain, hp) {
    const c = this.ensure(); const t = when || c.currentTime;
    if (!this._nb) { const b = c.createBuffer(1, c.sampleRate * 0.5, c.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this._nb = b; }
    const s = c.createBufferSource(); s.buffer = this._nb;
    const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(c.destination); s.start(t); s.stop(t + dur + 0.02);
  },
  snare(when) { this.noise(when, 0.18, 0.5, 1500); this.tone(200, 0.08, 0.2, when, 'triangle'); },
  hat(when) { this.noise(when, 0.04, 0.18, 7000); },
  hit() { this.tone(660, 0.06, 0.2); this.tone(990, 0.08, 0.15); },
  miss() { this.tone(140, 0.15, 0.2, 0, 'square'); },
};

// ---------- beat clock ----------
// Schedules drum beats ahead of time. onBeat(index, audioTime) is called when a beat is scheduled.
export class BeatClock {
  constructor({ bpm = 100, onBeat, drums = true }) { this.bpm = bpm; this.onBeat = onBeat; this.drums = drums; this.timer = null; }
  get spb() { return 60 / this.bpm; }
  start(leadIn = 1.0) {
    const c = audio.ensure();
    this.t0 = c.currentTime + leadIn; this.next = 0;
    this.timer = setInterval(() => this._tick(), 25); this._tick();
  }
  stop() { clearInterval(this.timer); this.timer = null; }
  get running() { return !!this.timer; }
  beatTime(i) { return this.t0 + i * this.spb; }
  _tick() {
    const c = audio.ctx;
    while (this.beatTime(this.next) < c.currentTime + 0.15) {
      const t = this.beatTime(this.next);
      if (this.drums) {
        const b = this.next % 4;
        if (b === 0 || b === 2) audio.kick(t); else audio.snare(t);
        audio.hat(t); audio.hat(t + this.spb / 2);
      }
      this.onBeat && this.onBeat(this.next, t);
      this.next++;
    }
  }
}
// Convert a performance.now() timestamp to the audio clock, and to the moment you HEAR a scheduled sound.
export function perfToAudio(tPerf) { const c = audio.ctx; return c.currentTime + (tPerf - performance.now()) / 1000; }

// ---------- hands-free menu ----------
// Raise a hand to chest height or higher: a cursor follows it. Hold the cursor over a [data-dwell] button for ~1 s to press it.
export class HandsFree {
  constructor(dwellMs = 1000) {
    this.dwellMs = dwellMs; this.enabled = true; this.cool = 0;
    this.cursors = [0, 1].map(() => { const d = document.createElement('div'); d.className = 'hf-cursor'; document.body.appendChild(d); return d; });
    this.target = null; this.tStart = 0;
  }
  update(f) {
    const pts = [];
    if (this.enabled && f && f.lm) {
      const sm = mid(f.lm[L.LSH], f.lm[L.RSH]); const T = f.T || 0.2;
      for (const wi of [L.LWR, L.RWR]) {
        const w = f.lm[wi];
        if (!vis(w, 0.5) || w.y > sm.y + 0.5 * T) continue; // hand must be raised to chest height
        const nx = 0.5 + (w.x - sm.x) / (2.4 * T);
        const ny = (w.y - (sm.y - 1.3 * T)) / (1.9 * T);
        pts.push({ x: Math.max(0, Math.min(1, nx)) * innerWidth, y: Math.max(0, Math.min(1, ny)) * innerHeight });
      }
    }
    this.cursors.forEach((c, i) => {
      const p = pts[i];
      c.style.display = p ? 'block' : 'none';
      if (p) c.style.transform = `translate(${p.x - 18}px, ${p.y - 18}px)`;
    });
    let hit = null;
    const now = performance.now();
    if (now > this.cool) {
      for (const p of pts) {
        for (const el of document.querySelectorAll('[data-dwell]')) {
          if (!el.offsetParent || el.disabled) continue;
          const r = el.getBoundingClientRect();
          if (p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom) { hit = el; break; }
        }
        if (hit) break;
      }
    }
    if (hit !== this.target) {
      if (this.target) this.target.style.setProperty('--dwell', '0');
      this.target = hit; this.tStart = now;
    }
    if (this.target) {
      const k = Math.min(1, (now - this.tStart) / this.dwellMs);
      this.target.style.setProperty('--dwell', String(k));
      if (k >= 1) { const el = this.target; el.style.setProperty('--dwell', '0'); this.target = null; this.cool = now + 1200; el.click(); }
    }
  }
}

// ---------- tiny UI helpers ----------
export function fitCanvas(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export async function keepAwake() {
  try { if ('wakeLock' in navigator) { const l = await navigator.wakeLock.request('screen'); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').catch(() => {}); }); return l; } } catch (e) { console.warn('wake lock', e); }
  return null;
}

export function statsText(f, tracker) {
  if (!f) return '';
  const age = f.frameAge != null ? ` · frame age ${f.frameAge.toFixed(0)}ms` : '';
  return `${BUILD} · ${f.fps.toFixed(0)} fps · tracker ${f.inferMs.toFixed(0)}ms${age} · ${(tracker && tracker.delegate) || ''} ${settings.model} · ${f.vw}×${f.vh}`;
}
