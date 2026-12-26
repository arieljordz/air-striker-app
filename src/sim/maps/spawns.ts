import type { SpawnPoint } from './types';

/** Evenly spaced points on a circle, all facing the centre. */
export function ringSpawns(count: number, radius: number, height: number): SpawnPoint[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    const x = Math.sin(a) * radius;
    const z = Math.cos(a) * radius;
    return { x, y: height, z, yaw: Math.atan2(-x, z) };
  });
}
