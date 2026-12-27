import { GROUND } from './const';
import type { Cut, Ground, LandFeature, MapData, Obstacle } from './maps/types';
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

/** One straight piece of a cut. */
interface Trench {
  cut: Cut;
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

/** What stands in one square of the map. Most squares are open sea. */
interface Cell {
  land: LandFeature[];
  trenches: Trench[];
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

const trenchesOf = ({ ground }: MapData): Trench[] =>
  (ground?.cuts ?? []).flatMap((cut) =>
    cut.path.slice(0, Math.max(1, cut.path.length - 1)).map(([ax, az], i) => {
      const [bx, bz] = cut.path[i + 1] ?? [ax, az];
      return { cut, ax, az, bx, bz };
    }),
  );

function distanceTo(t: Trench, x: number, z: number): number {
  const dx = t.bx - t.ax;
  const dz = t.bz - t.az;
  const long = dx * dx + dz * dz;
  const along = long ? clamp(((x - t.ax) * dx + (z - t.az) * dz) / long, 0, 1) : 0;
  return Math.hypot(x - t.ax - dx * along, z - t.az - dz * along);
}

/** Height of the cut ground at a distance from the middle of a trench, and from the middle of the map. */
function cutAt({ width, bank, floor }: Cut, { height, closes }: Ground, distance: number, out: number): number {
  const low = closes ? lerp(floor, height, smoothstep((out - closes[0]) / (closes[1] - closes[0]))) : floor;
  return lerp(low, height, smoothstep((distance - width / 2) / bank));
}

function buildIndex(map: MapData): Index {
  const half = Math.ceil((map.radius + 400) / CELL);
  const trenches = trenchesOf(map);
  const level = map.ground?.height ?? map.seaLevel;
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
      const middle = (t: Trench): number => distanceTo(t, (i + 0.5) * CELL, (j + 0.5) * CELL);
      const corner = CELL * Math.SQRT1_2;
      const near = trenches.filter((t) => middle(t) < t.cut.width / 2 + t.cut.bank + t.cut.wobble + corner);
      const out = Math.hypot((i + 0.5) * CELL, (j + 0.5) * CELL) + corner;
      const rims = near.map((t) => cutAt(t.cut, map.ground!, middle(t) + corner + t.cut.wobble, out));
      cells.push({ land, trenches: near, obstacles, top: Math.max(map.seaLevel, Math.min(level, ...rims), ...heights) });
    }
  }
  return { map, half, cells, open: { land: [], trenches: [], obstacles: [], top: Math.max(map.seaLevel, level) } };
}

/** Sorts a map into squares ahead of time, so the first tick on it is not slow. */
export const prepareTerrain = (map: MapData): void => void cellAt(map, 0, 0);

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
  const cell = cellAt(map, x, z);
  let best = map.seabed;
  if (map.ground) {
    best = map.ground.height;
    const out = cell.trenches.length && map.ground.closes ? Math.hypot(x, z) : 0;
    for (const t of cell.trenches) {
      const wander = t.cut.wobble ? noise(x / 85, z / 85, map.seed + 7) * t.cut.wobble : 0;
      best = Math.min(best, cutAt(t.cut, map.ground, distanceTo(t, x, z) + wander, out));
    }
  }
  for (const f of cell.land) {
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

/** True when nothing but level ground or sea reaches into this square. */
export function isLevel(map: MapData, x: number, z: number, size: number): boolean {
  for (let j = z + 1; j < z + size + CELL; j += CELL) {
    for (let i = x + 1; i < x + size + CELL; i += CELL) {
      const { land, trenches } = cellAt(map, Math.min(i, x + size), Math.min(j, z + size));
      if (land.length || trenches.length) return false;
    }
  }
  return true;
}

/** True when this spot is deep enough in a thick cloud to be hidden. */
export function inCloud({ cloudBanks }: MapData, x: number, y: number, z: number): boolean {
  for (const c of cloudBanks) {
    if (((x - c.x) ** 2 + (z - c.z) ** 2) / c.radius ** 2 + ((y - c.y) / c.height) ** 2 < 0.85) return true;
  }
  return false;
}

/** True when neither land nor obstacles stand between two spots. */
export function clearView(map: MapData, a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): boolean {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 20);
  for (let i = 1; i < steps; i++) {
    const x = lerp(a.x, b.x, i / steps);
    const y = lerp(a.y, b.y, i / steps);
    const z = lerp(a.z, b.z, i / steps);
    if (hitsObstacle(map, x, y, z, 1)) return false;
    if (!isAboveLand(map, x, y, z) && y < surfaceHeight(map, x, z)) return false;
  }
  return true;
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
