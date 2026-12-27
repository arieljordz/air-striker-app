import { clamp } from '../math';
import { createRng, nextRandom, randomRange, type Rng } from '../rng';
import type { Cut, Obstacle } from './types';

/** Small helpers for writing map files. They only make data. */

type Look = Pick<Obstacle, 'colour' | 'finish'>;

/** A box standing on `base`, instead of measured from its middle. */
export const block = (
  x: number, z: number, base: number, width: number, height: number, depth: number, yaw = 0, look: Look = {},
): Obstacle => ({ kind: 'box', x, y: base + height / 2, z, width, height, depth, yaw, ...look });

export const pillar = (x: number, z: number, base: number, radius: number, height: number, look: Look = {}): Obstacle => ({
  kind: 'cylinder', x, y: base + height / 2, z, radius, height, ...look,
});

/** Distance from a spot to the edge of the nearest cut. Negative inside one. */
export function toCut(cuts: readonly Cut[], x: number, z: number): number {
  let nearest = Infinity;
  for (const { path, width } of cuts) {
    path.forEach(([ax, az], i) => {
      const [bx, bz] = path[i + 1] ?? [ax, az];
      const long = (bx - ax) ** 2 + (bz - az) ** 2;
      const t = long ? clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / long, 0, 1) : 0;
      nearest = Math.min(nearest, Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t) - width / 2);
    });
  }
  return nearest;
}

/** The points of a path with another between each two. */
export const alongPath = (path: Cut['path']): Cut['path'] =>
  path.flatMap(([x, z], i): Cut['path'] => {
    const next = path[i + 1];
    return next ? [[x, z], [(x + next[0]) / 2, (z + next[1]) / 2]] : [[x, z]];
  });

/** Things spread over a map. `accept` turns down spots that would be in the way. */
export function scatter<T>(
  seed: number,
  count: number,
  radius: number,
  gap: number,
  accept: (x: number, z: number) => boolean,
  make: (x: number, z: number, rng: Rng) => T,
): T[] {
  const rng = createRng(seed);
  const spots: [number, number][] = [];
  const made: T[] = [];
  for (let tries = 0; made.length < count && tries < count * 60; tries++) {
    const angle = randomRange(rng, 0, Math.PI * 2);
    const away = Math.sqrt(nextRandom(rng)) * radius;
    const x = Math.round(Math.sin(angle) * away);
    const z = Math.round(Math.cos(angle) * away);
    if (!accept(x, z) || spots.some(([sx, sz]) => Math.hypot(sx - x, sz - z) < gap)) continue;
    spots.push([x, z]);
    made.push(make(x, z, rng));
  }
  return made;
}
