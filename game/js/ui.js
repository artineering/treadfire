// The menu screens: loading, title / join, pause, how to play and errors.
import { PAINTS, MAX_NAME } from './uiConst.js';

const $ = s => document.querySelector(s);
const ADJ = ['Dusty', 'Rusty', 'Lucky', 'Quiet', 'Grumpy', 'Brave', 'Sly', 'Jolly', 'Wobbly', 'Mighty', 'Sleepy', 'Rowdy', 'Nimble', 'Salty', 'Crafty', 'Plucky'];
const NOUN = ['Gecko', 'Badger', 'Kettle', 'Comet', 'Walrus', 'Coyote', 'Ferret', 'Anvil', 'Pelican', 'Beetle', 'Mole', 'Lantern', 'Otter', 'Jackal', 'Tortoise', 'Moth'];

export function randomName() {
  return `${ADJ[Math.floor(Math.random() * ADJ.length)]} ${NOUN[Math.floor(Math.random() * NOUN.length)]}`;
}

const SCREENS = ['loading', 'title', 'pause', 'how', 'error', 'settings', 'host'];

export class UI {
  constructor() {
    this.handlers = {};
    this.team = 'auto';
    this.paint = localStorage.getItem('tf.paint') || PAINTS[0];
    this.backTo = 'title';
    const name = $('#nameInput');
    name.value = localStorage.getItem('tf.name') || randomName();
    name.addEventListener('input', () => localStorage.setItem('tf.name', name.value.slice(0, MAX_NAME)));
    name.addEventListener('keydown', e => { if (e.key === 'Enter') this.emit('join'); });
    const sw = $('#paints');
    for (const c of PAINTS) {
      const b = document.createElement('button');
      b.style.background = c;
      b.title = 'Paint';
      b.setAttribute('aria-label', `Paint ${c}`);
      b.className = c === this.paint ? 'on' : '';
      b.onclick = () => {
        this.paint = c;
        localStorage.setItem('tf.paint', c);
        for (const o of sw.children) o.classList.toggle('on', o === b);
      };
      sw.appendChild(b);
    }
    for (const b of document.querySelectorAll('#teamSeg button')) {
      b.onclick = () => {
        this.team = b.dataset.team;
        for (const o of document.querySelectorAll('#teamSeg button')) o.classList.toggle('on', o === b);
      };
    }
    $('#joinBtn').onclick = () => this.emit('join');
    $('#resumeBtn').onclick = () => this.emit('resume');
    $('#leaveBtn').onclick = () => this.emit('leave');
    $('#retryBtn').onclick = () => this.emit('retry');
    $('#errTitleBtn').onclick = () => this.emit('leave');
    const how = from => { this.backTo = from; this.show('how'); };
    $('#howBtn').onclick = () => how('title');
    $('#howBtn2').onclick = () => how('pause');
    $('#howClose').onclick = () => this.show(this.backTo);
    $('#inviteBtn').onclick = async () => {
      const url = location.origin + location.pathname;
      try { await navigator.clipboard.writeText(url); $('#inviteBtn').textContent = 'Link copied'; }
      catch { $('#inviteBtn').textContent = url; }
      setTimeout(() => { $('#inviteBtn').textContent = 'Copy invite link'; }, 2500);
    };
  }

  on(name, fn) { this.handlers[name] = fn; return this; }
  emit(name, ...a) { this.handlers[name]?.(...a); }

  // Show one screen (or none, with null).
  show(name) {
    this.current = name;
    document.body.classList.toggle('menu', !!name);
    for (const s of SCREENS) $(`#${s}`).classList.toggle('hidden', s !== name);
  }

  progress(f, text) {
    $('#loading .fill').style.width = `${Math.round(f * 100)}%`;
    if (text) $('#loading .sub').textContent = text;
  }

  hello() {
    const name = $('#nameInput').value.trim().slice(0, MAX_NAME) || randomName();
    localStorage.setItem('tf.name', name);
    return { name, paint: Math.max(0, PAINTS.indexOf(this.paint)), team: this.team };
  }

  showTeamPick(on) { $('#teamField').classList.toggle('hidden', !on); }

  serverLine(text) { $('#serverLine').textContent = text; }

  error(what, detail, retry = true) {
    $('#error .what').textContent = what;
    $('#error .detail').textContent = detail || '';
    $('#retryBtn').classList.toggle('hidden', !retry);
    // With no Rejoin, there's always a way back.
    $('#errTitleBtn').classList.toggle('hidden', retry);
    this.show('error');
  }

  joinEnabled(on, label = 'Join match') {
    $('#joinBtn').disabled = !on;
    $('#joinBtn').textContent = label;
  }
}
