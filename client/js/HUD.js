import { VERSION } from './version.js';

export class HUD {
    constructor() {
        this.container = document.getElementById('hud');
        this.versionEl = document.getElementById('version');
        this.speedEl = document.getElementById('speed-indicator');
        this.cameraModeEl = document.getElementById('camera-mode');

        this.versionEl.textContent = `v${VERSION}`;
    }

    updateSpeed(speed) {
        this.speedEl.textContent = `Speed: ${speed.toFixed(1)}`;
    }

    updateCameraMode(firstPerson) {
        this.cameraModeEl.textContent = firstPerson ? '[1st Person] C to toggle' : '[3rd Person] C to toggle';
    }

    showInstructions(show) {
        const el = document.getElementById('instructions');
        if (el) el.style.display = show ? 'block' : 'none';
    }
}
