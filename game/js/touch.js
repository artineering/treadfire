// Touch controls for phones and tablets (landscape): a virtual stick on the
// left, drag-to-aim on the right, the aim-and-fire pad, the Arc, Zoom and Hop
// buttons, and the scoreboard, quick-chat and menu icons. It drives the
// desktop Input: the stick holds W/A/S/D, drags call turnAim/pushDist, and
// the pad pulses input.fire. Each finger (pointerId) owns one control until
// it lifts, so driving and aiming work at the same time.
import { ARCS, clamp } from '../shared/constants.js';

const STICK_R = 60;            // stick radius (px)
const DEAD = 0.25;             // dead zone, as a fraction of the radius
const TOP_BAR = 60;            // the stick zone starts below the top bar (px)
const PAD_CANCEL = 16;         // back within this of the pad's center cancels (px)
const EDGE = 4;                // this close to the screen edge cancels (px)
const HOLD_S = 0.3;            // held still this long on the pad: repeat fire
const HOLD_STILL = 10;         // "still" means within this of the touch point (px)
const PULSE_MS = 70;           // a single shot holds the trigger this long (> one 33 ms step)
const AXIS_LOCK = 6;           // off-axis movement under this is ignored (px)
const SNAP_EASE = 0.2;         // range snap eases over this (s)
const SNAP_RANGE = 4;          // only snap onto a tank this close to the aim distance (m)
const VERT_QUIET = 0.15;       // no vertical aim movement for this long: "not moving vertically" (s)
const CHAT_LINES = ['Nice shot!', 'Help!', 'Go go go', 'Oops', 'GG', 'Beacon!'];

const svg = body => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const ICONS = {
  board: svg('<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1.2" class="f"/><circle cx="4" cy="12" r="1.2" class="f"/><circle cx="4" cy="18" r="1.2" class="f"/>'),
  chat: svg('<path d="M4 5h16v11H10l-5 4v-4H4z"/>'),
  menu: svg('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  zoom: svg('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5M8 10.5h5M10.5 8v5"/>'),
  hop: svg('<path d="M6 13l6-6 6 6M6 19l6-6 6 6"/>'),
  pad: svg('<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle cx="12" cy="12" r="1.3" class="f"/>'),
  phone: svg('<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>'),
};

const store = {
  num(k, d) { const v = Number(localStorage.getItem(k)); return Number.isFinite(v) && v > 0 ? v : d; },
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch { /* private mode */ } },
};

const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } };

export class Touch {
  // The main pointer decides: a touchscreen laptop with a mouse keeps mouse aim.
  static isTouch = coarse() || new URLSearchParams(location.search).get('touch') === '1';

  constructor(input, { onBoard, onChat, onMenu, onFirstTouch } = {}) {
    this.input = input;
    this.cb = { onBoard, onChat, onMenu, onFirstTouch };
    this.shown = false;
    this.touched = false;
    this.boardOn = false;
    this.fingers = new Map();      // pointerId -> { kind, ... }
    this.pulseTimer = 0;
    this.repeating = 0;            // how many pad fingers hold repeat fire
    this.lastVert = -1e9;          // when the aim last moved vertically (s)
    this.W = innerWidth; this.H = innerHeight;
    this._snap = store.get('tf.snap') !== '0';
    this._sensYaw = store.num('tf.tsensYaw', 1);
    this._sensDist = store.num('tf.tsensDist', 1);
    ensureCss();
    this.build();
    this.bind();
    this.layout();
    this.setArc(input.high);
  }

  // ---- Settings -------------------------------------------------------------
  get snap() { return this._snap; }
  set snap(on) { this._snap = !!on; store.set('tf.snap', on ? '1' : '0'); }
  get sensYaw() { return this._sensYaw; }
  set sensYaw(v) { this._sensYaw = clamp(Number(v) || 1, 0.1, 5); store.set('tf.tsensYaw', this._sensYaw); }
  get sensDist() { return this._sensDist; }
  set sensDist(v) { this._sensDist = clamp(Number(v) || 1, 0.1, 5); store.set('tf.tsensDist', this._sensDist); }

  // ---- DOM ------------------------------------------------------------------
  build() {
    const root = document.createElement('div');
    root.id = 'touch';
    root.innerHTML = `
      <div class="tc-layer hidden">
        <div class="tc-stick hidden"><div class="tc-knob"></div></div>
        <div class="tc-icons">
          <button class="tc-icon" data-btn="board" aria-label="Scoreboard">${ICONS.board}</button>
          <button class="tc-icon" data-btn="chat" aria-label="Quick chat">${ICONS.chat}</button>
          <button class="tc-icon" data-btn="menu" aria-label="Menu">${ICONS.menu}</button>
        </div>
        <div class="tc-chat hidden">${CHAT_LINES.map(t => `<button data-btn="say" data-text="${t}">${t}</button>`).join('')}</div>
        <button class="tc-btn tc-zoom" data-btn="zoom" aria-label="Zoom">${ICONS.zoom}<span>ZOOM</span></button>
        <button class="tc-btn tc-arc" data-btn="arc" aria-label="Switch arc"><b>LOW</b><span>ARC</span></button>
        <button class="tc-btn tc-hop hidden" data-btn="hop" aria-label="Hop">${ICONS.hop}<span>HOP</span></button>
        <div class="tc-pad" data-btn="pad" aria-label="Aim and fire">${ICONS.pad}<i class="tc-x"></i></div>
        <div class="tc-padmark hidden"></div>
      </div>
      <div class="tc-portrait hidden">${ICONS.phone}<div>Turn your phone sideways</div></div>`;
    document.body.appendChild(root);
    const q = s => root.querySelector(s);
    this.el = {
      root, layer: q('.tc-layer'), stick: q('.tc-stick'), knob: q('.tc-knob'), chat: q('.tc-chat'),
      zoom: q('.tc-zoom'), arc: q('.tc-arc'), arcText: q('.tc-arc b'), hop: q('.tc-hop'), pad: q('.tc-pad'),
      padMark: q('.tc-padmark'), portrait: q('.tc-portrait'), board: q('[data-btn=board]'),
    };
  }

  bind() {
    const L = this.el.layer;
    L.addEventListener('pointerdown', e => this.down(e));
    L.addEventListener('pointermove', e => this.move(e));
    L.addEventListener('pointerup', e => this.up(e, false));
    L.addEventListener('pointercancel', e => this.up(e, true));
    L.addEventListener('lostpointercapture', e => { if (this.fingers.has(e.pointerId)) this.up(e, true); });
    L.addEventListener('contextmenu', e => e.preventDefault());
    const relayout = () => this.layout();
    addEventListener('resize', relayout);
    addEventListener('orientationchange', relayout);
    if (window.visualViewport) {
      visualViewport.addEventListener('resize', relayout);
      visualViewport.addEventListener('scroll', relayout);
    }
  }

  // Lay out from the visual viewport (iPhone Safari's toolbars change it).
  layout() {
    const vv = window.visualViewport;
    const W = vv ? vv.width : innerWidth, H = vv ? vv.height : innerHeight;
    const L = this.el.layer.style;
    L.left = `${vv ? vv.offsetLeft : 0}px`; L.top = `${vv ? vv.offsetTop : 0}px`;
    L.width = `${W}px`; L.height = `${H}px`;
    this.W = W; this.H = H;
    this.el.portrait.classList.toggle('hidden', !(Touch.isTouch && H > W));
  }

  // ---- API ------------------------------------------------------------------
  show(on) {
    on = !!on;
    if (on === this.shown) return;
    this.shown = on;
    this.el.layer.classList.toggle('hidden', !on);
    document.body.classList.toggle('tf-touch', on);
    if (on) { this.input.locked = true; this.input.lockedAt = 0; this.layout(); return; }
    for (const id of [...this.fingers.keys()]) this.release(id, true);
    this.chatMenu(false);
    if (this.boardOn) this.board(false);
    this.input.fire = false;
    this.input.zoom = false;
    this.el.zoom.classList.remove('on');
    this.input.locked = false;
  }

  setHop(visible) {
    this.el.hop.classList.toggle('hidden', !visible);
    if (!visible) for (const [id, f] of this.fingers) if (f.kind === 'hop') this.release(id, true);
  }

  setArc(high) {
    this.el.arcText.textContent = high ? 'HIGH' : 'LOW';
    this.el.arc.classList.toggle('high', !!high);
  }

  update(dt, { snapD = null } = {}) {
    if (!this.shown) return;
    const inp = this.input;
    inp.locked = true;
    if (inp.zoom !== this.el.zoom.classList.contains('on')) this.el.zoom.classList.toggle('on', inp.zoom);
    if (this.el.arcText.textContent !== (inp.high ? 'HIGH' : 'LOW')) this.setArc(inp.high);
    // Range snap: ease the distance onto a nearby visible enemy while the
    // thumb isn't moving vertically. Yaw stays manual. snapD should already be
    // within 4 m of the ring; the range check here keeps a far one from pulling.
    if (this._snap && snapD != null && Math.abs(snapD - inp.aimD) <= SNAP_RANGE && performance.now() / 1000 - this.lastVert > VERT_QUIET) {
      const a = ARCS[inp.high ? 'high' : 'low'];
      const want = clamp(snapD, a.minD, a.maxD);
      const k = 1 - Math.exp(-dt * (3 / SNAP_EASE));     // ~95% of the way in 0.2 s
      inp.aimD += (want - inp.aimD) * k;
    }
  }

  // ---- Pointers ---------------------------------------------------------------
  local(e) {
    const r = this.el.layer.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  down(e) {
    e.preventDefault();
    if (!this.shown || this.fingers.has(e.pointerId)) return;
    if (!this.touched) { this.touched = true; this.cb.onFirstTouch?.(); }
    try { this.el.layer.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    const p = this.local(e);
    const btn = e.target.closest?.('[data-btn]');
    const kind = btn?.dataset.btn;
    const chatOpen = !this.el.chat.classList.contains('hidden');
    if (chatOpen && kind !== 'say' && kind !== 'chat') { this.chatMenu(false); this.fingers.set(e.pointerId, { kind: 'none' }); return; }
    const f = { kind: kind || 'none', x0: p.x, y0: p.y, x: p.x, y: p.y, t0: e.timeStamp };
    this.fingers.set(e.pointerId, f);
    switch (kind) {
      case 'pad': this.padDown(f, e.pointerId); break;
      case 'arc': this.input.toggleArc(); this.setArc(this.input.high); this.press(btn, f); break;
      case 'zoom': this.input.zoom = !this.input.zoom; this.el.zoom.classList.toggle('on', this.input.zoom); this.press(btn, f); break;
      case 'hop': this.input.keys.add('Space'); this.press(btn, f); break;
      case 'board': this.board(!this.boardOn); f.wasOn = this.boardOn; this.press(btn, f); break;
      case 'chat': this.chatMenu(!chatOpen); this.press(btn, f); break;
      case 'menu': this.press(btn, f); break;
      case 'say': this.chatMenu(false); this.cb.onChat?.(btn.dataset.text); break;
      default:
        if (p.x < this.W * 0.4) {
          if (p.y < TOP_BAR) break;
          f.kind = 'stick';
          this.stickShow(p.x, p.y);
        } else f.kind = 'aim';
        Object.assign(f, { axis: null, ax: 0, ay: 0, pendX: 0, pendY: 0 });
    }
  }

  move(e) {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    e.preventDefault();
    const p = this.local(e);
    const dx = p.x - f.x, dy = p.y - f.y;
    f.x = p.x; f.y = p.y;
    if (f.kind === 'stick') this.stickMove(f);
    else if (f.kind === 'aim') this.aim(f, dx, dy);
    else if (f.kind === 'pad') this.padMove(f, dx, dy);
  }

  up(e, cancelled) {
    if (!this.fingers.has(e.pointerId)) return;
    if (!cancelled && e.clientX !== undefined) {
      const f = this.fingers.get(e.pointerId);
      const p = this.local(e);
      // The lift position decides the cancel (an edge or the pad's center).
      if (f.kind === 'pad' && (p.x !== f.x || p.y !== f.y)) {
        const dx = p.x - f.x, dy = p.y - f.y;
        f.x = p.x; f.y = p.y;
        this.padMove(f, dx, dy);
      }
    }
    this.release(e.pointerId, cancelled, e.timeStamp);
  }

  // `ts` is the lift's event time (event times, not handler times, so a slow
  // frame can't turn a tap into a hold).
  release(id, cancelled, ts = performance.now()) {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    try { this.el.layer.releasePointerCapture(id); } catch { /* already gone */ }
    f.btn?.classList.remove('down');
    switch (f.kind) {
      case 'stick': this.stickKeys(null); this.el.stick.classList.add('hidden'); break;
      case 'hop': if (![...this.fingers.values()].some(g => g.kind === 'hop')) this.input.keys.delete('Space'); break;
      case 'board': if (f.wasOn && ts - f.t0 > 350) this.board(false); break;   // held: show while held
      case 'menu': if (!cancelled) this.cb.onMenu?.(); break;
      case 'pad': this.padUp(f, cancelled); break;
      default: break;
    }
  }

  press(btn, f) { f.btn = btn; btn.classList.add('down'); }

  // ---- The stick ------------------------------------------------------------
  stickShow(x, y) {
    const s = this.el.stick;
    s.style.left = `${x}px`; s.style.top = `${y}px`;
    this.el.knob.style.transform = 'translate(-50%, -50%)';
    s.classList.remove('hidden');
  }

  stickMove(f) {
    let dx = f.x - f.x0, dy = f.y - f.y0;
    const m = Math.hypot(dx, dy);
    if (m > STICK_R) { dx *= STICK_R / m; dy *= STICK_R / m; }
    this.el.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    if (m < STICK_R * DEAD) { this.stickKeys(null); return; }
    // Eight 45° sectors, so forward + turn works; 0 = up.
    const sector = ((Math.round(Math.atan2(dx, -dy) / (Math.PI / 4)) % 8) + 8) % 8;
    this.stickKeys(['W', 'WD', 'D', 'SD', 'S', 'SA', 'A', 'WA'][sector]);
  }

  stickKeys(dirs) {
    const k = this.input.keys;
    for (const c of 'WASD') {
      if (dirs && dirs.includes(c)) k.add(`Key${c}`); else k.delete(`Key${c}`);
    }
  }

  // ---- Aiming ---------------------------------------------------------------
  // Axis dominance: once a drag is mostly horizontal, vertical movement under
  // 6 px is held back (and the other way round).
  aim(f, dx, dy) {
    f.ax += Math.abs(dx); f.ay += Math.abs(dy);
    if (!f.axis && f.ax + f.ay > 8) {
      if (f.ax > f.ay * 1.5) f.axis = 'h'; else if (f.ay > f.ax * 1.5) f.axis = 'v';
      if (f.axis) { f.ax = 0; f.ay = 0; }
    }
    if (f.axis === 'h') {
      f.pendY += dy;
      dy = 0;
      if (Math.abs(f.pendY) >= AXIS_LOCK) { dy = f.pendY; f.pendY = 0; f.axis = null; f.ax = 0; f.ay = 0; }
    } else if (f.axis === 'v') {
      f.pendX += dx;
      dx = 0;
      if (Math.abs(f.pendX) >= AXIS_LOCK) { dx = f.pendX; f.pendX = 0; f.axis = null; f.ax = 0; f.ay = 0; }
    }
    const inp = this.input;
    const k = inp.zoom ? 0.45 : 1;
    if (dx) inp.turnAim((-dx / this.W) * Math.PI * this._sensYaw * k);     // full width: 180°
    if (dy) {
      const a = ARCS[inp.high ? 'high' : 'low'];
      const span = Math.log(a.maxD / a.minD);                              // 60% of the height: the whole arc
      inp.pushDist((-dy / (0.6 * this.H)) * span * this._sensDist * k * (inp.invert ? -1 : 1));
      this.lastVert = performance.now() / 1000;
    }
  }

  // ---- The aim-and-fire pad ----------------------------------------------------
  padCenter() {
    const r = this.el.pad.getBoundingClientRect(), l = this.el.layer.getBoundingClientRect();
    return { x: r.left + r.width / 2 - l.left, y: r.top + r.height / 2 - l.top, r: r.width / 2 };
  }

  padDown(f, id) {
    Object.assign(f, { axis: null, ax: 0, ay: 0, pendX: 0, pendY: 0, left: false, cancel: false, repeat: false });
    f.c = this.padCenter();
    this.el.pad.classList.add('down');
    // Decide in the next frame: pointer moves are delivered at the start of a
    // frame, so any movement up to now has been seen.
    f.hold = setTimeout(() => requestAnimationFrame(() => {
      if (this.fingers.get(id) !== f || f.left || Math.hypot(f.x - f.x0, f.y - f.y0) > HOLD_STILL) return;
      f.repeat = true;
      this.repeating++;
      this.input.fire = true;
      this.el.pad.classList.add('repeat');
    }), HOLD_S * 1000);
  }

  padMove(f, dx, dy) {
    this.aim(f, dx, dy);
    const d = Math.hypot(f.x - f.c.x, f.y - f.c.y);
    if (d > f.c.r) f.left = true;
    const edge = f.x <= EDGE || f.y <= EDGE || f.x >= this.W - EDGE || f.y >= this.H - EDGE;
    f.cancel = !f.repeat && (edge || (f.left && d <= PAD_CANCEL));
    this.el.pad.classList.toggle('cancel', f.cancel);
    this.el.padMark.classList.toggle('hidden', !f.left || f.repeat);
    if (f.left) { const m = this.el.padMark.style; m.left = `${f.c.x}px`; m.top = `${f.c.y}px`; }
  }

  padUp(f, cancelled) {
    clearTimeout(f.hold);
    if (![...this.fingers.values()].some(g => g.kind === 'pad')) this.el.pad.classList.remove('down', 'cancel', 'repeat');
    this.el.padMark.classList.add('hidden');
    if (f.repeat) {
      this.repeating = Math.max(0, this.repeating - 1);
      if (!this.repeating) this.input.fire = false;
      return;
    }
    if (cancelled || f.cancel) return;
    this.pulse();
  }

  // One shot: hold the trigger a little longer than one client step. The
  // client steps run inside animation frames, so the trigger also stays held
  // for two frames: a slow frame can't swallow the shot.
  pulse() {
    this.input.fire = true;
    const until = performance.now() + PULSE_MS;
    const id = ++this.pulseTimer;
    let frames = 0;
    const tick = now => {
      if (id !== this.pulseTimer) return;
      if (++frames < 2 || now < until) { requestAnimationFrame(tick); return; }
      if (!this.repeating) this.input.fire = false;
    };
    requestAnimationFrame(tick);
  }

  // ---- Icons ------------------------------------------------------------------
  board(on) {
    this.boardOn = on;
    this.el.board.classList.toggle('on', on);
    this.cb.onBoard?.(on);
  }

  chatMenu(on) {
    this.el.chat.classList.toggle('hidden', !on);
    this.el.root.querySelector('[data-btn=chat]').classList.toggle('on', on);
  }
}

function ensureCss() {
  if ([...document.querySelectorAll('link[rel=stylesheet]')].some(l => /css\/touch\.css$/.test(l.getAttribute('href') || ''))) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = 'css/touch.css';
  document.head.appendChild(l);
}
