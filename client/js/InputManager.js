export class InputManager {
    constructor(canvas) {
        this.canvas = canvas;
        this.keys = {};
        this.mouseX = 0;
        this.mouseY = 0;
        this.mouseDeltaX = 0;
        this.mouseDeltaY = 0;
        this.mouseDown = false;
        this.locked = false;

        window.addEventListener('keydown', (e) => {
            this.keys[e.code] = true;
            if (e.code === 'KeyC') {
                this.onToggleCamera?.();
            }
        });

        window.addEventListener('keyup', (e) => {
            this.keys[e.code] = false;
        });

        canvas.addEventListener('mousedown', (e) => {
            if (!this.locked) {
                canvas.requestPointerLock();
                return;
            }
            if (e.button === 0) this.mouseDown = true;
        });

        canvas.addEventListener('mouseup', (e) => {
            if (e.button === 0) this.mouseDown = false;
        });

        document.addEventListener('pointerlockchange', () => {
            this.locked = document.pointerLockElement === canvas;
            this.onPointerLockChange?.(this.locked);
        });

        document.addEventListener('mousemove', (e) => {
            if (this.locked) {
                this.mouseDeltaX += e.movementX;
                this.mouseDeltaY += e.movementY;
            }
        });
    }

    get forward() { return this.keys['KeyW'] || this.keys['ArrowUp'] || false; }
    get backward() { return this.keys['KeyS'] || this.keys['ArrowDown'] || false; }
    get left() { return this.keys['KeyA'] || this.keys['ArrowLeft'] || false; }
    get right() { return this.keys['KeyD'] || this.keys['ArrowRight'] || false; }
    get jump() { return this.keys['Space'] || false; }
    get shoot() { return this.mouseDown; }

    consumeMouseDelta() {
        const dx = this.mouseDeltaX;
        const dy = this.mouseDeltaY;
        this.mouseDeltaX = 0;
        this.mouseDeltaY = 0;
        return { dx, dy };
    }
}
