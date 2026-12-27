import { createBrain, thinkBot } from './bots';
import { COMBAT, DT, PICKUPS, type StormPace } from './const';
import { createPlane, idleInput, stepPlane, type PlaneInput } from './flight';
import type { MapData } from './maps/types';
import { createPast, rememberPlanes } from './past';
import { createRng } from './rng';
import { resolveEliminations } from './scoring';
import { NOBODY, type BotSkill, type Fighter, type World } from './state';
import { createStorm, gunsLocked, pickupReady, updateStorm } from './storm';
import { createBullets, hurt, moveBullets, updateGun } from './weapons';

export interface Entrant {
  name: string;
  /** Leave out for a human. */
  bot?: BotSkill;
  /** 0 or 1 when playing in two teams. Leave out for everyone when not. */
  team?: number;
}

/** `shift` moves everyone round the starting circle, so players do not always begin in the same place. */
export function createWorld(
  map: MapData,
  seed: number,
  entrants: Entrant[],
  shift = 0,
  pace: StormPace = 'normal',
): World {
  const rng = createRng(seed);
  const teams = entrants[0]?.team !== undefined;
  const world: World = {
    map,
    teams,
    rng,
    tick: 0,
    fighters: [],
    bullets: createBullets(),
    pickups: map.pickups.map(() => 0),
    storm: createStorm(map, rng),
    pace,
    past: new Float64Array(),
    leader: NOBODY,
    over: false,
    events: [],
  };
  // Teams start on opposite sides
  const placed = [0, Math.floor(map.spawns.length / 2)];
  world.fighters = entrants.map(({ name, bot, team: chosen }, id): Fighter => {
    const team = chosen ?? id;
    const spot = teams ? placed[team]!++ : id;
    const plane = createPlane(map.spawns[(spot + shift) % map.spawns.length]!);
    return {
      ...plane,
      id,
      name,
      team,
      bot: bot ? createBrain(bot, world) : null,
      touch: false,
      health: COMBAT.health,
      heat: 0,
      overheated: 0,
      gunWait: 0,
      lag: 0,
      leftGun: false,
      doubleDamage: 0,
      lastHitBy: NOBODY,
      lastHitTick: 0,
      eliminations: 0,
      assists: 0,
      score: 0,
      place: 0,
      recentDamage: [],
      stormed: false,
      out: false,
      fromX: plane.x,
      fromY: plane.y,
      fromZ: plane.z,
    };
  });
  world.past = createPast(world.fighters);
  return world;
}

const idle = idleInput();

/** Advances the fight by one tick. `inputs` holds each human's input by plane id. */
export function stepWorld(world: World, inputs: readonly (PlaneInput | undefined)[]): void {
  const { fighters, map } = world;
  world.tick++;
  world.events.length = 0;

  // Everyone decides before anyone moves, so the order of planes gives no advantage
  const orders = fighters.map((f) => (!f.alive ? idle : f.bot ? thinkBot(world, f, f.bot) : (inputs[f.id] ?? idle)));

  fighters.forEach((f, i) => {
    f.fromX = f.x;
    f.fromY = f.y;
    f.fromZ = f.z;
    stepPlane(f, orders[i]!, map);
  });
  rememberPlanes(world);
  moveBullets(world, hurt);
  const locked = gunsLocked(world);
  fighters.forEach((f, i) => {
    if (f.alive) updateGun(world, f, orders[i]!.fire && !locked);
  });
  updatePickups(world);
  updateStorm(world);
  resolveEliminations(world);
}

function updatePickups(world: World): void {
  world.map.pickups.forEach((spot, i) => {
    if (world.pickups[i]! > 0) {
      world.pickups[i] = Math.max(0, world.pickups[i]! - DT);
      return;
    }
    if (!pickupReady(world, i)) return;
    for (const f of world.fighters) {
      if (!f.alive || f.health <= 0) continue;
      if ((f.x - spot.x) ** 2 + (f.y - spot.y) ** 2 + (f.z - spot.z) ** 2 > PICKUPS.reach ** 2) continue;
      // Pickups that would do nothing are left for someone else
      if (spot.kind === 'repair') {
        if (f.health >= COMBAT.health) continue;
        f.health = Math.min(COMBAT.health, f.health + PICKUPS.repair);
      } else if (spot.kind === 'boost') {
        if (f.boost >= 1) continue;
        f.boost = 1;
        f.boostSpent = false;
      } else {
        f.doubleDamage = PICKUPS.doubleDamageSeconds;
      }
      world.pickups[i] = PICKUPS.returnSeconds;
      world.events.push({ type: 'pickup', plane: f.id, spot: i, kind: spot.kind });
      break;
    }
  });
}

export const planesLeft = (world: World): number => world.fighters.reduce((n, f) => n + (f.alive ? 1 : 0), 0);
