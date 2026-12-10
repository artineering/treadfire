// The chat: a short fading feed above the radar, and on desktop an input line
// (Enter opens it, Enter sends, Esc cancels). Touch players send quick lines.
const $ = s => document.querySelector(s);
const LINES = 6;
const SHOW_FOR = 9000;     // ms a line stays before fading

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class Chat {
  constructor({ send, onOpen, onClose }) {
    this.feed = $('#chat');
    this.input = $('#chatInput');
    this.send = send;
    this.onOpen = onOpen;
    this.onClose = onClose;
    this.open = false;
    this.input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const text = this.input.value.trim();
        if (text) this.send(text);
        this.close();
      } else if (e.key === 'Escape') this.close();
    });
    this.input.addEventListener('blur', () => { if (this.open) this.close(); });
  }

  show() {
    if (this.open) return;
    this.open = true;
    document.body.classList.add('chatting');
    this.input.value = '';
    this.input.classList.remove('hidden');
    this.onOpen?.();
    // After this key event, so the Enter that opened it doesn't land in it.
    setTimeout(() => this.input.focus(), 0);
  }

  close() {
    if (!this.open) return;
    this.open = false;
    document.body.classList.remove('chatting');
    this.input.classList.add('hidden');
    this.input.blur();
    this.onClose?.();
  }

  // A line: from a player (name, color) or the system (name null).
  line(name, text, color) {
    const d = document.createElement('div');
    if (name) d.innerHTML = `<b style="color:${color || ''}">${esc(name)}</b>${esc(text)}`;
    else { d.className = 'sys'; d.textContent = text; }
    this.feed.appendChild(d);
    while (this.feed.children.length > LINES) this.feed.firstChild.remove();
    setTimeout(() => { d.style.opacity = '0'; }, SHOW_FOR);
    setTimeout(() => d.remove(), SHOW_FOR + 900);
  }

  clear() { this.feed.innerHTML = ''; this.close(); }
}
