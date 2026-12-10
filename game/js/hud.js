// The HUD over the canvas: score and timer, kill feed, health and mod chip,
// ping, the marker readout, hints, the death and round-over cards, the
// scoreboard and the countdown / GO stamp. All plain DOM.
import { MODS, TEAMS, PAINTS, TICK_RATE, SHELL, MODE_NAMES } from '../shared/constants.js';
import { MAPS } from '../shared/maps.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TIPS = [
  ['High arc (Q) drops shells behind cover.', 'High arc (ARC) drops shells behind cover.'],
  'The ring is the blast: tanks inside it take damage.',
  'Lead moving tanks by about two tank lengths at 60 m.',
  'Crates respawn 20 s after pickup.',
  'A direct hit does 55 damage on either arc.',
  ['Right mouse zooms in for long shots.', 'ZOOM looks further, for long shots.'],
];
// [desktop, touch] pairs pick by the controls in use.
const tipText = t => (Array.isArray(t) ? t[document.body.classList.contains('touch') ? 1 : 0] : t);

export class Hud {
  constructor() {
    this.root = $('#hud');
    this.feed = $('#feed');
    this.health = $('.health .fill');
    this.shieldBar = $('.health .shield');
    this.hpNum = $('.health .num');
    this.mod = $('#modChip');
    this.ping = $('#ping');
    this.timer = $('#timer');
    this.score = $('#scoreText');
    this.readout = $('#readout');
    this.reloadFill = $('#readout .reload .fill');
    this.dist = $('#readout .dist');
    this.chip = $('#readout .chip');
    this.toast = $('#readout .toast');
    this.stamp = $('#stamp');
    this.vignette = $('#vignette');
    this.arrow = $('#hitArrow');
    this.takeAim = $('#takeAim');
    this.hint = $('#hint');
    this.center = $('#centerMsg');
    this.board = $('#scoreboard');
    this.death = $('#death');
    this.roundEnd = $('#roundEnd');
    this.toastUntil = 0;
    this.vig = 0;
    this.arrowT = 0;
    this.arrowAngle = 0;
    this.hintKey = null;
    this.hintUntil = 0;
    this.lastCount = -1;
    this.roster = [];
    this.match = null;
  }

  show(on) {
    this.root.classList.toggle('hidden', !on);
    if (!on) { this.readout.classList.add('hidden'); this.death.classList.add('hidden'); this.board.classList.add('hidden'); this.roundEnd.classList.add('hidden'); }
  }

  name(id) { const p = this.roster.find(r => r[0] === id); return p ? p[1] : 'someone'; }
  colorOf(id) {
    const p = this.roster.find(r => r[0] === id);
    if (!p) return '#F4EBDD';
    return p[3] ? TEAMS[p[3]].color : PAINTS[p[2]] || PAINTS[0];
  }

  feedLine(html, me = false) {
    const d = document.createElement('div');
    d.innerHTML = html;
    if (me) d.className = 'me';
    this.feed.prepend(d);
    while (this.feed.children.length > 5) this.feed.lastChild.remove();
    setTimeout(() => { d.style.opacity = '0'; }, 6000);
    setTimeout(() => d.remove(), 6700);
  }

  who(id) { return `<span style="color:${this.colorOf(id)}">${esc(this.name(id))}</span>`; }

  onKill(e, meId) {
    const mine = e.k === meId || e.v === meId;
    if (e.how === 'selfDestruct') this.feedLine(`${this.who(e.v)} self-destructed`, mine);
    else if (!e.k || e.k === e.v) this.feedLine(`${this.who(e.v)} caught their own blast`, mine);
    else this.feedLine(`${this.who(e.k)}${e.lob ? '<span class="lob">LOB</span>' : ' ▸ '}${this.who(e.v)}`, mine);
  }

  notice(text) { this.feedLine(esc(text)); }

  setRoster(p) { this.roster = p; }

  // Called every frame with the predicted own state and server `me`.
  update(me, st, T, rtt) {
    if (st) {
      const hp = Math.max(0, Math.ceil(st.hp));
      this.health.style.width = `${hp}%`;
      this.health.classList.toggle('low', hp <= 30);
      this.hpNum.textContent = hp;
      this.shieldBar.style.width = `${Math.min(100, (st.shield / 80) * 100)}%`;
      if (st.mod) {
        const m = MODS[st.mod];
        this.mod.classList.remove('hidden');
        this.mod.querySelector('.badge').style.background = m.color;
        this.mod.querySelector('.name').textContent = m.name;
        this.mod.querySelector('.left').textContent = `${Math.ceil(st.modT)} s`;
        this.mod.classList.toggle('blink', st.modT < 3);
      } else this.mod.classList.add('hidden');
    }
    const ms = Math.round(rtt * 1000);
    this.ping.textContent = `${ms} ms`;
    this.ping.classList.toggle('bad', ms > 180);
    // Timer.
    if (this.match) {
      const left = Math.max(0, (this.match.endsAt - T) / TICK_RATE);
      const playing = this.match.phase === 'playing';
      if (this.match.phase === 'waiting') this.timer.textContent = 'Waiting for players';
      else {
        // Round up, so the clock agrees with the countdown stamp.
        const L = Math.ceil(left), m = Math.floor(L / 60), s = L % 60;
        this.timer.textContent = `${m}:${String(s).padStart(2, '0')}`;
      }
      this.timer.classList.toggle('late', playing && left <= 30);
      // Countdown and GO.
      if (this.match.phase === 'countdown') {
        const c = Math.ceil(left);
        if (c !== this.lastCount && c > 0) { this.lastCount = c; this.stampText(String(c)); this.onBeep?.(false); }
      } else if (playing && this.lastCount > 0) {
        this.lastCount = -1;
        this.stampText('GO');
        this.onBeep?.(true);
      }
    }
    // Hit feedback decay.
    this.vig = Math.max(0, this.vig - 1 / 60 * 2.5);
    this.vignette.style.opacity = this.vig.toFixed(2);
    this.arrowT = Math.max(0, this.arrowT - 1 / 60);
    this.arrow.style.opacity = Math.min(1, this.arrowT * 2).toFixed(2);
    if (this.hintKey && performance.now() > this.hintUntil) this.clearHint();
  }

  scoreLine(meId, ts) {
    if (!this.match) return;
    if (this.match.mode === 'beacon') {
      const s = ts || this.match.teamScores || { rust: 0, teal: 0 };
      this.score.innerHTML = `<span class="rust">RUST ${s.rust ?? 0}</span> · <span class="teal">${s.teal ?? 0} TEAL</span>`;
      return;
    }
    const list = this.roster.filter(r => !r[10]).slice().sort((a, b) => b[5] - a[5]);
    const i = list.findIndex(r => r[0] === meId);
    if (i < 0) { this.score.textContent = ''; return; }
    const lead = list[0];
    const mine = list[i];
    this.score.innerHTML = i === 0
      ? `Scrap ${mine[5]} · <span style="color:var(--amber)">1st</span>${list[1] ? ` · ${esc(list[1][1])} ${list[1][5]}` : ''}`
      : `Scrap ${mine[5]} · ${ordinal(i + 1)} · ${esc(lead[1])} ${lead[5]}`;
  }

  // The marker readout beside the pip (screen x, y), or hidden.
  readoutAt(x, y, st, dist) {
    if (x === null) { this.readout.classList.add('hidden'); return; }
    this.readout.classList.remove('hidden');
    this.readout.style.left = `${x}px`;
    this.readout.style.top = `${y}px`;
    const full = st.mod === 'twin' ? SHELL.reloadTwin : SHELL.reload;
    const f = st.reload > 0 ? 1 - st.reload / full : 1;
    this.reloadFill.style.strokeDashoffset = `${(1 - f) * 56.55}`;
    this.dist.textContent = `${Math.round(dist)} m`;
    this.chip.textContent = st.arc === 'high' ? 'HIGH' : 'LOW';
    this.chip.classList.toggle('high', st.arc === 'high');
    if (performance.now() > this.toastUntil) this.toast.textContent = '';
  }

  toastText(text, ms = 2000) { this.toast.textContent = text; this.toastUntil = performance.now() + ms; }

  // A number pop at a screen point ("−55", "+1 scrap") that rises and fades.
  pop(text, x, y, cls = '') {
    const d = document.createElement('div');
    d.className = `pop ${cls}`;
    d.textContent = text;
    d.style.left = `${x}px`; d.style.top = `${y}px`;
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1000);
  }

  stampText(text) {
    this.stamp.textContent = text;
    this.stamp.classList.remove('show');
    void this.stamp.offsetWidth;
    this.stamp.classList.add('show');
  }

  // Hit from world direction (relative angle on screen, 0 = ahead).
  hurt(amount, angle) {
    this.vig = Math.min(1, this.vig + amount / 40);
    if (angle !== null) {
      this.arrowT = 1.2;
      const r = 90;
      this.arrow.style.transform = `translate(-50%, -50%) rotate(${angle}rad) translate(0, -${r}px)`;
    }
  }

  setTakeAim(on) { this.takeAim.classList.toggle('hidden', !on); }

  showHint(key, text, ms = 8000) {
    if (localStorage.getItem(`tf.hint.${key}`)) return false;
    this.hintKey = key;
    this.hint.textContent = text;
    this.hint.classList.remove('hidden');
    this.hint.style.opacity = '1';
    this.hintUntil = performance.now() + ms;
    return true;
  }

  doneHint(key) {
    localStorage.setItem(`tf.hint.${key}`, '1');
    if (this.hintKey === key) this.clearHint();
  }

  clearHint() {
    if (this.hintKey) localStorage.setItem(`tf.hint.${this.hintKey}`, '1');
    this.hintKey = null;
    this.hint.style.opacity = '0';
    setTimeout(() => { if (!this.hintKey) this.hint.classList.add('hidden'); }, 500);
  }

  // Put a hint away unseen (it comes back later), e.g. when the round ends.
  dropHint() {
    if (!this.hintKey) return;
    this.hintKey = null;
    this.hint.style.opacity = '0';
    setTimeout(() => { if (!this.hintKey) this.hint.classList.add('hidden'); }, 500);
  }

  centerText(text) {
    this.center.classList.toggle('hidden', !text);
    this.center.textContent = text || '';
  }

  showDeath(on, killerId, secs, meId) {
    this.death.classList.toggle('hidden', !on);
    // Name tags would sit on top of the card's text.
    document.body.classList.toggle('dead', on);
    if (!on) return;
    const by = this.death.querySelector('.by');
    if (killerId > 0 && killerId !== meId) by.innerHTML = `by ${this.who(killerId)}`;
    // killerId -1: you self-destructed.
    else by.textContent = killerId === meId ? 'by your own shell' : killerId === -1 ? 'You self-destructed' : '';
    this.death.querySelector('.count').textContent = secs > 0 ? `Back in ${Math.ceil(secs)}` : '';
    if (!this.death.dataset.tip) this.death.dataset.tip = tipText(TIPS[Math.floor(Math.random() * TIPS.length)]);
    this.death.querySelector('.tip').textContent = this.death.dataset.tip;
  }

  clearDeathTip() { delete this.death.dataset.tip; }

  // Roster rows best first: by caps in Beacon Run, by scrap otherwise, then kills.
  ranked() {
    const beacon = this.match?.mode === 'beacon';
    // The server's order (modes/Brawl.js ranked()): fewer deaths breaks a tie.
    return this.roster.filter(r => !r[10]).slice().sort((a, b) => (beacon ? (b[8] - a[8]) || (b[6] - a[6]) : (b[5] - a[5]) || (a[7] - b[7])) || (a[0] - b[0]));
  }

  showBoard(on, meId) {
    if (this.match?.phase === 'roundEnd') on = false;  // the results have their own table
    this.board.classList.toggle('hidden', !on);
    if (!on) return;
    const beacon = this.match?.mode === 'beacon';
    this.board.querySelector('.pts').textContent = beacon ? 'Caps' : 'Scrap';
    const list = this.ranked();
    this.board.querySelector('tbody').innerHTML = list.map((r, i) => {
      const color = r[3] ? TEAMS[r[3]].color : PAINTS[r[2]] || PAINTS[0];
      return `<tr class="${r[0] === meId ? 'me' : ''}"><td>${i + 1}</td><td><span class="dot" style="background:${color}"></span>${esc(r[1])}${r[4] ? '<span class="tag">BOT</span>' : ''}</td><td>${beacon ? r[8] : r[5]}</td><td>${r[6]}</td><td>${r[7]}</td><td>${r[4] ? '' : r[9]}</td></tr>`;
    }).join('');
  }

  showRoundEnd(m, T, meId) {
    const on = m && m.phase === 'roundEnd';
    this.roundEnd.classList.toggle('hidden', !on);
    document.body.classList.toggle('results', !!on);
    if (!on) return;
    const r = m.result || {};
    const banner = this.roundEnd.querySelector('.banner');
    banner.textContent = r.text || 'Round over';
    banner.style.color = r.team ? TEAMS[r.team].color : 'var(--amber)';
    this.roundEnd.querySelector('.awards').innerHTML = (m.awards || []).map(a => `<div><b>${esc(a.name)}</b> · ${this.who(a.who)}${a.value ? ` · ${esc(a.value)}` : ''}</div>`).join('');
    // The top three, and your own row (with your place) when you're further down.
    const list = this.ranked(), beacon = m.mode === 'beacon';
    const mine = list.findIndex(r => r[0] === meId);
    const rows = list.map((r, i) => [r, i]).filter(([, i]) => i < 3 || i === mine);
    this.roundEnd.querySelector('.ranks').innerHTML = rows.map(([r, i]) => {
      const color = r[3] ? TEAMS[r[3]].color : PAINTS[r[2]] || PAINTS[0];
      return `<div class="${i === mine ? 'me' : ''}"><span class="n">${ordinal(i + 1)}</span><span class="dot" style="background:${color}"></span><span class="who">${esc(r[1])}</span><span class="pts">${beacon ? `${r[8]} ${r[8] === 1 ? 'cap' : 'caps'}` : `${r[5]} scrap · ${r[7]} ${r[7] === 1 ? 'death' : 'deaths'}`}</span></div>`;
    }).join('');
    const left = Math.max(0, Math.ceil((m.endsAt - T) / TICK_RATE));
    this.roundEnd.querySelector('.next').textContent = m.next ? `Next: ${MAPS[m.next[0]]?.name} · ${MODE_NAMES[m.next[1]]} in ${left}` : `Next round in ${left}`;
  }
}

function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

