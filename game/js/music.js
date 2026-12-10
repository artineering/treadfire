// Treadfire's music: one 8-bar loop at 112 BPM in D Phrygian dominant (synth
// kick, noise snare, ticking hats, a plucked bass riff and a short lead motif),
// plus the last-30-s drum pulse, sequenced in code. Notes are scheduled ahead
// on the audio clock by a look-ahead scheduler (a 25 ms timer that books
// everything due in the next 0.1 s), and every phrase ends on the bar, so the
// loop is seamless. Used by audio.js; works on any BaseAudioContext, so the
// same instruments can be rendered offline.

export const BPM = 112;
export const STEP = 60 / BPM / 4;     // one sixteenth note, in seconds
export const BAR_STEPS = 16;
export const LOOP_STEPS = 8 * BAR_STEPS;
const LOOKAHEAD = 0.1;                // seconds booked ahead of the audio clock
const TICK_MS = 25;

const hz = m => 440 * 2 ** ((m - 69) / 12);

// Disconnects every node once the last source has ended (keeps the graph small).
function cleanup(srcs, nodes) {
  let left = srcs.length;
  const done = () => {
    if (--left > 0) return;
    for (const n of nodes) { try { n.disconnect(); } catch { /* already gone */ } }
  };
  for (const s of srcs) s.onended = done;
}

// A gain envelope: 0 at t, linear attack to peak, exponential decay to silence.
function env(g, t, peak, attack, decay) {
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function noiseSrc(ctx, buf, t, dur) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.start(t, Math.random() * (buf.duration - 0.3));
  s.stop(t + dur);
  return s;
}

// ---- Instruments --------------------------------------------------------------
function kick(ctx, out, t, amp) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.setValueAtTime(165, t);
  o.frequency.exponentialRampToValueAtTime(47, t + 0.11);
  o.frequency.exponentialRampToValueAtTime(38, t + 0.38);
  env(g, t, amp, 0.002, 0.36);
  o.connect(g).connect(out);
  o.start(t); o.stop(t + 0.4);
  // the beater click
  const c = ctx.createOscillator(), cg = ctx.createGain();
  c.type = 'triangle';
  c.frequency.setValueAtTime(1400, t);
  c.frequency.exponentialRampToValueAtTime(300, t + 0.012);
  env(cg, t, amp * 0.35, 0.0005, 0.014);
  c.connect(cg).connect(out);
  c.start(t); c.stop(t + 0.03);
  cleanup([o, c], [o, g, c, cg]);
}

function snare(ctx, out, noise, t, amp) {
  const n = noiseSrc(ctx, noise.white, t, 0.22);
  const bp = ctx.createBiquadFilter(), g = ctx.createGain();
  bp.type = 'bandpass'; bp.frequency.value = 2200; bp.Q.value = 0.7;
  env(g, t, amp, 0.001, 0.17);
  n.connect(bp).connect(g).connect(out);
  const o = ctx.createOscillator(), og = ctx.createGain();
  o.type = 'triangle';
  o.frequency.setValueAtTime(200, t);
  o.frequency.exponentialRampToValueAtTime(150, t + 0.07);
  env(og, t, amp * 0.7, 0.001, 0.08);
  o.connect(og).connect(out);
  o.start(t); o.stop(t + 0.1);
  cleanup([n, o], [n, bp, g, o, og]);
}

function hat(ctx, out, noise, t, amp) {
  const n = noiseSrc(ctx, noise.white, t, 0.06);
  const hp = ctx.createBiquadFilter(), g = ctx.createGain();
  hp.type = 'highpass'; hp.frequency.value = 7800;
  env(g, t, amp, 0.0005, 0.035);
  n.connect(hp).connect(g).connect(out);
  cleanup([n], [n, hp, g]);
}

function bass(ctx, out, t, midi, dur, amp) {
  const f = hz(midi), end = t + dur + 0.12;
  const a = ctx.createOscillator(), b = ctx.createOscillator();
  const lp = ctx.createBiquadFilter(), g = ctx.createGain();
  a.type = 'sawtooth'; b.type = 'square';
  a.frequency.value = f; b.frequency.value = f * 0.5;
  a.detune.value = 6;
  const bg = ctx.createGain(); bg.gain.value = 0.45;
  lp.type = 'lowpass'; lp.Q.value = 7;
  // the pluck: the filter snaps open and closes fast
  lp.frequency.setValueAtTime(2600, t);
  lp.frequency.exponentialRampToValueAtTime(240, t + 0.16);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(amp, t + 0.004);
  g.gain.setTargetAtTime(amp * 0.45, t + 0.004, 0.08);
  g.gain.setTargetAtTime(0, t + dur, 0.03);
  a.connect(lp); b.connect(bg).connect(lp);
  lp.connect(g).connect(out);
  a.start(t); b.start(t); a.stop(end); b.stop(end);
  cleanup([a, b], [a, b, bg, lp, g]);
}

function lead(ctx, out, t, midi, dur, amp) {
  const f = hz(midi), end = t + dur + 0.2;
  const o = ctx.createOscillator(), o2 = ctx.createOscillator();
  const lp = ctx.createBiquadFilter(), g = ctx.createGain(), g2 = ctx.createGain();
  o.type = 'square'; o.frequency.value = f;
  o2.type = 'triangle'; o2.frequency.value = f * 2;
  g2.gain.value = 0.35;
  // a little delayed vibrato
  const lfo = ctx.createOscillator(), lg = ctx.createGain();
  lfo.frequency.value = 5.6;
  lg.gain.setValueAtTime(0, t);
  lg.gain.linearRampToValueAtTime(14, t + Math.min(0.25, dur));
  lfo.connect(lg); lg.connect(o.detune); lg.connect(o2.detune);
  lp.type = 'lowpass'; lp.frequency.value = 2400; lp.Q.value = 1.5;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(amp, t + 0.012);
  g.gain.setTargetAtTime(amp * 0.7, t + 0.012, 0.1);
  g.gain.setTargetAtTime(0, t + dur, 0.05);
  o.connect(lp); o2.connect(g2).connect(lp);
  lp.connect(g).connect(out);
  for (const s of [o, o2, lfo]) { s.start(t); s.stop(end); }
  cleanup([o, o2, lfo], [o, o2, lfo, lg, g2, lp, g]);
}

// The last-30-s pulse: a low tom on the beat.
function pulseDrum(ctx, out, noise, t, amp) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.setValueAtTime(92, t);
  o.frequency.exponentialRampToValueAtTime(52, t + 0.25);
  env(g, t, amp, 0.004, 0.32);
  o.connect(g).connect(out);
  o.start(t); o.stop(t + 0.38);
  const n = noiseSrc(ctx, noise.pink, t, 0.12);
  const lp = ctx.createBiquadFilter(), ng = ctx.createGain();
  lp.type = 'lowpass'; lp.frequency.value = 420;
  env(ng, t, amp * 0.5, 0.002, 0.08);
  n.connect(lp).connect(ng).connect(out);
  cleanup([o, n], [o, g, n, lp, ng]);
}

// ---- The score ------------------------------------------------------------------
// D Phrygian dominant: D Eb F# G A Bb C. Bass riffs are one bar of sixteenths
// (MIDI note or 0 for a rest); the lead motif answers in bars 3-4 and 7-8.
const _ = 0;
const RIFF_D  = [38, _, 38, _, 39, _, 38, _, _, 38, 42, _, 43, 42, 39, _];
const RIFF_D2 = [38, _, 38, _, 39, _, 38, _, _, 38, 45, _, 43, 42, 43, 45];
const RIFF_EB = [39, _, 39, _, 43, _, 39, _, _, 39, 46, _, 43, 42, 39, _];
const RIFF_C  = [36, _, 36, _, 43, _, 36, _, _, 36, 43, _, 46, 45, 43, _];
const RIFF_TA = [39, _, 39, _, 42, _, 39, _, 43, _, 42, _, 39, _, 39, 38];
const BASS = [RIFF_D, RIFF_D2, RIFF_D, RIFF_EB, RIFF_D, RIFF_D2, RIFF_C, RIFF_TA];

// [step within the two bars, MIDI, length in steps]; both phrases end before the bar line.
const MOTIF_A = [[0, 69, 2], [2, 70, 2], [4, 69, 2], [6, 67, 2], [8, 66, 4], [12, 63, 2], [14, 66, 2], [16, 62, 10]];
const MOTIF_B = [[0, 74, 2], [2, 75, 2], [4, 74, 2], [6, 72, 2], [8, 70, 3], [11, 69, 3], [14, 67, 2],
  [16, 66, 4], [20, 63, 2], [22, 62, 8]];
const LEAD = new Map();
for (const [s, m, d] of MOTIF_A) LEAD.set(2 * BAR_STEPS + s, [m, d]);
for (const [s, m, d] of MOTIF_B) LEAD.set(6 * BAR_STEPS + s, [m, d]);

const MIX = { kick: 0.62, snare: 0.2, hat: 0.07, bass: 0.17, lead: 0.07, pulse: 0.5 };

// Books one sixteenth of the loop (step 0..127) at time t into outs.drums / outs.lead.
export function scheduleLoopStep(ctx, outs, noise, step, t) {
  const bar = Math.floor(step / BAR_STEPS), s = step % BAR_STEPS;
  // drums
  if (s === 0 || s === 8 || (s === 10 && bar % 2 === 1) || (bar === 7 && s === 14)) kick(ctx, outs.drums, t, MIX.kick);
  if (s === 4 || s === 12) snare(ctx, outs.drums, noise, t, MIX.snare);
  else if (bar === 7 && s >= 13) snare(ctx, outs.drums, noise, t, MIX.snare * 0.5);
  if (s % 2 === 0) hat(ctx, outs.drums, noise, t, s % 4 === 2 ? MIX.hat : MIX.hat * 0.55);
  else if (bar >= 4) hat(ctx, outs.drums, noise, t, MIX.hat * 0.3);
  // bass
  const b = BASS[bar][s];
  if (b) bass(ctx, outs.drums, t, b, STEP * 1.6, MIX.bass);
  // lead
  const l = LEAD.get(step);
  if (l) lead(ctx, outs.lead, t, l[0], l[1] * STEP * 0.95, MIX.lead);
}

// Books one pulse step (any step index; plays on the beat).
export function schedulePulseStep(ctx, out, noise, step, t) {
  if (step % 4 === 0) pulseDrum(ctx, out, noise, t, step % 16 === 0 ? MIX.pulse : MIX.pulse * 0.75);
}

// ---- The sequencer ----------------------------------------------------------
export class Music {
  // loopOut: where the loop goes (music bus); pulseOut: where the pulse goes.
  constructor(ctx, loopOut, pulseOut, noise) {
    this.ctx = ctx;
    this.noise = noise;
    this.pulseOut = pulseOut;
    this.fade = ctx.createGain();
    this.fade.gain.value = 0;
    this.fade.connect(loopOut);
    // the lead gets a dotted-eighth echo
    this.leadIn = ctx.createGain();
    this.leadIn.connect(this.fade);
    const dl = ctx.createDelay(1), fb = ctx.createGain(), lp = ctx.createBiquadFilter(), wet = ctx.createGain();
    dl.delayTime.value = STEP * 3;
    fb.gain.value = 0.3;
    lp.type = 'lowpass'; lp.frequency.value = 2200;
    wet.gain.value = 0.4;
    this.leadIn.connect(dl); dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(wet); wet.connect(this.fade);
    this.outs = { drums: this.fade, lead: this.leadIn };
    this.loopOn = false;      // wanted
    this.loopUntil = 0;       // audio time the fading loop stops being booked
    this.loopStart = -1;      // sequencer step where the loop's step 0 falls (-1: not playing)
    this.pulseOn = false;
    this.timer = 0;
    this.step = 0;
    this.next = 0;            // audio time of this.step
  }

  setLoop(on) {
    const ctx = this.ctx, now = ctx.currentTime, g = this.fade.gain;
    on = !!on;
    if (on === this.loopOn) return;
    this.loopOn = on;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    if (on) {
      g.linearRampToValueAtTime(1, now + 0.15);
      this.loopUntil = Infinity;
      if (this.loopStart < 0) {
        if (!this.timer) this.start();
        // join at the next bar line so the phrases stay on the bar
        this.loopStart = Math.ceil(this.step / BAR_STEPS) * BAR_STEPS;
      }
    } else {
      g.linearRampToValueAtTime(0, now + 1);
      this.loopUntil = now + 1.05;
    }
  }

  setPulse(on) {
    this.pulseOn = !!on;
    if (this.pulseOn && !this.timer) this.start();
  }

  start() {
    this.step = 0;
    this.next = this.ctx.currentTime + 0.06;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
    this.loopStart = -1;
  }

  tick() {
    const ctx = this.ctx, now = ctx.currentTime;
    // after a stall (a throttled tab), skip ahead on the grid rather than piling notes up
    if (this.next < now - 0.05) {
      const skip = Math.ceil((now - this.next) / STEP);
      this.step += skip;
      this.next += skip * STEP;
    }
    while (this.next < now + LOOKAHEAD) {
      const t = this.next, st = this.step;
      if (this.loopStart >= 0 && st >= this.loopStart) {
        if (t < this.loopUntil) scheduleLoopStep(ctx, this.outs, this.noise, (st - this.loopStart) % LOOP_STEPS, t);
        else this.loopStart = -1;
      }
      if (this.pulseOn) schedulePulseStep(ctx, this.pulseOut, this.noise, st, t);
      this.step++;
      this.next += STEP;
    }
    if (this.loopStart < 0 && !this.pulseOn && !this.loopOn) this.stop();
  }
}
