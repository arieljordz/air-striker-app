import { PerspectiveCamera } from 'three';
import type { Plane } from '../sim/flight';
import type { MapData } from '../sim/maps/types';
import { damp, lerp, wrapAngle } from '../sim/math';
import { surfaceHeight } from '../sim/terrain';

const FOLLOW = 5.5;
const DISTANCE = 21;
const BOOST_DISTANCE = 26;
const HEIGHT = 6;
const FOV = 62;
const BOOST_FOV = 80;

/** The parts of a plane that are drawn, blended between two ticks. */
export type PlaneView = Pick<Plane, 'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'roll' | 'speed'>;

export class ChaseCamera {
  readonly camera = new PerspectiveCamera(FOV, 1, 1, 9000);
  /** Looks at the plane from another side. Used on the title screen. */
  orbit = 0;
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private boost = 0;

  constructor(private readonly map: MapData) {}

  snap(p: PlaneView): void {
    this.yaw = p.yaw;
    this.pitch = p.pitch;
    this.roll = 0;
    this.boost = 0;
  }

  update(p: PlaneView, boosting: boolean, dt: number): void {
    const follow = damp(FOLLOW, dt);
    this.yaw += wrapAngle(p.yaw - this.yaw) * follow;
    this.pitch += (p.pitch - this.pitch) * follow;
    this.roll += (p.roll * 0.2 - this.roll) * follow;
    this.boost += ((boosting ? 1 : 0) - this.boost) * damp(3.5, dt);

    const yaw = this.yaw + this.orbit;
    const flat = Math.cos(this.pitch);
    const fx = Math.sin(yaw) * flat;
    const fy = Math.sin(this.pitch);
    const fz = -Math.cos(yaw) * flat;
    const distance = lerp(DISTANCE, BOOST_DISTANCE, this.boost);

    const cam = this.camera;
    cam.position.set(p.x - fx * distance, p.y - fy * distance + HEIGHT, p.z - fz * distance);
    cam.position.y = Math.max(cam.position.y, surfaceHeight(this.map, cam.position.x, cam.position.z) + 3);

    const ahead = this.orbit ? 0 : 60;
    cam.up.set(0, 1, 0);
    cam.lookAt(p.x + fx * ahead, p.y + fy * ahead + 2, p.z + fz * ahead);
    if (!this.orbit) cam.rotateZ(-this.roll);

    const fov = lerp(FOV, BOOST_FOV, this.boost);
    if (Math.abs(fov - cam.fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }
}
