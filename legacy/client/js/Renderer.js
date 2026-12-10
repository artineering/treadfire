import * as THREE from 'three';
import { CAMERA_DISTANCE, CAMERA_HEIGHT, CAMERA_LERP } from '/shared/constants.js';

export class Renderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.firstPerson = false;

        // Renderer
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.setClearColor(0x111122);

        // Scene
        this.scene = new THREE.Scene();
        this.scene.fog = new THREE.Fog(0x111122, 200, 500);

        // Camera
        this.camera = new THREE.PerspectiveCamera(
            60, window.innerWidth / window.innerHeight, 0.1, 1000
        );
        this.camera.position.set(0, CAMERA_HEIGHT, CAMERA_DISTANCE);

        // Target position for smooth camera
        this._cameraTarget = new THREE.Vector3();
        this._cameraLookAt = new THREE.Vector3();

        // Periscope camera (turret first-person view for aiming)
        this.periscopeCamera = new THREE.PerspectiveCamera(
            40, 1, 0.1, 800
        );
        this.showPeriscope = true;
        this._periscopeFrame = 0;

        // Lighting
        const ambientLight = new THREE.AmbientLight(0x334455, 0.6);
        this.scene.add(ambientLight);

        const dirLight = new THREE.DirectionalLight(0xFFEECC, 1.0);
        dirLight.position.set(100, 150, 80);
        dirLight.castShadow = true;
        dirLight.shadow.mapSize.width = 2048;
        dirLight.shadow.mapSize.height = 2048;
        dirLight.shadow.camera.near = 10;
        dirLight.shadow.camera.far = 500;
        dirLight.shadow.camera.left = -200;
        dirLight.shadow.camera.right = 200;
        dirLight.shadow.camera.top = 200;
        dirLight.shadow.camera.bottom = -200;
        this.scene.add(dirLight);

        // Hemisphere light for subtle ground bounce
        const hemiLight = new THREE.HemisphereLight(0x446688, 0x223311, 0.3);
        this.scene.add(hemiLight);

        // Sky dome (simple dark gradient)
        const skyGeo = new THREE.SphereGeometry(490, 32, 16);
        const skyMat = new THREE.MeshBasicMaterial({
            color: 0x111122,
            side: THREE.BackSide,
        });
        const sky = new THREE.Mesh(skyGeo, skyMat);
        this.scene.add(sky);

        // Resize handler
        window.addEventListener('resize', () => this._onResize());
    }

    toggleCamera() {
        this.firstPerson = !this.firstPerson;
        return this.firstPerson;
    }

    updateCamera(tankPosition, tankRotation, turretYaw, turretPitch = 0) {
        const baseY = (tankPosition.y || 0);

        // Always update periscope camera (turret first-person view)
        const periX = tankPosition.x + Math.cos(turretYaw) * 1.5;
        const periZ = tankPosition.z - Math.sin(turretYaw) * 1.5;
        const periY = baseY + 2.5;
        const lookDist = 100;
        const periLookX = periX + Math.cos(turretYaw) * lookDist * Math.cos(turretPitch);
        const periLookZ = periZ - Math.sin(turretYaw) * lookDist * Math.cos(turretPitch);
        const periLookY = periY + Math.sin(turretPitch) * lookDist;
        this.periscopeCamera.position.set(periX, periY, periZ);
        this.periscopeCamera.lookAt(periLookX, periLookY, periLookZ);

        if (this.firstPerson) {
            // First-person: directly at turret, no lerp
            this.camera.position.set(periX, periY, periZ);
            this.camera.lookAt(periLookX, periLookY, periLookZ);
            return;
        }

        // Third-person: behind and above tank, smooth follow
        const offsetX = -Math.cos(turretYaw) * CAMERA_DISTANCE;
        const offsetZ = Math.sin(turretYaw) * CAMERA_DISTANCE;

        this._cameraTarget.set(
            tankPosition.x + offsetX,
            baseY + CAMERA_HEIGHT + Math.sin(turretPitch) * 5,
            tankPosition.z + offsetZ
        );
        this._cameraLookAt.set(
            tankPosition.x + Math.cos(turretYaw) * 5,
            baseY + 2 + Math.sin(turretPitch) * 10,
            tankPosition.z - Math.sin(turretYaw) * 5
        );

        // Smooth follow in third person
        this.camera.position.lerp(this._cameraTarget, CAMERA_LERP);
        this.camera.lookAt(this._cameraLookAt);
    }

    render() {
        const w = window.innerWidth;
        const h = window.innerHeight;

        // Main view (full screen)
        this.renderer.setViewport(0, 0, w, h);
        this.renderer.setScissorTest(false);
        this.renderer.render(this.scene, this.camera);

        // Periscope PIP (bottom-right, only in 3rd person)
        // Render every 3rd frame with shadows disabled to save performance
        if (this.showPeriscope && !this.firstPerson) {
            this._periscopeFrame++;
            if (this._periscopeFrame % 3 === 0) {
                const pipSize = Math.min(200, Math.floor(w * 0.2));
                const pipX = w - pipSize - 16;
                const pipY = 16;

                this.renderer.setViewport(pipX, pipY, pipSize, pipSize);
                this.renderer.setScissor(pipX, pipY, pipSize, pipSize);
                this.renderer.setScissorTest(true);

                this.renderer.setClearColor(0x000000, 1);
                this.renderer.clear();
                this.renderer.setClearColor(0x111122, 1);

                // Disable shadows for PIP render
                this.renderer.shadowMap.enabled = false;
                this.renderer.render(this.scene, this.periscopeCamera);
                this.renderer.shadowMap.enabled = true;

                this.renderer.setScissorTest(false);
            }
        }
    }

    _onResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }
}
