let nextBulletId = 1;

export class Bullet {
    constructor(ownerId, x, y, z, vx, vy, vz) {
        this.id = nextBulletId++;
        this.ownerId = ownerId;
        this.x = x;
        this.y = y;
        this.z = z;
        this.vx = vx;
        this.vy = vy;
        this.vz = vz;
        this.age = 0;
        this.active = true;
    }
}
