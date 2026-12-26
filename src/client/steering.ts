import { FLIGHT } from '../sim/const';
import type { Plane } from '../sim/flight';
import { clamp, wrapAngle } from '../sim/math';

const MOUSE_SENSITIVITY = 0.0022;
/** Furthest the aim point can be pulled from the nose, in radians. */
const MAX_AIM = 0.62;
const STICK_DEAD_ZONE = 0.08;

export interface Aim {
  yaw: number;
  pitch: number;
}

/** Moves the aim point with the mouse, keeping it on screen near the nose. */
export function moveAim(aim: Aim, plane: Plane, dx: number, dy: number): void {
  aim.yaw = wrapAngle(aim.yaw + dx * MOUSE_SENSITIVITY);
  aim.pitch -= dy * MOUSE_SENSITIVITY;
  holdAim(aim, plane);
}

export function holdAim(aim: Aim, plane: Plane): void {
  const x = wrapAngle(aim.yaw - plane.yaw);
  const y = aim.pitch - plane.pitch;
  const scale = Math.min(1, MAX_AIM / Math.max(1e-6, Math.hypot(x, y)));
  aim.yaw = wrapAngle(plane.yaw + x * scale);
  aim.pitch = clamp(plane.pitch + y * scale, -FLIGHT.maxPitch, FLIGHT.maxPitch);
}

/** The stick position that turns the plane towards the aim point without overshooting. */
export function steerTowards(aim: Aim, plane: Plane): { x: number; y: number } {
  return {
    x: clamp(wrapAngle(aim.yaw - plane.yaw) * 3.6 - plane.yawRate * 0.25, -1, 1),
    y: clamp((aim.pitch - plane.pitch) * 4.2 - plane.pitchRate * 0.25, -1, 1),
  };
}

/** Turns a thumb offset in pixels into steering: a small dead zone, then finer control near the middle. */
export function stickValue(dx: number, dy: number, radius: number): { x: number; y: number } {
  const length = Math.hypot(dx, dy) / radius;
  if (length < STICK_DEAD_ZONE) return { x: 0, y: 0 };
  const strength = Math.min(1, (length - STICK_DEAD_ZONE) / (1 - STICK_DEAD_ZONE)) ** 1.35;
  const scale = strength / (length * radius);
  return { x: dx * scale, y: -dy * scale };
}
