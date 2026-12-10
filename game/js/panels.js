// The Settings screen and the host's control panel. Both are plain DOM in
// index.html; these classes fill them in and send the changes on.
import { MAPS } from '../shared/maps.js';
import { MODE_NAMES, ROTATION } from '../shared/constants.js';

const $ = s => document.querySelector(s);

export class Settings {
  // ctx: { sound, input, touch, setQuality(q), setFps(on) }
  constructor(ctx) {
    this.ctx = ctx;
    this.quality = localStorage.getItem('tf.quality') || 'high';
    this.fps = localStorage.getItem('tf.fps') === '1';
    const range = (id, get, set) => {
      const el = $(id);
      el.value = get();
      el.addEventListener('input', () => set(Number(el.value)));
    };
    const check = (id, get, set) => {
      const el = $(id);
      el.checked = get();
      el.addEventListener('change', () => set(el.checked));
    };
    const { sound, input, touch } = ctx;
    // The sliders show what the sound engine actually uses.
    const vol = bus => () => sound?.vol?.[bus] ?? 1;
    range('#volMaster', vol('master'), v => sound?.setVolume('master', v));
    range('#volEffects', vol('effects'), v => sound?.setVolume('effects', v));
    range('#volMusic', vol('music'), v => sound?.setVolume('music', v));
    check('#optMute', () => !!sound?.muted, on => sound?.setMuted(on));
    range('#optSens', () => input.sens, v => { input.sens = v; localStorage.setItem('tf.sens', v); });
    check('#optInvert', () => input.invert, on => { input.invert = on; localStorage.setItem('tf.invert', on ? '1' : '0'); });
    range('#optTYaw', () => touch?.sensYaw ?? 1, v => { if (touch) touch.sensYaw = v; localStorage.setItem('tf.tsensYaw', v); });
    range('#optTDist', () => touch?.sensDist ?? 1, v => { if (touch) touch.sensDist = v; localStorage.setItem('tf.tsensDist', v); });
    check('#optSnap', () => touch?.snap ?? true, on => { if (touch) touch.snap = on; localStorage.setItem('tf.snap', on ? '1' : '0'); });
    check('#optFps', () => this.fps, on => { this.fps = on; localStorage.setItem('tf.fps', on ? '1' : '0'); ctx.setFps(on); });
    const segQ = $('#optQuality');
    const markQ = () => { for (const b of segQ.children) b.classList.toggle('on', b.dataset.q === this.quality); };
    for (const b of segQ.children) b.onclick = () => { this.quality = b.dataset.q; localStorage.setItem('tf.quality', this.quality); markQ(); ctx.setQuality(this.quality); };
    markQ();
  }

  // Refresh the boxes that can change elsewhere (M mutes).
  sync() { $('#optMute').checked = !!this.ctx.sound?.muted; }
}

export class HostPanel {
  // send(cmd, arg) sends a host command.
  constructor(send) {
    this.send = send;
    this.settings = null;
    const next = $('#hNext');
    for (const [map, mode] of uniquePicks()) {
      const o = document.createElement('option');
      o.value = `${map}:${mode}`;
      o.textContent = `${MAPS[map].name} · ${MODE_NAMES[mode]}`;
      next.appendChild(o);
    }
    const auto = document.createElement('option');
    auto.value = ''; auto.textContent = 'Next in the rotation';
    next.prepend(auto);
    next.onchange = () => {
      this.send('next', next.value); // '' goes back to the rotation
      if ($('#hLock').checked) this.send('lock', next.value || this.current);
    };
    $('#hLock').onchange = e => this.send('lock', e.target.checked ? (next.value || this.current) : '');
    $('#hBots').onchange = e => this.send('bots', e.target.checked);
    const count = $('#hCount');
    count.oninput = () => { $('#hCountV').textContent = count.value; };
    count.onchange = () => this.send('botCount', Number(count.value));
    for (const b of $('#hSkill').children) b.onclick = () => this.send('botSkill', b.dataset.s);
    $('#hHvb').onchange = e => this.send('hvb', e.target.checked);
    const pass = $('#hPass');
    pass.addEventListener('keydown', e => e.stopPropagation());
    pass.onchange = () => this.send('password', pass.value.trim());
    $('#hRestart').onclick = () => this.send('restart');
  }

  // From welcome.settings or a hostAck.
  set(settings, extra = {}) {
    if (settings) this.settings = settings;
    const s = this.settings;
    if (!s) return;
    $('#hBots').checked = !!s.bots;
    $('#hCount').value = s.target;
    $('#hCountV').textContent = s.target;
    for (const b of $('#hSkill').children) b.classList.toggle('on', b.dataset.s === s.skill);
    $('#hHvb').checked = !!s.hvb;
    if (document.activeElement !== $('#hPass')) $('#hPass').value = s.password || '';
    if ('locked' in extra) $('#hLock').checked = !!extra.locked;
    if ('picked' in extra && document.activeElement !== $('#hNext')) $('#hNext').value = extra.picked ? extra.picked.join(':') : '';
  }

  // The current pick (for "stay on this pick") and the players to kick.
  update(current, roster, meId) {
    this.current = current;
    const box = $('#hKick');
    const humans = roster.filter(r => !r[4] && r[0] !== meId);
    box.innerHTML = humans.length ? '<span class="lbl">Remove a player</span>' : '';
    for (const r of humans) {
      const b = document.createElement('button');
      b.textContent = r[1];
      b.onclick = () => { if (confirm(`Remove ${r[1]} from the arena?`)) this.send('kick', r[0]); };
      box.appendChild(b);
    }
  }
}

function uniquePicks() {
  const seen = new Set(), out = [];
  const all = [...ROTATION];
  for (const map of Object.keys(MAPS)) for (const mode of Object.keys(MODE_NAMES)) all.push([map, mode]);
  for (const p of all) { const k = p.join(':'); if (!seen.has(k)) { seen.add(k); out.push(p); } }
  return out;
}
