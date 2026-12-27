import { DT, ROUND, STORM, stormTimes } from './const';
import type { MapData } from './maps/types';
import { clamp01, lerp } from './math';
import { nextRandom, type Rng } from './rng';
import type { Storm, World } from './state';

export const timeOf = (world: World): number => world.tick * DT;

/** Picks where the round will end. Every choice is a place the map marks as safe to fly. */
export function createStorm(map: MapData, rng: Rng): Storm {
  const end = map.stormEnds[Math.floor(nextRandom(rng) * map.stormEnds.length)]!;
  return { active: false, x: 0, z: 0, radius: map.radius + STORM.startMargin, endX: end.x, endZ: end.z, damage: 0 };
}

/** Health lost per second by every plane, wherever it is, in the last part of a round. */
export const finalLoss = (time: number, finalAt: number = STORM.finalAt): number =>
  time < finalAt ? 0 : STORM.finalLoss + (time - finalAt) * STORM.finalLossGrowth;

export const outsideStorm = (storm: Storm, x: number, z: number): boolean =>
  storm.active && Math.hypot(x - storm.x, z - storm.z) > storm.radius;

/** Puts the storm wall where it belongs at this moment of the round. */
export function placeStorm(world: World): void {
  const { storm, map } = world;
  const time = timeOf(world);
  const { startAt, closedAt } = stormTimes(world.pace);
  storm.active = time >= startAt;
  if (!storm.active || world.over) return;

  const progress = clamp01((time - startAt) / (closedAt - startAt));
  storm.x = storm.endX * progress;
  storm.z = storm.endZ * progress;
  storm.radius = lerp(map.radius + STORM.startMargin, STORM.endRadius, progress);
  storm.damage = lerp(STORM.damageStart, STORM.damageEnd, progress);
}

/** Moves the storm wall and takes health from planes outside it. */
export function updateStorm(world: World): void {
  placeStorm(world);
  const { storm } = world;
  if (!storm.active || world.over) return;
  const everywhere = finalLoss(timeOf(world), stormTimes(world.pace).finalAt);
  for (const f of world.fighters) {
    if (!f.alive || f.health <= 0) continue;
    const loss = everywhere + (outsideStorm(storm, f.x, f.z) ? storm.damage : 0);
    f.health = Math.max(0, f.health - loss * DT);
    f.stormed = f.health <= 0;
  }
}

/** True when a pickup can be collected now. Repairs stop once the storm has closed. */
export const pickupReady = (world: World, i: number): boolean =>
  world.pickups[i] === 0 && !(world.map.pickups[i]!.kind === 'repair' && timeOf(world) >= stormTimes(world.pace).closedAt);

export const gunsLocked = (world: World): boolean => timeOf(world) < ROUND.gunLockSeconds;
