// Treadfire's sound: every effect, the bed and the music are synthesized with
// Web Audio (one recipe per sound; no audio files). The context starts on the
// first user gesture (`unlock()`); before that, and wherever Web Audio is
// missing, every method is a silent no-op.
//
// Mix: the effects, UI and bed buses (the effects slider) and the music bus
// feed a master gain, then the master chain: a −6 dB pre-gain, a
// DynamicsCompressor as a limiter (threshold −10, knee 0, ratio 20, attack
// 1 ms, release 200 ms; its automatic makeup of about +5.7 dB is what the
// pre-gain offsets), and a gentle tanh WaveShaper as the true ceiling. An
// AnalyserNode after the shaper reports the last second's peak.
import { Music } from './music.js';

const db = d => 10 ** (d / 20);
const toDb = a => (a > 1e-5 ? 20 * Math.log10(a) : -100);
const clamp01 = v => Math.min(1, Math.max(0, +v || 0));
const rand = (a, b) => a + Math.random() * (b - a);

// Voice caps per category; the farthest (or else the oldest) voice is stolen.
const CAPS = { whistle: 4, boom: 6, engine: 6, fireRemote: 6, fx: 8, ui: 8 };
const BUSES = ['master', 'effects', 'music'];
const PANNER = { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 10, rolloffFactor: 1, maxDistance: 10000 };

// ---- Shared pieces (work on any BaseAudioContext, so recipes render offline) --

// White and pink noise, 2 s each, made once per context and shared.
const NOISE = new WeakMap();
export function noiseFor(ctx) {
  let n = NOISE.get(ctx);
  if (n) return n;
  const len = Math.floor(ctx.sampleRate * 2);
  const white = ctx.createBuffer(1, len, ctx.sampleRate);
  const pink = ctx.createBuffer(1, len, ctx.sampleRate);
  const w = white.getChannelData(0), p = pink.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < len; i++) {
    const x = Math.random() * 2 - 1;
    w[i] = x;
    // Paul Kellet's pink filter
    b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759;
    b2 = 0.969 * b2 + x * 0.153852; b3 = 0.8665 * b3 + x * 0.3104856;
    b4 = 0.55 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.016898;
    p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11;
    b6 = x * 0.115926;
  }
  n = { white, pink };
  NOISE.set(ctx, n);
  return n;
}

// The master chain. Returns its input (the master gain) and the analyser.
export function buildChain(ctx, dest = ctx.destination) {
  const master = ctx.createGain();
  const pre = ctx.createGain();
  pre.gain.value = db(-6);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.knee.value = 0;
  comp.ratio.value = 20;
  comp.attack.value = 0.001;
  comp.release.value = 0.2;
  // the shaper sees half the level, so its curve covers inputs up to ±2
  const into = ctx.createGain();
  into.gain.value = 0.5;
  const shaper = ctx.createWaveShaper();
  const N = 2048, C = 0.98, curve = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * 4 - 2;
    curve[i] = C * Math.tanh(x / C);
  }
  shaper.curve = curve;
  shaper.oversample = '2x';
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 8192;
  master.connect(pre).connect(comp).connect(into).connect(shaper).connect(analyser).connect(dest);
  return { master, analyser };
}

// A recipe's toolbox: builds nodes into `out`, scales frequencies by the pitch
// and records every node so the voice can be disconnected when it ends.
class Kit {
  constructor(ctx, noise, out, pitch) {
    this.ctx = ctx;
    this.nz = noise;
    this.out = out;
    this.p = pitch;
    this.nodes = [];
    this.srcs = [];
  }

  keep(n) { this.nodes.push(n); return n; }
  src(s) { this.srcs.push(s); this.nodes.push(s); return s; }
  gain(v = 1, to = this.out) {
    const g = this.keep(this.ctx.createGain());
    g.gain.value = v;
    g.connect(to);
    return g;
  }

  filter(type, f, q = 0.7, to = this.out) {
    const b = this.keep(this.ctx.createBiquadFilter());
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    b.connect(to);
    return b;
  }

  // A soft-clipping drive (the crunch in explosions).
  drive(amount, to = this.out) {
    const s = this.keep(this.ctx.createWaveShaper());
    const N = 1024, c = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const x = (i / (N - 1)) * 2 - 1;
      c[i] = Math.tanh(x * amount) / Math.tanh(amount);
    }
    s.curve = c;
    s.connect(to);
    return s;
  }

  // An envelope on a gain param: linear attack to peak, exponential decay.
  env(param, t, peak, a, d) {
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + a);
    param.exponentialRampToValueAtTime(0.0001, t + a + d);
    return t + a + d;
  }

  // An oscillator note: frequency f (to f1 over `glide` s, exponentially).
  tone({ t, type = 'sine', f, f1, glide, a = 0.002, d = 0.2, peak = 1, to = this.out, detune = 0 }) {
    const o = this.src(this.ctx.createOscillator());
    o.type = type;
    o.frequency.setValueAtTime(f * this.p, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1 * this.p, t + (glide ?? a + d));
    o.detune.value = detune;
    const g = this.gain(0, to);
    const end = this.env(g.gain, t, peak, a, d);
    o.connect(g);
    o.start(t);
    o.stop(end + 0.02);
    return { o, g };
  }

  // A filtered noise burst; the filter sweeps f -> f1 over `sweep` s.
  noise({ t, kind = 'white', type = 'lowpass', f = 2000, f1, sweep, q = 0.7, a = 0.002, d = 0.2, peak = 1, to = this.out }) {
    const buf = this.nz[kind];
    const s = this.src(this.ctx.createBufferSource());
    s.buffer = buf;
    s.loop = true;
    const g = this.gain(0, to);
    const b = this.filter(type, f * this.p, q, g);
    if (f1) b.frequency.exponentialRampToValueAtTime(f1 * this.p, t + (sweep ?? a + d));
    const end = this.env(g.gain, t, peak, a, d);
    s.connect(b);
    s.start(t, Math.random() * (buf.duration - 0.5));
    s.stop(end + 0.02);
    return { s, b, g };
  }

  // A struck bell / chime: a few inharmonic partials, the higher ones shorter.
  bell(t, f, d, peak, to = this.out) {
    const parts = [[1, 1, 1], [2, 0.45, 0.6], [2.76, 0.28, 0.4], [5.4, 0.12, 0.25]];
    for (const [m, a, dd] of parts) this.tone({ t, f: f * m, a: 0.002, d: d * dd, peak: peak * a, to });
  }

  // A brass stab: detuned saws through a low-pass whose cutoff swells then settles.
  brass(t, f, d, peak, to = this.out) {
    const g = this.gain(0, to);
    const lp = this.filter('lowpass', f * this.p * 1.2, 1.2, g);
    const fp = lp.frequency;
    fp.setValueAtTime(f * this.p * 1.2, t);
    fp.linearRampToValueAtTime(f * this.p * 7, t + 0.04);
    fp.exponentialRampToValueAtTime(f * this.p * 3, t + 0.04 + Math.min(0.3, d));
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.025);
    g.gain.setTargetAtTime(peak * 0.7, t + 0.025, 0.08);
    g.gain.setValueAtTime(peak * 0.7, t + d);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.18);
    for (const dt of [-7, 7]) {
      const o = this.src(this.ctx.createOscillator());
      o.type = 'sawtooth';
      o.frequency.value = f * this.p;
      o.detune.value = dt;
      o.connect(lp);
      o.start(t);
      o.stop(t + d + 0.22);
    }
  }
}

// ---- Recipes ------------------------------------------------------------------
// Each recipe builds one sound at time k.t0 into k.out. `lvl` (dB) trims the
// recipe to its place in the mix; the targets are the design's (a near
// explosion peaks about −12 dBFS after the chain, a fire thump −15, UI −20).

function thump(k, t, bright = 1) {
  // the body: a sine dropping fast, and a sub under it
  k.tone({ t, f: 150, f1: 44, glide: 0.16, a: 0.002, d: 0.34, peak: 0.9 });
  k.tone({ t, f: 72, f1: 36, glide: 0.3, a: 0.004, d: 0.42, peak: 0.55 });
  // the blast: low-passed pink noise closing down
  k.noise({ t, kind: 'pink', f: 1800 * bright, f1: 260, sweep: 0.22, a: 0.002, d: 0.28, peak: 0.9 });
  // the crack on the attack
  k.noise({ t, type: 'highpass', f: 2600, a: 0.0008, d: 0.03, peak: 0.35 * bright });
}

function explosion(k, t, size = 1) {
  const s = size;
  // the punch
  k.tone({ t, f: 110, f1: 28, glide: 0.5 * s, a: 0.003, d: 0.7 * s, peak: 0.9 });
  k.tone({ t, f: 58, f1: 24, glide: 0.8 * s, a: 0.006, d: 0.9 * s, peak: 0.6 });
  // the crunch: driven noise through a closing low-pass
  const crunch = k.filter('lowpass', 4200, 0.9);
  crunch.frequency.setValueAtTime(4200, t);
  crunch.frequency.exponentialRampToValueAtTime(260, t + 0.9 * s);
  const dr = k.drive(4, crunch);
  k.noise({ t, kind: 'white', type: 'lowpass', f: 7000, a: 0.002, d: 0.55 * s, peak: 0.85, to: dr });
  // the rumbling tail
  k.noise({ t: t + 0.02, kind: 'pink', f: 700, f1: 160, sweep: 1.8 * s, a: 0.04, d: 1.7 * s, peak: 0.55 });
  // debris crackle: a few short bright grains
  const n = Math.round(6 * s);
  for (let i = 0; i < n; i++) {
    const tt = t + 0.06 + Math.random() * 0.5 * s;
    k.noise({ t: tt, type: 'bandpass', f: rand(1800, 5200), q: 3, a: 0.001, d: rand(0.015, 0.04), peak: rand(0.15, 0.35) });
  }
}

// A struck metal plate: inharmonic partials.
function clang(k, t, f, d, peak) {
  for (const [m, a] of [[1, 1], [1.57, 0.7], [2.62, 0.5], [4.1, 0.3]]) {
    k.tone({ t, f: f * m, a: 0.001, d: d * (1.2 - m * 0.15), peak: peak * a });
  }
}

const notes = (k, t, list, fn) => { for (const [dt, ...args] of list) fn(k, t + dt, ...args); };
const beep = (k, t, f, d, peak, type = 'triangle') => k.tone({ t, type, f, a: 0.004, d, peak });
const blip = (k, t, f, f1, d, peak, type = 'square') => {
  const lp = k.filter('lowpass', 2400, 0.7);
  k.tone({ t, type, f, f1: f1 || undefined, glide: d, a: 0.003, d, peak, to: lp });
};
const thud = (k, t, peak = 1) => {
  k.tone({ t, f: 110, f1: 40, glide: 0.16, a: 0.002, d: 0.24, peak });
  k.noise({ t, kind: 'pink', f: 500, a: 0.002, d: 0.14, peak: peak * 0.7 });
};
const whoosh = (k, t, f, f1, d, peak) => {
  k.noise({ t, kind: 'pink', type: 'bandpass', f, f1, sweep: d, q: 1.4, a: d * 0.55, d: d * 0.6, peak });
};
const brass = (k, t, f, d, p, to) => k.brass(t, f, d, p, to);
const bell = (k, t, f, d, p, to) => k.bell(t, f, d, p, to);

// D Phrygian dominant / D major notes used by the cues
const N = { D3: 146.83, F3: 174.61, D4: 293.66, Eb4: 311.13, F4: 349.23, Fs4: 369.99, G4: 392, A4: 440,
  D5: 587.33, A5: 880, D6: 1174.66, Fs6: 1479.98, A6: 1760 };

export const RECIPES = {
  fire: { cat: 'fx', lvl: -16.8, rp: 0.06, fn: k => thump(k, k.t0, 1) },
  fireRemote: { cat: 'fireRemote', lvl: -17.3, rp: 0.08, fn: k => thump(k, k.t0, 0.75) },
  twin: { cat: 'fx', lvl: -17.4, rp: 0.05, fn: k => {
    thump(k, k.t0, 1);
    const p = k.p;
    k.p = p * 1.06;
    thump(k, k.t0 + 0.04, 1);
    k.p = p;
  } },
  ricochet: { cat: 'fx', lvl: -17.9, rp: 0.1, fn: k => {
    const t = k.t0;
    k.tone({ t, f: 3400, f1: 1500, glide: 0.32, a: 0.001, d: 0.36, peak: 0.6 });
    k.tone({ t, f: 5000, f1: 2300, glide: 0.3, a: 0.001, d: 0.22, peak: 0.25 });
    k.noise({ t, type: 'bandpass', f: 4000, q: 2, a: 0.001, d: 0.03, peak: 0.6 });
  } },
  boomNear: { cat: 'boom', lvl: -18.5, rp: 0.06, duck: true, fn: k => explosion(k, k.t0, 1) },
  boomFar: { cat: 'boom', lvl: -12, rp: 0.08, fn: (k, o) => {
    // far: a lower, softer boom through a low-pass that closes with distance
    const d = o.dist ?? 60;
    const lp = k.filter('lowpass', Math.max(350, Math.min(1600, 1600 * 40 / d)), 0.7);
    k.tone({ t: k.t0, f: 80, f1: 26, glide: 0.6, a: 0.01, d: 0.9, peak: 0.9, to: lp });
    k.noise({ t: k.t0, kind: 'pink', f: 1400, f1: 200, sweep: 1.6, a: 0.03, d: 1.6, peak: 0.9, to: lp });
  } },
  reload: { cat: 'fx', lvl: -16.6, fn: k => {
    const t = k.t0;
    k.noise({ t, type: 'bandpass', f: 3200, q: 3, a: 0.001, d: 0.012, peak: 0.6 });
    k.tone({ t: t + 0.07, type: 'triangle', f: 1250, a: 0.001, d: 0.05, peak: 0.4 });
    k.noise({ t: t + 0.07, type: 'bandpass', f: 2200, q: 3, a: 0.001, d: 0.02, peak: 0.6 });
  } },
  arcUp: { cat: 'fx', lvl: -15.2, fn: k => notes(k, k.t0, [[0, 587, 0.07, 0.5], [0.08, 880, 0.12, 0.5]], beep) },
  arcDown: { cat: 'fx', lvl: -15.2, fn: k => notes(k, k.t0, [[0, 880, 0.07, 0.5], [0.08, 587, 0.12, 0.5]], beep) },
  hitTick: { cat: 'fx', lvl: -16.2, fn: k => {
    k.tone({ t: k.t0, f: 1900, a: 0.001, d: 0.05, peak: 0.7 });
    k.tone({ t: k.t0, type: 'triangle', f: 3800, a: 0.001, d: 0.025, peak: 0.25 });
  } },
  clank: { cat: 'fx', lvl: -18, fn: k => {
    const t = k.t0;
    clang(k, t, 330, 0.45, 0.4);
    k.noise({ t, type: 'bandpass', f: 2200, q: 1.5, a: 0.001, d: 0.06, peak: 0.7 });
    k.tone({ t, f: 140, f1: 70, glide: 0.1, a: 0.001, d: 0.14, peak: 0.6 });
  } },
  killDing: { cat: 'fx', lvl: -14.9, fn: k => {
    const t = k.t0;
    k.bell(t, 1318.5, 0.5, 0.45);
    k.bell(t + 0.085, 1975.5, 0.9, 0.5);
    k.tone({ t: t + 0.085, type: 'triangle', f: 3951, a: 0.002, d: 0.3, peak: 0.08 });
  } },
  lobSting: { cat: 'fx', lvl: -13.9, fn: k => {
    const t = k.t0;
    // a falling whistle into a bright two-note brass stab
    k.tone({ t, f: 2400, f1: 700, glide: 0.34, a: 0.03, d: 0.33, peak: 0.35 });
    notes(k, t + 0.36, [[0, N.D5, 0.1, 0.4], [0, N.A4, 0.1, 0.3], [0.16, N.A5, 0.42, 0.4], [0.16, N.D5, 0.42, 0.3]], brass);
  } },
  hurt: { cat: 'fx', lvl: -18.9, rp: 0.05, fn: k => {
    const t = k.t0;
    thud(k, t, 0.8);
    const lp = k.filter('lowpass', 900, 1);
    const dr = k.drive(3, lp);
    k.tone({ t, type: 'square', f: 150, f1: 70, glide: 0.22, a: 0.003, d: 0.24, peak: 0.5, to: dr });
  } },
  shieldAbsorb: { cat: 'fx', lvl: -16.6, rp: 0.05, fn: k => {
    const t = k.t0;
    // a short FM "bwong"
    const m = k.src(k.ctx.createOscillator()), mg = k.keep(k.ctx.createGain());
    m.frequency.value = 330 * k.p;
    mg.gain.setValueAtTime(500 * k.p, t);
    mg.gain.exponentialRampToValueAtTime(10, t + 0.35);
    const c = k.tone({ t, f: 660, f1: 990, glide: 0.3, a: 0.002, d: 0.36, peak: 0.6 });
    m.connect(mg).connect(c.o.frequency);
    m.start(t);
    m.stop(t + 0.4);
    k.noise({ t, type: 'highpass', f: 3000, a: 0.001, d: 0.08, peak: 0.3 });
  } },
  shieldBreak: { cat: 'fx', lvl: -17, fn: k => {
    const t = k.t0;
    k.noise({ t, type: 'highpass', f: 2500, f1: 5000, sweep: 0.4, a: 0.001, d: 0.45, peak: 0.6 });
    for (let i = 0; i < 7; i++) {
      k.tone({ t: t + Math.random() * 0.25, f: rand(2500, 6000), a: 0.001, d: rand(0.05, 0.15), peak: 0.18 });
    }
    const lp = k.filter('lowpass', 2000, 2);
    k.tone({ t, type: 'sawtooth', f: 1100, f1: 260, glide: 0.45, a: 0.002, d: 0.45, peak: 0.45, to: lp });
  } },
  deathBig: { cat: 'boom', lvl: -17.8, rp: 0.04, duck: true, fn: k => {
    const t = k.t0;
    explosion(k, t, 1.4);
    k.tone({ t, f: 70, f1: 22, glide: 1.2, a: 0.01, d: 1.3, peak: 0.6 });
    clang(k, t + 0.12, 210, 0.7, 0.25);
    clang(k, t + 0.33, 290, 0.5, 0.18);
  } },
  death: { cat: 'boom', lvl: -19.3, rp: 0.06, fn: k => {
    explosion(k, k.t0, 1.15);
    clang(k, k.t0 + 0.1, 240, 0.5, 0.2);
  } },
  respawn: { cat: 'fx', lvl: -8.8, fn: k => {
    whoosh(k, k.t0, 300, 3200, 0.6, 0.8);
    k.tone({ t: k.t0, type: 'triangle', f: 220, f1: 880, glide: 0.6, a: 0.3, d: 0.4, peak: 0.25 });
  } },
  shieldOn: { cat: 'fx', lvl: -15.6, fn: k => {
    k.tone({ t: k.t0, type: 'triangle', f: 400, f1: 950, glide: 0.35, a: 0.05, d: 0.4, peak: 0.45 });
    k.tone({ t: k.t0, f: 800, f1: 1900, glide: 0.35, a: 0.05, d: 0.35, peak: 0.2, detune: 12 });
  } },
  shieldOff: { cat: 'fx', lvl: -14.5, fn: k => {
    k.tone({ t: k.t0, type: 'triangle', f: 950, f1: 380, glide: 0.3, a: 0.02, d: 0.32, peak: 0.45 });
  } },
  bump: { cat: 'fx', lvl: -16.6, rp: 0.08, fn: k => {
    const t = k.t0;
    k.tone({ t, f: 140, f1: 58, glide: 0.12, a: 0.001, d: 0.16, peak: 0.8 });
    k.noise({ t, kind: 'pink', f: 600, a: 0.001, d: 0.09, peak: 0.6 });
    clang(k, t, 420, 0.15, 0.12);
  } },
  hop: { cat: 'fx', lvl: -14.2, rp: 0.05, fn: k => {
    k.noise({ t: k.t0, type: 'bandpass', f: 700, f1: 1600, sweep: 0.35, q: 0.8, a: 0.03, d: 0.4, peak: 0.8 });
    k.tone({ t: k.t0, f: 90, f1: 60, glide: 0.4, a: 0.01, d: 0.4, peak: 0.5 });
  } },
  land: { cat: 'fx', lvl: -17.4, rp: 0.06, fn: k => thud(k, k.t0, 1) },
  nitro: { cat: 'fx', lvl: -5.9, fn: k => {
    // a whoosh and a rising whine
    whoosh(k, k.t0, 500, 2600, 0.5, 0.7);
    const bp = k.filter('bandpass', 1400, 2);
    k.tone({ t: k.t0, type: 'sawtooth', f: 300, f1: 1300, glide: 0.8, a: 0.2, d: 0.6, peak: 0.35, to: bp });
  } },
  crate: { cat: 'fx', lvl: -11.6, fn: k => {
    // a pop, then a 3-note arpeggio
    k.tone({ t: k.t0, f: 300, f1: 1000, glide: 0.04, a: 0.001, d: 0.06, peak: 0.6 });
    notes(k, k.t0 + 0.05, [[0, N.D6, 0.4, 0.3], [0.07, N.Fs6, 0.4, 0.3], [0.14, N.A6, 0.7, 0.32]], bell);
  } },
  repair: { cat: 'fx', lvl: -11.8, fn: k => {
    for (let i = 0; i < 9; i++) {
      k.tone({ t: k.t0 + i * 0.06 + Math.random() * 0.02, f: rand(1800, 4200), a: 0.002, d: 0.12, peak: 0.25 });
    }
    k.tone({ t: k.t0, type: 'triangle', f: 440, f1: 880, glide: 0.5, a: 0.1, d: 0.5, peak: 0.3 });
  } },
  modTick: { cat: 'fx', lvl: -16.8, fn: k => blip(k, k.t0, 1000, 0, 0.04, 0.5) },
  modEnd: { cat: 'fx', lvl: -16, fn: k => blip(k, k.t0, 880, 300, 0.28, 0.5) },
  beaconTookTheirs: { cat: 'fx', lvl: -13.2, fn: k => {
    // a rising 3-note horn
    notes(k, k.t0, [[0, N.D4, 0.11, 0.4], [0.13, N.Fs4, 0.11, 0.4], [0.26, N.A4, 0.4, 0.45]], brass);
  } },
  beaconTookOurs: { cat: 'fx', lvl: -10.3, fn: k => {
    // a falling klaxon
    const lp = k.filter('lowpass', 1800, 1);
    for (let i = 0; i < 3; i++) {
      const t = k.t0 + i * 0.24, drop = 1 - i * 0.08;
      k.tone({ t, type: 'square', f: 620 * drop, f1: 470 * drop, glide: 0.2, a: 0.005, d: 0.2, peak: 0.4, to: lp });
    }
  } },
  beaconDropTheirs: { cat: 'fx', lvl: -15.7, fn: k => { thud(k, k.t0, 0.8); blip(k, k.t0 + 0.06, 440, 880, 0.25, 0.4, 'triangle'); } },
  beaconDropOurs: { cat: 'fx', lvl: -15.8, fn: k => { thud(k, k.t0, 0.8); blip(k, k.t0 + 0.06, 660, 330, 0.25, 0.4, 'triangle'); } },
  beaconHomeOurs: { cat: 'fx', lvl: -14, fn: k => notes(k, k.t0, [[0, N.D6, 0.7, 0.4], [0.1, N.A6, 0.9, 0.4]], bell) },
  beaconHomeTheirs: { cat: 'fx', lvl: -15.2, fn: k => {
    const lp = k.filter('lowpass', 900, 0.7);
    notes(k, k.t0, [[0, N.A4, 0.6, 0.5, lp], [0.12, N.D4, 0.8, 0.5, lp]], bell);
  } },
  capOurs: { cat: 'fx', lvl: -14.7, fn: k => {
    // a major fanfare
    notes(k, k.t0, [[0, N.D4, 0.1, 0.35], [0.12, N.D4, 0.1, 0.35], [0.24, N.Fs4, 0.1, 0.35],
      [0.36, N.A4, 0.7, 0.3], [0.36, N.D5, 0.7, 0.3], [0.36, N.Fs4, 0.7, 0.25]], brass);
    k.noise({ t: k.t0 + 0.36, type: 'highpass', f: 6000, a: 0.002, d: 0.6, peak: 0.12 });
  } },
  capTheirs: { cat: 'fx', lvl: -15.2, fn: k => {
    // a falling minor phrase
    const lp = k.filter('lowpass', 1200, 0.7);
    notes(k, k.t0, [[0, N.A4, 0.2, 0.4, lp], [0.24, N.F4, 0.2, 0.4, lp], [0.48, N.D4, 0.7, 0.4, lp],
      [0.48, N.F3, 0.7, 0.3, lp]], brass);
  } },
  count: { cat: 'fx', lvl: -13.1, fn: k => beep(k, k.t0, 660, 0.14, 0.6) },
  go: { cat: 'fx', lvl: -13.4, fn: k => {
    beep(k, k.t0, 1320, 0.4, 0.5);
    beep(k, k.t0, 880, 0.4, 0.3);
    k.brass(k.t0, N.D5, 0.25, 0.25);
  } },
  last30: { cat: 'fx', lvl: -13.1, fn: k => { beep(k, k.t0, 880, 0.1, 0.6, 'square'); beep(k, k.t0 + 0.18, 880, 0.14, 0.6, 'square'); } },
  roundWon: { cat: 'fx', lvl: -15.8, fn: k => {
    notes(k, k.t0, [[0, N.D4, 0.12, 0.3], [0.14, N.Fs4, 0.12, 0.3], [0.28, N.A4, 0.12, 0.3],
      [0.42, N.D5, 1.1, 0.3], [0.42, N.A4, 1.1, 0.25], [0.42, N.Fs4, 1.1, 0.25]], brass);
    k.tone({ t: k.t0 + 0.42, f: 150, f1: 45, glide: 0.15, a: 0.002, d: 0.4, peak: 0.5 });
    k.noise({ t: k.t0 + 0.42, type: 'highpass', f: 6000, a: 0.002, d: 0.9, peak: 0.12 });
  } },
  roundLost: { cat: 'fx', lvl: -15.3, fn: k => {
    const lp = k.filter('lowpass', 1400, 0.7);
    notes(k, k.t0, [[0, N.A4, 0.22, 0.35, lp], [0.26, N.G4, 0.22, 0.35, lp], [0.52, N.Fs4, 0.22, 0.35, lp],
      [0.78, N.Eb4, 0.3, 0.35, lp], [1.1, N.D4, 1.0, 0.4, lp], [1.1, N.D3, 1.0, 0.3, lp]], brass);
  } },
  click: { cat: 'ui', bus: 'ui', lvl: -16.8, fn: k => {
    k.tone({ t: k.t0, f: 1250, f1: 900, glide: 0.03, a: 0.001, d: 0.03, peak: 0.6 });
    k.noise({ t: k.t0, type: 'highpass', f: 4000, a: 0.0005, d: 0.008, peak: 0.3 });
  } },
  chat: { cat: 'ui', bus: 'ui', lvl: -15.6, fn: k => {
    beep(k, k.t0, 880, 0.05, 0.5, 'sine');
    beep(k, k.t0 + 0.06, 1320, 0.08, 0.5, 'sine');
  } },
  error: { cat: 'ui', bus: 'ui', lvl: -16.3, fn: k => {
    const lp = k.filter('lowpass', 1500, 0.7);
    for (const dt of [0, 0.16]) {
      k.tone({ t: k.t0 + dt, type: 'square', f: 110, a: 0.004, d: 0.12, peak: 0.4, to: lp });
      k.tone({ t: k.t0 + dt, type: 'sawtooth', f: 116, a: 0.004, d: 0.12, peak: 0.3, to: lp });
    }
  } },
};

// ---- Bed, loop and music levels (dB) ----------------------------------------
const LV = {
  engine: -31, rattle: -34, remote: -26, whistle: -19, heart: -16, wind: -30, music: -12, pulse: -12,
};

const storage = {
  get(k) { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; } },
  set(k, v) { try { globalThis.localStorage?.setItem(k, String(v)); } catch { /* private mode */ } },
};

function setPos(node, x, y, z) {
  if (node.positionX) {
    node.positionX.value = x; node.positionY.value = y; node.positionZ.value = z;
  } else node.setPosition(x, y, z);
}

// Runs a recipe-style builder into `out` and disconnects everything once all
// its sources end. Returns the Kit (its srcs/nodes) for voice bookkeeping.
function spawn(ctx, noise, out, pitch, t0, fn, o, extra, onDone) {
  const k = new Kit(ctx, noise, out, pitch);
  k.t0 = t0;
  fn(k, o);
  const nodes = k.nodes.concat(extra);
  let left = k.srcs.length;
  const done = () => {
    if (--left > 0) return;
    for (const n of nodes) { try { n.disconnect(); } catch { /* gone */ } }
    onDone?.();
  };
  for (const s of k.srcs) s.onended = done;
  if (!left) done();
  return k;
}

function lub(k) {
  const t = k.t0;
  k.tone({ t, f: 70, f1: 42, glide: 0.12, a: 0.006, d: 0.16, peak: 1 });
  k.noise({ t, kind: 'pink', f: 160, a: 0.006, d: 0.08, peak: 0.6 });
  k.tone({ t: t + 0.17, f: 60, f1: 38, glide: 0.12, a: 0.006, d: 0.15, peak: 0.7 });
}

export class Sound {
  constructor() {
    this.ctx = null;
    this.dead = false;
    this.vol = {};
    for (const b of BUSES) {
      const v = storage.get(`tf.vol.${b}`);
      this.vol[b] = v === null || Number.isNaN(+v) ? 1 : clamp01(v);
    }
    this._muted = storage.get('tf.mute') === '1';
    this.lis = { x: 0, y: 0, z: 0, yaw: 0 };
    this.voices = Object.fromEntries(Object.keys(CAPS).map(c => [c, []]));
    this.want = { music: false, pulse: false, heart: false };
    this.lastBump = -1;
    this.remoteV = new Map();
    this.whistleV = new Map();
    this.peaks = new Float32Array(10);
    this.peakIdx = 0;
    // A hidden tab stops the frame loop that steers the hums and whistles, so
    // pause the whole context instead of leaving them droning.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx || this.dead) return;
        if (document.hidden) this.ctx.suspend().catch(() => {});
        else this.ctx.resume().catch(() => {});
      });
    }
  }

  get muted() { return this._muted; }

  // ---- Setup ----------------------------------------------------------------
  unlock() {
    if (this.dead) return;
    try {
      if (!this.ctx) {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AC) { this.dead = true; return; }
        this.ctx = new AC({ latencyHint: 'interactive' });
        this._build();
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch {
      this.dead = true;
      this.ctx = null;
    }
  }

  _build() {
    const ctx = this.ctx;
    this.noise = noiseFor(ctx);
    this.chain = buildChain(ctx);
    const g = (v, to) => { const n = ctx.createGain(); n.gain.value = v; if (to) n.connect(to); return n; };
    this.masterG = g(this._muted ? 0 : this.vol.master, this.chain.master);
    this.sfxG = g(this.vol.effects, this.masterG);       // the effects slider: effects, UI and bed
    this.musicG = g(this.vol.music, this.masterG);
    this.bus = {
      fx: g(1, this.sfxG),
      ui: g(1, this.sfxG),
    };
    this.bedDuck = g(1, this.sfxG);
    this.bus.bed = g(1, this.bedDuck);
    this.musicDuck = g(1, this.musicG);
    this.musicIn = g(db(LV.music), this.musicDuck);
    this.pulseIn = g(db(LV.pulse), this.musicDuck);
    this.seq = new Music(ctx, this.musicIn, this.pulseIn, this.noise);
    this._wind();
    this._engineBuild();
    // the last second's peak after the shaper: a 170 ms window polled every 100 ms
    const buf = new Float32Array(this.chain.analyser.fftSize);
    this.peakTimer = setInterval(() => {
      this.chain.analyser.getFloatTimeDomainData(buf);
      let m = 0;
      for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > m) m = a; }
      this.peaks[this.peakIdx] = m;
      this.peakIdx = (this.peakIdx + 1) % this.peaks.length;
    }, 100);
    this.listener(this.lis.x, this.lis.y, this.lis.z, this.lis.yaw);
    if (this.want.music) this.music(true);
    if (this.want.pulse) this.pulse(true);
    if (this.want.heart) this.heartbeat(true);
  }

  // Filtered-noise wind with slow gusts, on every screen.
  _wind() {
    const ctx = this.ctx, src = ctx.createBufferSource();
    src.buffer = this.noise.pink;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 520; lp.Q.value = 0.9;
    const wg = ctx.createGain();
    const base = db(LV.wind);
    wg.gain.value = base * 0.6;
    src.connect(lp).connect(wg).connect(this.bus.bed);
    // a thin whistling layer
    const ws = ctx.createBufferSource();
    ws.buffer = this.noise.white;
    ws.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 800; bp.Q.value = 9;
    const wsg = ctx.createGain();
    wsg.gain.value = 0.35;
    ws.connect(bp).connect(wsg).connect(wg);
    const lfo = (f, depth, param) => {
      const o = ctx.createOscillator(), d = ctx.createGain();
      o.frequency.value = f; d.gain.value = depth;
      o.connect(d).connect(param);
      o.start();
    };
    lfo(0.071, base * 0.35, wg.gain);
    lfo(0.17, base * 0.15, wg.gain);
    lfo(0.05, 260, lp.frequency);
    lfo(0.11, 300, bp.frequency);
    src.start(); ws.start();
  }

  // Your engine: two slightly detuned saws through a low-pass that opens from
  // 300 to 1,400 Hz with speed, and a tread rattle (pulsed band-passed noise).
  _engineBuild() {
    const ctx = this.ctx, e = {};
    e.a = ctx.createOscillator(); e.b = ctx.createOscillator();
    e.a.type = e.b.type = 'sawtooth';
    e.a.frequency.value = e.b.frequency.value = 42;
    e.a.detune.value = -9; e.b.detune.value = 9;
    e.lp = ctx.createBiquadFilter();
    e.lp.type = 'lowpass'; e.lp.frequency.value = 300; e.lp.Q.value = 2;
    e.chug = ctx.createGain(); e.chug.gain.value = 1;
    e.g = ctx.createGain(); e.g.gain.value = 0;
    e.a.connect(e.lp); e.b.connect(e.lp);
    e.lp.connect(e.chug).connect(e.g).connect(this.bus.bed);
    // a low chug on the engine level
    e.chugLfo = ctx.createOscillator(); e.chugLfo.frequency.value = 9;
    const cd = ctx.createGain(); cd.gain.value = 0.25;
    e.chugLfo.connect(cd).connect(e.chug.gain);
    // tread rattle
    e.n = ctx.createBufferSource(); e.n.buffer = this.noise.white; e.n.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 1.3;
    e.rm = ctx.createGain(); e.rm.gain.value = 0.5;
    e.rLfo = ctx.createOscillator(); e.rLfo.type = 'square'; e.rLfo.frequency.value = 8;
    const rd = ctx.createGain(); rd.gain.value = 0.5;
    e.rLfo.connect(rd).connect(e.rm.gain);
    e.rg = ctx.createGain(); e.rg.gain.value = 0;
    e.n.connect(bp).connect(e.rm).connect(e.rg).connect(this.bus.bed);
    for (const s of [e.a, e.b, e.chugLfo, e.n, e.rLfo]) s.start();
    this.eng = e;
  }

  // ---- Per-frame inputs -----------------------------------------------------
  listener(x, y, z, yaw) {
    this.lis = { x: +x || 0, y: +y || 0, z: +z || 0, yaw: +yaw || 0 };
    if (!this.ctx) return;
    const L = this.ctx.listener, fx = Math.sin(this.lis.yaw), fz = Math.cos(this.lis.yaw);
    if (L.positionX) {
      L.positionX.value = this.lis.x; L.positionY.value = this.lis.y; L.positionZ.value = this.lis.z;
      L.forwardX.value = fx; L.forwardY.value = 0; L.forwardZ.value = fz;
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else {
      L.setPosition(this.lis.x, this.lis.y, this.lis.z);
      L.setOrientation(fx, 0, fz, 0, 1, 0);
    }
  }

  _dist(x, y, z) {
    const l = this.lis;
    return Math.hypot(x - l.x, y - l.y, z - l.z);
  }

  engine(speed01, alive) {
    if (!this.ctx) return;
    const e = this.eng, now = this.ctx.currentTime, s = clamp01(speed01), on = alive ? 1 : 0;
    const f = 40 + 38 * s;
    e.a.frequency.setTargetAtTime(f, now, 0.12);
    e.b.frequency.setTargetAtTime(f, now, 0.12);
    e.lp.frequency.setTargetAtTime(300 + 1100 * s, now, 0.12);
    e.chugLfo.frequency.setTargetAtTime(8 + 10 * s, now, 0.2);
    e.g.gain.setTargetAtTime(on * db(LV.engine) * (0.3 + 0.7 * s), now, 0.1);
    e.rLfo.frequency.setTargetAtTime(6 + 18 * s, now, 0.1);
    e.rg.gain.setTargetAtTime(on * db(LV.rattle) * s, now, 0.08);
  }

  // Other tanks' engines: positional, the 6 nearest, quieter than yours.
  remotes(list) {
    if (!this.ctx) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const near = (Array.isArray(list) ? list : [])
      .map(r => ({ r, d: this._dist(r.x, r.y, r.z) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, CAPS.engine);
    const keep = new Set(near.map(n => n.r.id));
    for (const [id, v] of this.remoteV) if (!keep.has(id)) this._stopLoop(v, this.remoteV, id, 0.15);
    for (const { r } of near) {
      let v = this.remoteV.get(r.id);
      if (!v) {
        v = this._remoteVoice();
        this.remoteV.set(r.id, v);
      }
      const s = clamp01(r.speed01);
      setPos(v.pan, r.x, r.y, r.z);
      v.a.frequency.setTargetAtTime(v.base + 34 * s, now, 0.15);
      v.b.frequency.setTargetAtTime((v.base + 34 * s) * 0.5, now, 0.15);
      v.lp.frequency.setTargetAtTime(250 + 700 * s, now, 0.15);
      v.g.gain.setTargetAtTime(db(LV.remote) * (0.3 + 0.7 * s), now, 0.1);
    }
  }

  _remoteVoice() {
    const ctx = this.ctx, v = { base: 38 + Math.random() * 6 };
    v.a = ctx.createOscillator(); v.a.type = 'sawtooth';
    v.b = ctx.createOscillator(); v.b.type = 'square';
    v.lp = ctx.createBiquadFilter(); v.lp.type = 'lowpass'; v.lp.Q.value = 1.5;
    const bg = ctx.createGain(); bg.gain.value = 0.4;
    v.g = ctx.createGain(); v.g.gain.value = 0;
    v.pan = new PannerNode(ctx, PANNER);
    v.a.connect(v.lp); v.b.connect(bg).connect(v.lp);
    v.lp.connect(v.g).connect(v.pan).connect(this.bus.bed);
    v.a.start(); v.b.start();
    v.srcs = [v.a, v.b];
    v.nodes = [v.a, v.b, bg, v.lp, v.g, v.pan];
    return v;
  }

  // Fades a looping voice out and disconnects it.
  _stopLoop(v, map, key, fade) {
    const now = this.ctx.currentTime;
    map.delete(key);
    v.g.gain.cancelScheduledValues(now);
    v.g.gain.setTargetAtTime(0, now, fade / 4);
    for (const s of v.srcs) { try { s.stop(now + fade + 0.05); } catch { /* stopped */ } }
    v.srcs[0].onended = () => { for (const n of v.nodes) { try { n.disconnect(); } catch { /* gone */ } } };
  }

  // Shell whistles: falling in pitch and growing louder as t -> 0; at most 4,
  // nearest landing first; a key that disappears stops its voice.
  whistles(list) {
    if (!this.ctx) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const near = (Array.isArray(list) ? list : [])
      .filter(w => w && w.t <= 1.2 && w.t >= 0)
      .map(w => ({ w, d: Math.hypot(w.x - this.lis.x, w.z - this.lis.z) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, CAPS.whistle);
    const keep = new Set(near.map(n => n.w.key));
    for (const [key, v] of this.whistleV) if (!keep.has(key)) this._stopLoop(v, this.whistleV, key, 0.04);
    for (const { w } of near) {
      let v = this.whistleV.get(w.key);
      const u = Math.min(1, Math.max(0, w.t / 1.2));      // 1 at the start, 0 at impact
      const f = 620 + 1500 * u * (0.9 + 0.1 * u);
      const level = db(LV.whistle) * (0.12 + 0.88 * (1 - u) ** 1.6);
      if (!v) {
        v = this._whistleVoice(f);
        this.whistleV.set(w.key, v);
      }
      setPos(v.pan, w.x, w.y, w.z);
      v.o.frequency.setTargetAtTime(f, now, 0.03);
      v.bp.frequency.setTargetAtTime(f, now, 0.03);
      v.g.gain.setTargetAtTime(level, now, 0.04);
    }
  }

  _whistleVoice(f) {
    const ctx = this.ctx, v = {};
    v.o = ctx.createOscillator(); v.o.frequency.value = f;
    const vib = ctx.createOscillator(), vd = ctx.createGain();
    vib.frequency.value = 7; vd.gain.value = 10;
    vib.connect(vd).connect(v.o.detune);
    // a breath of air around the tone
    const n = ctx.createBufferSource(); n.buffer = this.noise.white; n.loop = true;
    v.bp = ctx.createBiquadFilter(); v.bp.type = 'bandpass'; v.bp.frequency.value = f; v.bp.Q.value = 10;
    const ng = ctx.createGain(); ng.gain.value = 0.6;
    v.g = ctx.createGain(); v.g.gain.value = 0;
    v.pan = new PannerNode(ctx, PANNER);
    v.o.connect(v.g); n.connect(v.bp).connect(ng).connect(v.g);
    v.g.connect(v.pan).connect(this.bus.fx);
    v.o.start(); vib.start(); n.start(0, Math.random());
    v.srcs = [v.o, vib, n];
    v.nodes = [v.o, vib, vd, n, v.bp, ng, v.g, v.pan];
    return v;
  }

  // ---- One-shots ------------------------------------------------------------
  play(name, { pos, vol = 1, pitch = 1 } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const p = Array.isArray(pos) && pos.length >= 3 ? pos.map(Number) : null;
    const dist = p ? this._dist(p[0], p[1], p[2]) : 0;
    if (name === 'boom') name = p && dist > 30 ? 'boomFar' : 'boomNear';
    if (typeof name !== 'string' || !Object.hasOwn(RECIPES, name)) return;
    const r = RECIPES[name];
    if (name === 'bump') {
      if (now - this.lastBump < 0.3) return;
      this.lastBump = now;
    }
    if (!this._admit(r.cat, dist)) return;
    const out = ctx.createGain();
    // an equal-power panner puts a centred mono source 3 dB down in each ear; give it back
    out.gain.value = db(r.lvl + (p ? 3 : 0)) * Math.max(0, +vol || 0);
    const bus = this.bus[r.bus || 'fx'];
    let pan = null;
    if (p) {
      pan = new PannerNode(ctx, { ...PANNER, positionX: p[0], positionY: p[1], positionZ: p[2] });
      out.connect(pan).connect(bus);
    } else out.connect(bus);
    const pp = Math.max(0.05, +pitch || 1) * (r.rp ? 1 + rand(-r.rp, r.rp) : 1);
    const list = this.voices[r.cat];
    const v = { t0: now, dist, out, srcs: null };
    const k = spawn(ctx, this.noise, out, pp, now, r.fn, { dist }, pan ? [out, pan] : [out], () => {
      const i = list.indexOf(v);
      if (i >= 0) list.splice(i, 1);
    });
    v.srcs = k.srcs;
    list.push(v);
    if (r.duck) this.duck();
  }

  // Voice caps: steal the farthest, or else the oldest; a new voice farther
  // than every playing one is dropped instead.
  _admit(cat, dist) {
    const list = this.voices[cat];
    if (list.length < CAPS[cat]) return true;
    let victim = list[0];
    for (const v of list) {
      if (v.dist > victim.dist || (v.dist === victim.dist && v.t0 < victim.t0)) victim = v;
    }
    if (dist > victim.dist) return false;
    list.splice(list.indexOf(victim), 1);
    const now = this.ctx.currentTime, g = victim.out.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + 0.03);
    for (const s of victim.srcs) { try { s.stop(now + 0.04); } catch { /* stopped */ } }
    return true;
  }

  // Ducks the bed and the music by 6 dB for 400 ms.
  duck() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime, lo = db(-6);
    for (const n of [this.bedDuck, this.musicDuck]) {
      const g = n.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(lo, now + 0.02);
      g.setValueAtTime(lo, now + 0.4);
      g.linearRampToValueAtTime(1, now + 0.65);
    }
  }

  // ---- Loops ----------------------------------------------------------------
  heartbeat(on) {
    this.want.heart = !!on;
    if (!this.ctx) return;
    if (on && !this.heartTimer) {
      const period = 0.85;
      this.heartNext = this.ctx.currentTime + 0.05;
      const out = this.ctx.createGain();
      out.gain.value = db(LV.heart);
      out.connect(this.bus.fx);
      this.heartOut = out;
      const tick = () => {
        while (this.heartNext < this.ctx.currentTime + 0.1) {
          spawn(this.ctx, this.noise, out, 1, this.heartNext, lub, {}, []);
          this.heartNext += period;
        }
      };
      this.heartTimer = setInterval(tick, 25);
      tick();
    } else if (!on && this.heartTimer) {
      clearInterval(this.heartTimer);
      this.heartTimer = 0;
      const out = this.heartOut;
      setTimeout(() => out.disconnect(), 600);
    }
  }

  music(on) {
    this.want.music = !!on;
    if (this.ctx) this.seq.setLoop(!!on);
  }

  pulse(on) {
    this.want.pulse = !!on;
    if (this.ctx) this.seq.setPulse(!!on);
  }

  // ---- Volumes --------------------------------------------------------------
  setVolume(bus, v) {
    if (!BUSES.includes(bus)) return;
    this.vol[bus] = clamp01(v);
    storage.set(`tf.vol.${bus}`, this.vol[bus]);
    this._apply();
  }

  setMuted(on) {
    this._muted = !!on;
    storage.set('tf.mute', this._muted ? '1' : '0');
    this._apply();
  }

  _apply() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.masterG.gain.setTargetAtTime(this._muted ? 0 : this.vol.master, now, 0.03);
    this.sfxG.gain.setTargetAtTime(this.vol.effects, now, 0.03);
    this.musicG.gain.setTargetAtTime(this.vol.music, now, 0.03);
  }

  state() {
    const voices = {};
    for (const c of Object.keys(CAPS)) voices[c] = this.voices[c].length;
    voices.engine = this.remoteV.size;
    voices.whistle = this.whistleV.size;
    let m = 0;
    for (const p of this.peaks) if (p > m) m = p;
    return {
      ready: !!this.ctx && this.ctx.state === 'running',
      muted: this._muted,
      voices,
      buses: { ...this.vol },
      peak: Math.round(toDb(m) * 10) / 10,
    };
  }
}

// ---- Offline rendering (for level checks) -------------------------------------
// Renders one recipe through the master chain (or raw, with { raw: true }) and
// returns its peak in dBFS.
export async function renderOffline(name, { seconds = 3, raw = false, dist = 0, pitch = 1, rate = 48000 } = {}) {
  // the sound starts at 1 s: the compressor settles (its makeup gain ramps in) first
  const ctx = new OfflineAudioContext(2, Math.ceil(rate * (seconds + 1)), rate);
  const r = RECIPES[name];
  if (!r) return null;
  const into = raw ? ctx.destination : buildChain(ctx).master;
  const out = ctx.createGain();
  out.gain.value = db(r.lvl);
  out.connect(into);
  spawn(ctx, noiseFor(ctx), out, pitch, 1, r.fn, { dist }, [out]);
  const buf = await ctx.startRendering();
  let m = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > m) m = a; }
  }
  return toDb(m);
}
