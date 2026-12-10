// Keyboard and mouse. The mouse sets the aim yaw (left/right) and the aim
// distance (forward/back, logarithmic), under pointer lock. Each client step
// reads the held keys into the input bits.
import { IN, ARCS, TANK, clamp, wrapAngle } from '../shared/constants.js';
import { clampAim } from '../shared/physics.js';

const YAW_PER_PX = 0.0022;     // rad per px at sensitivity 1
const DIST_PER_PX = 0.004;     // log-distance per px (0.4%)

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.aimYaw = 0;
    this.aimD = 60;
    this.high = false;
    this.zoom = false;
    this.fire = false;
    this.locked = false;
    this.lockedAt = 0;
    this.enabled = false;       // playing (not on a menu)
    this.sens = Number(localStorage.getItem('tf.sens') || 1);
    this.invert = localStorage.getItem('tf.invert') === '1';
    this.handlers = {};
    this.turret = 0;            // the predicted turret yaw, for the aim clamp
    this.arcSwitches = 0;
    this.moved = 0;             // total distance change (for the first hint)
    this.bind();
  }

  on(name, fn) { this.handlers[name] = fn; return this; }
  emit(name, ...a) { this.handlers[name]?.(...a); }

  bind() {
    addEventListener('keydown', e => {
      if (e.target && e.target.tagName === 'INPUT') return;
      if (e.code === 'Tab') { e.preventDefault(); this.emit('board', true); return; }
      if (e.repeat) return;
      this.keys.add(e.code);
      if (!this.enabled) return;
      if (e.code === 'KeyQ') this.toggleArc();
      if (e.code === 'KeyM') this.emit('mute');
      if (e.code === 'Enter') this.emit('chat');
      if (e.code === 'Space') e.preventDefault();
    });
    addEventListener('keyup', e => {
      this.keys.delete(e.code);
      if (e.code === 'Tab') { e.preventDefault(); this.emit('board', false); }
    });
    addEventListener('blur', () => { this.keys.clear(); this.fire = false; this.zoom = false; this.emit('board', false); });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === this.canvas;
      if (this.locked) this.lockedAt = performance.now();
      else { this.fire = false; this.zoom = false; }
      if (was && !this.locked) this.emit('unlock');
      this.emit('lock', this.locked);
    });
    document.addEventListener('pointerlockerror', () => this.emit('lock', false));
    this.canvas.addEventListener('mousedown', e => {
      if (!this.enabled) return;
      if (!this.locked) { this.lock(); return; }
      if (e.button === 0 && performance.now() - this.lockedAt > 200) this.fire = true;
      if (e.button === 1) { e.preventDefault(); this.toggleArc(); }
      if (e.button === 2) this.zoom = true;
    });
    addEventListener('mouseup', e => {
      if (e.button === 0) this.fire = false;
      if (e.button === 2) this.zoom = false;
    });
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('mousemove', e => {
      if (!this.locked || !this.enabled) return;
      const k = this.sens * (this.zoom ? 0.45 : 1);
      this.turnAim(-e.movementX * YAW_PER_PX * k);
      this.pushDist(-e.movementY * DIST_PER_PX * k * (this.invert ? -1 : 1));
    });
  }

  lock() {
    try {
      const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => { try { this.canvas.requestPointerLock(); } catch { /* refused */ } });
    } catch { /* refused */ }
  }

  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }

  turnAim(d) {
    const max = this.zoom ? TANK.aimClampZoom : TANK.aimClamp;
    this.aimYaw = clampAim(this.turret, wrapAngle(this.aimYaw + d), max);
  }

  pushDist(logD) {
    const a = ARCS[this.high ? 'high' : 'low'];
    const before = this.aimD;
    this.aimD = clamp(this.aimD * Math.exp(logD), a.minD, a.maxD);
    this.moved += Math.abs(this.aimD - before);
  }

  toggleArc() {
    this.high = !this.high;
    const a = ARCS[this.high ? 'high' : 'low'];
    this.aimD = clamp(this.aimD, a.minD, a.maxD);
    this.arcSwitches++;
    this.emit('arc', this.high);
  }

  // Reset the aim to a tank's turret (on spawn).
  resetAim(yaw) { this.aimYaw = yaw; this.turret = yaw; }

  bits() {
    if (!this.enabled) return this.high ? IN.HIGH : 0;
    const k = this.keys;
    let b = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) b |= IN.FWD;
    if (k.has('KeyS') || k.has('ArrowDown')) b |= IN.BACK;
    if (k.has('KeyA') || k.has('ArrowLeft')) b |= IN.LEFT;
    if (k.has('KeyD') || k.has('ArrowRight')) b |= IN.RIGHT;
    if (k.has('Space')) b |= IN.HOP;
    if (this.fire && this.locked) b |= IN.FIRE;
    if (this.high) b |= IN.HIGH;
    return b;
  }
}
