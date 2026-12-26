import { GROUND } from './const';
import type { LandFeature, MapData, Obstacle } from './maps/types';
import { clamp, lerp, smoothstep } from './math';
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

const CELL = 64;
/** Obstacles are also listed in cells this far away, so tests may use a ball up to this size. */
const OBSTACLE_REACH = 20;

/** What stands in one square of the map. Most squares are open sea. */
interface Cell {
  land: LandFeature[];
  obstacles: Obstacle[];
  /** Nothing in this square is higher than this. */
  top: number;
}

interface Index {
  map: MapData;
  half: number;
  cells: Cell[];
  open: Cell;
}

const indexes = new WeakMap<MapData, Index>();
let recent: Index | undefined;

const riseAt = (f: LandFeature, distance: number): number =>
  Math.pow(smoothstep(1 - distance / f.radius), f.sharpness);

function buildIndex(map: MapData): Index {
  const half = Math.ceil((map.radius + 400) / CELL);
  const cells: Cell[] = [];
  for (let j = -half; j < half; j++) {
    for (let i = -half; i < half; i++) {
      const away = (o: { x: number; z: number }): number =>
        Math.hypot(clamp(o.x, i * CELL, (i + 1) * CELL) - o.x, clamp(o.z, j * CELL, (j + 1) * CELL) - o.z);
      const land = map.land.filter((f) => away(f) < f.radius);
      const obstacles = map.obstacles.filter((o) => {
        const size = o.kind === 'box' ? Math.hypot(o.width, o.depth) / 2 : o.radius;
        return away(o) < size + OBSTACLE_REACH;
      });
      const heights = land.map((f) => map.seabed + (f.height - map.seabed + f.roughness) * riseAt(f, away(f)));
      cells.push({ land, obstacles, top: Math.max(map.seaLevel, ...heights) });
    }
  }
  return { map, half, cells, open: { land: [], obstacles: [], top: map.seaLevel } };
}

function cellAt(map: MapData, x: number, z: number): Cell {
  let index = recent;
  if (index?.map !== map) {
    index = indexes.get(map) ?? buildIndex(map);
    indexes.set(map, index);
    recent = index;
  }
  const i = Math.floor(x / CELL) + index.half;
  const j = Math.floor(z / CELL) + index.half;
  const size = index.half * 2;
  return i < 0 || j < 0 || i >= size || j >= size ? index.open : index.cells[j * size + i]!;
}

/** Quick test that a height is above everything nearby. False means "look closer". */
export const isAboveLand = (map: MapData, x: number, y: number, z: number): boolean => y > cellAt(map, x, z).top;

/** Land height including the seabed. Drawing and collision both use this. */
export function landHeight(map: MapData, x: number, z: number): number {
  let best = map.seabed;
  for (const f of cellAt(map, x, z).land) {
    const dx = x - f.x;
    const dz = z - f.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= f.radius * f.radius) continue;
    const rise = riseAt(f, Math.sqrt(d2));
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

/** True when a ball touches any obstacle. The radius may be up to 20 m. */
export function hitsObstacle(map: MapData, x: number, y: number, z: number, r: number): boolean {
  for (const o of cellAt(map, x, z).obstacles) if (touchesObstacle(o, x, y, z, r)) return true;
  return false;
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
