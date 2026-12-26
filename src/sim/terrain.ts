import { GROUND } from './const';
import type { MapData, Obstacle } from './maps/types';
import { lerp, smoothstep } from './math';
import { hash2 } from './rng';

/** Smooth bumps from -1 to 1. */
function noise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const u = smoothstep(x - ix);
  const v = smoothstep(z - iz);
  const top = lerp(hash2(ix, iz, seed), hash2(ix + 1, iz, seed), u);
  const bottom = lerp(hash2(ix, iz + 1, seed), hash2(ix + 1, iz + 1, seed), u);
  return lerp(top, bottom, v) * 2 - 1;
}

/** Land height including the seabed. Drawing and collision both use this. */
export function landHeight(map: MapData, x: number, z: number): number {
  let best = map.seabed;
  for (const f of map.land) {
    const dx = x - f.x;
    const dz = z - f.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= f.radius * f.radius) continue;
    const rise = Math.pow(smoothstep(1 - Math.sqrt(d2) / f.radius), f.sharpness);
    const scale = f.radius * 0.28;
    const bumps = noise(x / scale, z / scale, map.seed) * f.roughness * rise;
    best = Math.max(best, map.seabed + (f.height - map.seabed) * rise + bumps);
  }
  return best;
}

/** Height of whatever a plane would meet first: land or sea. */
export const surfaceHeight = (map: MapData, x: number, z: number): number =>
  Math.max(map.seaLevel, landHeight(map, x, z));

/** Steepness of the surface, as rise over run. */
export function surfaceSlope(map: MapData, x: number, z: number): number {
  const s = GROUND.slopeSample;
  const dx = surfaceHeight(map, x + s, z) - surfaceHeight(map, x - s, z);
  const dz = surfaceHeight(map, x, z + s) - surfaceHeight(map, x, z - s);
  return Math.hypot(dx, dz) / (2 * s);
}

/** True when a ball at this position touches the obstacle. */
export function touchesObstacle(o: Obstacle, x: number, y: number, z: number, r: number): boolean {
  const dx = x - o.x;
  const dy = y - o.y;
  const dz = z - o.z;
  if (o.kind === 'sphere') return dx * dx + dy * dy + dz * dz < (o.radius + r) ** 2;
  let outX: number;
  let outZ = 0;
  if (o.kind === 'cylinder') {
    outX = Math.max(0, Math.hypot(dx, dz) - o.radius);
  } else {
    const c = Math.cos(o.yaw);
    const s = Math.sin(o.yaw);
    outX = Math.max(0, Math.abs(dx * c - dz * s) - o.width / 2);
    outZ = Math.max(0, Math.abs(dx * s + dz * c) - o.depth / 2);
  }
  const outY = Math.max(0, Math.abs(dy) - o.height / 2);
  return outX * outX + outY * outY + outZ * outZ < r * r;
}
