import * as THREE from 'three';

export class TankModel {
    constructor(teamColor = 0xFFFF00) {
        this.group = new THREE.Group();

        // Body
        const bodyGeo = new THREE.BoxGeometry(5, 1.5, 3.5);
        const bodyMat = new THREE.MeshPhongMaterial({
            color: teamColor,
            shininess: 30,
        });
        this.body = new THREE.Mesh(bodyGeo, bodyMat);
        this.body.position.y = 0.75;
        this.body.castShadow = true;
        this.body.receiveShadow = true;
        this.group.add(this.body);

        // Tracks (visual only)
        const trackGeo = new THREE.BoxGeometry(5.2, 0.6, 0.5);
        const trackMat = new THREE.MeshPhongMaterial({ color: 0x333333 });
        const leftTrack = new THREE.Mesh(trackGeo, trackMat);
        leftTrack.position.set(0, 0.3, 1.8);
        leftTrack.castShadow = true;
        this.group.add(leftTrack);

        const rightTrack = new THREE.Mesh(trackGeo, trackMat);
        rightTrack.position.set(0, 0.3, -1.8);
        rightTrack.castShadow = true;
        this.group.add(rightTrack);

        // Front arrow indicator (shows forward direction)
        const arrowShape = new THREE.Shape();
        arrowShape.moveTo(0, 0.8);
        arrowShape.lineTo(-0.6, -0.4);
        arrowShape.lineTo(0, 0);
        arrowShape.lineTo(0.6, -0.4);
        arrowShape.closePath();
        const arrowGeo = new THREE.ShapeGeometry(arrowShape);
        const arrowMat = new THREE.MeshBasicMaterial({ color: 0xFFFFFF, side: THREE.DoubleSide });
        this.arrow = new THREE.Mesh(arrowGeo, arrowMat);
        this.arrow.rotation.x = -Math.PI / 2; // lay flat on top of body
        this.arrow.rotation.z = -Math.PI / 2; // point along +X (forward)
        this.arrow.position.set(1.2, 1.55, 0); // on top of body, near front
        this.group.add(this.arrow);

        // Turret group (rotates independently)
        this.turret = new THREE.Group();
        this.turret.position.y = 1.5;

        // Turret head
        const turretGeo = new THREE.BoxGeometry(2, 1, 2);
        const turretMat = new THREE.MeshPhongMaterial({
            color: teamColor,
            shininess: 40,
        });
        this.turretHead = new THREE.Mesh(turretGeo, turretMat);
        this.turretHead.position.y = 0.5;
        this.turretHead.castShadow = true;
        this.turret.add(this.turretHead);

        // Barrel pivot — rotates on Z for pitch
        this.barrelPivot = new THREE.Group();
        this.barrelPivot.position.set(1, 0.5, 0); // pivot at front of turret head

        const barrelGeo = new THREE.CylinderGeometry(0.2, 0.25, 4, 8);
        const barrelMat = new THREE.MeshPhongMaterial({ color: 0x555555, shininess: 60 });
        this.barrel = new THREE.Mesh(barrelGeo, barrelMat);
        this.barrel.rotation.z = Math.PI / 2; // point forward along X
        this.barrel.position.set(1.5, 0, 0);  // offset from pivot
        this.barrel.castShadow = true;
        this.barrelPivot.add(this.barrel);
        this.turret.add(this.barrelPivot);

        this.group.add(this.turret);

        // Store color for later updates
        this._teamColor = teamColor;
    }

    setTeamColor(color) {
        this._teamColor = color;
        this.body.material.color.setHex(color);
        this.turretHead.material.color.setHex(color);
    }

    setPosition(x, y, z) {
        this.group.position.set(x, y, z);
    }

    setRotation(angle) {
        this.group.rotation.y = angle;
    }

    setTurretRotation(yaw, pitch = 0) {
        // Turret yaw is relative to body
        this.turret.rotation.y = yaw;
        // Barrel pitch — pivot rotates on Z axis to tilt up/down
        this.barrelPivot.rotation.z = pitch;
    }

    getBarrelTip() {
        const tip = new THREE.Vector3(4.5, 0.5, 0);
        this.turret.localToWorld(tip);
        return tip;
    }

    getBarrelDirection() {
        const dir = new THREE.Vector3(1, 0, 0);
        dir.applyQuaternion(this.turret.getWorldQuaternion(new THREE.Quaternion()));
        return dir.normalize();
    }

    dispose() {
        this.group.traverse((child) => {
            if (child.isMesh) {
                child.geometry.dispose();
                child.material.dispose();
            }
        });
    }
}
