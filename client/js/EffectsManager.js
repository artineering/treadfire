import * as THREE from 'three';

const MAX_EXPLOSIONS = 30;

export class EffectsManager {
    constructor(scene) {
        this.scene = scene;
        this.explosions = [];

        // Shared explosion geometry
        this.explosionGeo = new THREE.SphereGeometry(1, 8, 6);
    }

    spawnExplosion(x, y, z, size = 5, color = 0xFF6600) {
        if (this.explosions.length >= MAX_EXPLOSIONS) {
            const old = this.explosions.shift();
            this._removeExplosion(old);
        }

        // Core fireball
        const mat = new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: 1.0,
        });
        const mesh = new THREE.Mesh(this.explosionGeo.clone(), mat);
        mesh.position.set(x, Math.max(y, 0.5), z);
        mesh.scale.setScalar(0.1);
        this.scene.add(mesh);

        // Bright inner flash (white-yellow)
        const flashMat = new THREE.MeshBasicMaterial({
            color: 0xFFFF88,
            transparent: true,
            opacity: 1.0,
        });
        const flash = new THREE.Mesh(this.explosionGeo.clone(), flashMat);
        flash.position.set(x, Math.max(y, 0.5), z);
        flash.scale.setScalar(0.1);
        this.scene.add(flash);

        // Strong point light
        const light = new THREE.PointLight(color, 5, 60);
        light.position.set(x, Math.max(y, 1), z);
        this.scene.add(light);

        this.explosions.push({
            mesh,
            flash,
            light,
            age: 0,
            maxAge: 0.7,
            maxSize: size,
        });
    }

    spawnMuzzleFlash(x, y, z) {
        this.spawnExplosion(x, y, z, 0.8, 0xFFFF44);
    }

    update(dt) {
        for (let i = this.explosions.length - 1; i >= 0; i--) {
            const exp = this.explosions[i];
            exp.age += dt;

            const t = exp.age / exp.maxAge;

            if (t >= 1) {
                this._removeExplosion(exp);
                this.explosions.splice(i, 1);
                continue;
            }

            // Outer fireball — expands fast, fades slowly
            const scale = exp.maxSize * Math.min(1, t * 3);
            exp.mesh.scale.setScalar(scale);
            exp.mesh.material.opacity = Math.pow(1 - t, 1.5);

            // Inner flash — smaller, fades faster
            if (exp.flash) {
                const flashScale = exp.maxSize * 0.6 * Math.min(1, t * 5);
                exp.flash.scale.setScalar(flashScale);
                exp.flash.material.opacity = Math.pow(1 - t, 3);
            }

            // Light fades
            if (exp.light) {
                exp.light.intensity = 5 * Math.pow(1 - t, 2);
            }
        }
    }

    _removeExplosion(exp) {
        this.scene.remove(exp.mesh);
        exp.mesh.geometry.dispose();
        exp.mesh.material.dispose();
        if (exp.flash) {
            this.scene.remove(exp.flash);
            exp.flash.geometry.dispose();
            exp.flash.material.dispose();
        }
        if (exp.light) this.scene.remove(exp.light);
    }

    dispose() {
        for (const exp of this.explosions) {
            this._removeExplosion(exp);
        }
        this.explosions = [];
        this.explosionGeo.dispose();
    }
}
