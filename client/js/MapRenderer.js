import * as THREE from 'three';

export class MapRenderer {
    constructor(scene) {
        this.scene = scene;
        this.meshes = [];
    }

    load(mapData) {
        this.clear();

        // Ground plane
        const groundGeo = new THREE.PlaneGeometry(mapData.width, mapData.height);
        const groundMat = new THREE.MeshPhongMaterial({
            color: 0x1a3a1a,
            side: THREE.DoubleSide,
        });
        const ground = new THREE.Mesh(groundGeo, groundMat);
        ground.rotation.x = -Math.PI / 2;
        ground.receiveShadow = true;
        this.scene.add(ground);
        this.meshes.push(ground);

        // Grid lines
        const gridHelper = new THREE.GridHelper(
            mapData.width, 40,
            0x0a2a0a, 0x0a2a0a
        );
        gridHelper.position.y = 0.01;
        this.scene.add(gridHelper);
        this.meshes.push(gridHelper);

        // Arena boundary walls
        const wallHeight = 15;
        const wallThickness = 2;
        const halfW = mapData.width / 2;
        const halfH = mapData.height / 2;
        const wallMat = new THREE.MeshPhongMaterial({ color: 0x444444 });

        const walls = [
            { x: 0, z: -halfH, w: mapData.width + wallThickness * 2, d: wallThickness },
            { x: 0, z: halfH, w: mapData.width + wallThickness * 2, d: wallThickness },
            { x: -halfW, z: 0, w: wallThickness, d: mapData.height },
            { x: halfW, z: 0, w: wallThickness, d: mapData.height },
        ];

        for (const w of walls) {
            const geo = new THREE.BoxGeometry(w.w, wallHeight, w.d);
            const mesh = new THREE.Mesh(geo, wallMat);
            mesh.position.set(w.x, wallHeight / 2, w.z);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            this.scene.add(mesh);
            this.meshes.push(mesh);
        }

        // Obstacles
        for (const obs of mapData.obstacles) {
            let mesh;
            switch (obs.type) {
                case 'box':
                    mesh = this._createBox(obs);
                    break;
                case 'pyramid':
                    mesh = this._createPyramid(obs);
                    break;
                case 'wall':
                    mesh = this._createWall(obs);
                    break;
                case 'teleporter':
                    mesh = this._createTeleporter(obs);
                    break;
            }
            if (mesh) {
                this.scene.add(mesh);
                this.meshes.push(mesh);
            }
        }

        // Team bases
        for (const base of (mapData.teamBases || [])) {
            this._createBase(base);
        }
    }

    _createBox(obs) {
        const geo = new THREE.BoxGeometry(obs.width, obs.height, obs.depth);
        const mat = new THREE.MeshPhongMaterial({
            color: 0x666688,
            shininess: 10,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(obs.x, obs.height / 2, obs.z);
        mesh.rotation.y = obs.rotation || 0;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    _createPyramid(obs) {
        const geo = new THREE.ConeGeometry(obs.baseSize / 2, obs.height, 4);
        const mat = new THREE.MeshPhongMaterial({
            color: 0x998866,
            shininess: 10,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(obs.x, obs.height / 2, obs.z);
        mesh.rotation.y = (obs.rotation || 0) + Math.PI / 4;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    _createWall(obs) {
        const geo = new THREE.BoxGeometry(obs.length, obs.height, 1);
        const mat = new THREE.MeshPhongMaterial({
            color: 0x777777,
            shininess: 10,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(obs.x, obs.height / 2, obs.z);
        mesh.rotation.y = obs.rotation || 0;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    _createTeleporter(obs) {
        const group = new THREE.Group();

        // Two poles
        const poleGeo = new THREE.CylinderGeometry(0.3, 0.3, 10, 8);
        const poleMat = new THREE.MeshPhongMaterial({ color: 0xFFAA00 });

        const pole1 = new THREE.Mesh(poleGeo, poleMat);
        pole1.position.set(-2, 5, 0);
        group.add(pole1);

        const pole2 = new THREE.Mesh(poleGeo, poleMat);
        pole2.position.set(2, 5, 0);
        group.add(pole2);

        // Glowing plane between poles
        const planeGeo = new THREE.PlaneGeometry(4, 10);
        const planeMat = new THREE.MeshBasicMaterial({
            color: 0x00AAFF,
            transparent: true,
            opacity: 0.4,
            side: THREE.DoubleSide,
        });
        const plane = new THREE.Mesh(planeGeo, planeMat);
        plane.position.y = 5;
        group.add(plane);

        group.position.set(obs.x, 0, obs.z);
        group.rotation.y = obs.rotation || 0;

        return group;
    }

    _createBase(base) {
        const TEAM_COLORS = {
            1: 0xFF3333, 2: 0x33FF33, 3: 0x3388FF, 4: 0xAA33FF
        };
        const color = TEAM_COLORS[base.team] || 0xFFFFFF;

        const geo = new THREE.PlaneGeometry(base.size, base.size);
        const mat = new THREE.MeshPhongMaterial({
            color,
            transparent: true,
            opacity: 0.3,
            side: THREE.DoubleSide,
            emissive: color,
            emissiveIntensity: 0.3,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(base.x, 0.05, base.z);
        this.scene.add(mesh);
        this.meshes.push(mesh);
    }

    clear() {
        for (const mesh of this.meshes) {
            this.scene.remove(mesh);
            if (mesh.traverse) {
                mesh.traverse((child) => {
                    if (child.isMesh) {
                        child.geometry.dispose();
                        child.material.dispose();
                    }
                });
            } else if (mesh.geometry) {
                mesh.geometry.dispose();
                mesh.material.dispose();
            }
        }
        this.meshes = [];
    }
}
