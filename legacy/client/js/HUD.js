import { VERSION } from './version.js';

export class HUD {
    constructor() {
        this.container = document.getElementById('hud');
        this.versionEl = document.getElementById('version');
        this.speedEl = document.getElementById('speed-indicator');
        this.cameraModeEl = document.getElementById('camera-mode');
        this.reloadFill = document.getElementById('reload-fill');

        this.versionEl.textContent = `v${VERSION}`;
    }

    updateSpeed(speed) {
        this.speedEl.textContent = `Speed: ${speed.toFixed(1)}`;
    }

    updateCameraMode(firstPerson) {
        this.cameraModeEl.textContent = firstPerson ? '[1st Person] C to toggle' : '[3rd Person] C to toggle';
    }

    updateReload(cooldown, maxCooldown) {
        const ready = Math.max(0, 1 - cooldown / maxCooldown);
        this.reloadFill.style.width = `${ready * 100}%`;
        this.reloadFill.style.background = ready >= 1 ? '#FFD700' : '#888';
    }

    showInstructions(show) {
        const el = document.getElementById('instructions');
        if (el) el.style.display = show ? 'block' : 'none';
    }
}
