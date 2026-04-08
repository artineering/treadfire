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

        if (this.firstPerson) {
            // First-person: directly at turret, no lerp (eliminates jerkiness)
            const camX = tankPosition.x + Math.cos(turretYaw) * 1.5;
            const camZ = tankPosition.z - Math.sin(turretYaw) * 1.5;
            const camY = baseY + 2.5;

            // Look far in turret direction, accounting for pitch
            const lookDist = 100;
            const lookX = camX + Math.cos(turretYaw) * lookDist * Math.cos(turretPitch);
            const lookZ = camZ - Math.sin(turretYaw) * lookDist * Math.cos(turretPitch);
            const lookY = camY + Math.sin(turretPitch) * lookDist;

            // Snap camera directly — no lerp in first person
            this.camera.position.set(camX, camY, camZ);
            this.camera.lookAt(lookX, lookY, lookZ);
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
        this.renderer.render(this.scene, this.camera);
    }

    _onResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }
}
