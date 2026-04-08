import * as THREE from 'three';
import { moveBullet } from '/shared/physics.js';

const POOL_SIZE = 100;

export class BulletRenderer {
    constructor(scene) {
        this.scene = scene;
        this.pool = [];
        this.active = [];

        // Shared geometry and material
        this.geometry = new THREE.SphereGeometry(0.3, 6, 4);
        this.material = new THREE.MeshBasicMaterial({
            color: 0xFFFF66,
            emissive: 0xFFFF66,
        });

        // Trail material
        this.trailMaterial = new THREE.LineBasicMaterial({
            color: 0xFFAA33,
            transparent: true,
            opacity: 0.5,
        });

        // Pre-allocate pool
        for (let i = 0; i < POOL_SIZE; i++) {
            const group = new THREE.Group();

            const mesh = new THREE.Mesh(this.geometry, this.material);
            group.add(mesh);

            // Point light for bullet glow
            const light = new THREE.PointLight(0xFFAA33, 0.5, 10);
            group.add(light);

            group.visible = false;
            scene.add(group);

            this.pool.push({
                group,
                mesh,
                light,
                x: 0, y: 0, z: 0,
                vx: 0, vy: 0, vz: 0,
                age: 0,
                ownerId: -1,
                active: false,
            });
        }
    }

    spawn(x, y, z, vx, vy, vz, ownerId = -1) {
        // Find an inactive bullet from the pool
        let bullet = null;
        for (const b of this.pool) {
            if (!b.active) {
                bullet = b;
                break;
            }
        }
        if (!bullet) return null; // Pool exhausted

        bullet.x = x;
        bullet.y = y;
        bullet.z = z;
        bullet.vx = vx;
        bullet.vy = vy;
        bullet.vz = vz;
        bullet.age = 0;
        bullet.ownerId = ownerId;
        bullet.active = true;
        bullet.group.visible = true;
        bullet.group.position.set(x, y, z);

        this.active.push(bullet);
        return bullet;
    }

    update(dt, checkCollision) {
        const toRemove = [];

        for (let i = this.active.length - 1; i >= 0; i--) {
            const bullet = this.active[i];

            // Move bullet with gravity arc
            const alive = moveBullet(bullet, dt);

            // Update visual position
            bullet.group.position.set(bullet.x, bullet.y, bullet.z);

            // Check if bullet should be removed
            let remove = false;
            let hitPos = null;

            if (!alive) {
                remove = true;
            } else if (checkCollision) {
                const result = checkCollision(bullet);
                if (result) {
                    remove = true;
                    hitPos = { x: bullet.x, y: bullet.y, z: bullet.z };
                }
            }

            if (remove) {
                bullet.active = false;
                bullet.group.visible = false;
                this.active.splice(i, 1);

                if (hitPos) {
                    toRemove.push(hitPos);
                }
            }
        }

        return toRemove; // Positions where hits occurred (for effects)
    }

    clear() {
        for (const bullet of this.active) {
            bullet.active = false;
            bullet.group.visible = false;
        }
        this.active = [];
    }

    dispose() {
        this.geometry.dispose();
        this.material.dispose();
        this.trailMaterial.dispose();
        for (const b of this.pool) {
            this.scene.remove(b.group);
        }
    }
}
