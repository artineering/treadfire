// Per-player input queue ("The input queue" in design/GAME_DESIGN.md).
// The server applies exactly one input per tick, in seq order, and keeps a
// small cushion of queued inputs to absorb network jitter.
import { IN } from '../game/shared/constants.js';

const KEEP = IN.FIRE | IN.HOP;          // bits that are never lost
const HOLD = ~(IN.FIRE | IN.HOP) & 127; // bits repeated when the queue runs dry

export class InputQueue {
  constructor({ depth = 2 } = {}) {
    this.depth = depth;     // target depth: 2, or 0 with a manual clock
    this.q = new Map();     // seq -> input
    this.expected = -1;     // next seq to apply; -1 until the first input
    this.last = { b: 0, y: NaN, d: NaN };
    this.dry = 0;           // ticks repeated since the queue ran dry
    this.carry = 0;         // fire/hop bits carried from dropped inputs
    this.carrySeq = -1;     // the seq a carried fire came from (for `cs`)
    this.carryF = 0;
    this.lateRun = 0;
    this.max = -1;          // highest seq received
  }

  get ack() { return this.expected - 1; }
  get size() { return this.q.size; }

  reset() {
    this.q.clear();
    this.expected = -1;
    this.lateRun = 0;
    this.dry = 0;
  }

  push(m) {
    const inp = { s: m.s, b: m.b, y: m.y, d: m.d, f: m.f ? 1 : 0 };
    if (m.s > this.max) this.max = m.s;
    if (this.expected < 0) {
      this.expected = m.s - this.depth;
      this.lateRun = 0;
    }
    if (m.s < this.expected) {
      // Late or duplicate: keep its fire and hop.
      this.keep(inp);
      this.lateRun++;
      if (this.lateRun >= 8 || m.s < this.expected - 15) this.reanchor(inp);
      return;
    }
    this.lateRun = 0;
    if (m.s > this.expected + 15 && this.q.size === 0) {
      // Far ahead (the client kept counting through a hitch): jump to it.
      this.expected = m.s;
    }
    if (!this.q.has(m.s)) this.q.set(m.s, inp);
    // Too deep (a burst): drop the oldest down to 2, keeping fire and hop.
    if (this.q.size > 4) {
      const seqs = [...this.q.keys()].sort((a, b) => a - b);
      while (this.q.size > 2) {
        const s = seqs.shift();
        this.keep(this.q.get(s));
        this.q.delete(s);
        this.expected = s + 1;
      }
      this.expected = Math.max(this.expected, seqs[0]);
    }
  }

  keep(inp) {
    if (inp.b & KEEP) {
      if (inp.b & IN.FIRE && this.carrySeq < 0) { this.carrySeq = inp.s; this.carryF = inp.f; }
      this.carry |= inp.b & KEEP;
    }
  }

  reanchor(inp) {
    // Drop everything below the new anchor; the newest arrival applies next.
    for (const s of [...this.q.keys()]) if (s < inp.s) { this.keep(this.q.get(s)); this.q.delete(s); }
    this.expected = inp.s;
    this.q.set(inp.s, inp);
    this.lateRun = 0;
  }

  // The input for this tick. Returns {b, y, d, s (seq or -1), cs, f}.
  next() {
    if (this.expected < 0) return { b: 0, y: NaN, d: NaN, s: -1, cs: -1, f: 0 };
    let inp = this.q.get(this.expected);
    let out;
    if (inp) {
      this.q.delete(this.expected);
      this.dry = 0;
      out = { b: inp.b, y: inp.y, d: inp.d, s: inp.s, cs: inp.b & IN.FIRE ? inp.s : -1, f: inp.f };
      this.last = out;
    } else {
      this.dry++;
      const l = this.last;
      out = this.dry <= 3 ? { b: l.b & HOLD, y: l.y, d: l.d, s: this.expected, cs: -1, f: 0 }
        // Past that the tank stops, but keeps its arc: a stall never flips High to Low.
        : { b: l.b & IN.HIGH, y: l.y, d: l.d, s: this.expected, cs: -1, f: 0 };
    }
    if (this.carry) {
      out.b |= this.carry;
      if (this.carrySeq >= 0 && out.cs < 0) { out.cs = this.carrySeq; out.f = this.carryF; }
      this.carry = 0;
      this.carrySeq = -1;
      this.carryF = 0;
    }
    this.expected++;
    return out;
  }
}
