import { COMBAT } from './const';
import type { Plane } from './flight';
import { clamp, wrapAngle } from './math';
import type { Motion } from './state';

export interface Aim {
  yaw: number;
  pitch: number;
}

export interface Lead extends Aim {
  /** Bullet flight time in seconds. */
  time: number;
}

export const createMotion = (): Motion => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
export const createLead = (): Lead => ({ yaw: 0, pitch: 0, time: 0 });

/** The stick position that turns a plane towards an aim point without overshooting. */
export function steerTowards(aim: Aim, plane: Plane): { x: number; y: number } {
  return {
    x: clamp(wrapAngle(aim.yaw - plane.yaw) * 3.6 - plane.yawRate * 0.25, -1, 1),
    y: clamp((aim.pitch - plane.pitch) * 4.2 - plane.pitchRate * 0.25, -1, 1),
  };
}

export function motionOf(p: Pick<Plane, 'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'speed'>, out: Motion): Motion {
  const flat = Math.cos(p.pitch) * p.speed;
  out.x = p.x;
  out.y = p.y;
  out.z = p.z;
  out.vx = Math.sin(p.yaw) * flat;
  out.vy = Math.sin(p.pitch) * p.speed;
  out.vz = -Math.cos(p.yaw) * flat;
  return out;
}

/** Where to point so a bullet meets a target that keeps its course. Bullets carry the shooter's speed. */
export function leadShot(shooter: Motion, target: Motion, out: Lead): Lead {
  const x = target.x - shooter.x;
  const y = target.y - shooter.y;
  const z = target.z - shooter.z;
  const vx = target.vx - shooter.vx;
  const vy = target.vy - shooter.vy;
  const vz = target.vz - shooter.vz;
  // Two planes never close faster than a bullet flies, so `a` is negative and there is one meeting point
  const a = vx * vx + vy * vy + vz * vz - COMBAT.bulletSpeed ** 2;
  const b = 2 * (x * vx + y * vy + z * vz);
  const c = x * x + y * y + z * z;
  const t = (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a);
  const px = x + vx * t;
  const py = y + vy * t;
  const pz = z + vz * t;
  out.yaw = Math.atan2(px, -pz);
  out.pitch = Math.atan2(py, Math.hypot(px, pz));
  out.time = t;
  return out;
}

/** Angle between the nose and an aim direction. */
export function angleOff(p: Aim, aim: Aim): number {
  const cos =
    Math.sin(p.pitch) * Math.sin(aim.pitch) + Math.cos(p.pitch) * Math.cos(aim.pitch) * Math.cos(aim.yaw - p.yaw);
  return Math.acos(clamp(cos, -1, 1));
}
