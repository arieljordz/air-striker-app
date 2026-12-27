import { LAG } from './const';
import type { Fighter, World } from './state';

/** Where every plane was over the last few ticks, so a shot can be judged by what its shooter saw. */
export interface PastPlane {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  speed: number;
}

const FIELDS = 6;
const SLOTS = LAG.maxTicks + 2;

export const createPastPlane = (): PastPlane => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0 });

export function createPast(fighters: readonly Fighter[]): Float64Array {
  const past = new Float64Array(SLOTS * fighters.length * FIELDS);
  for (let slot = 0; slot < SLOTS; slot++) write(past, slot, fighters);
  return past;
}

function write(past: Float64Array, slot: number, fighters: readonly Fighter[]): void {
  let at = slot * fighters.length * FIELDS;
  for (const f of fighters) {
    past[at++] = f.x;
    past[at++] = f.y;
    past[at++] = f.z;
    past[at++] = f.yaw;
    past[at++] = f.pitch;
    past[at++] = f.speed;
  }
}

/** Call once per tick, after planes have moved. */
export const rememberPlanes = (world: World): void => write(world.past, world.tick % SLOTS, world.fighters);

/** The plane as it was `ticksAgo`, at most one tick beyond the limit on lag compensation. */
export function pastPlane(world: World, id: number, ticksAgo: number, out: PastPlane): PastPlane {
  const slot = (world.tick - ticksAgo + SLOTS * 2) % SLOTS;
  let at = (slot * world.fighters.length + id) * FIELDS;
  const { past } = world;
  out.x = past[at++]!;
  out.y = past[at++]!;
  out.z = past[at++]!;
  out.yaw = past[at++]!;
  out.pitch = past[at++]!;
  out.speed = past[at]!;
  return out;
}
