import { createBrain, thinkBot } from './bots';
import { COMBAT, DT, PICKUPS, TICK_RATE } from './const';
import { createPlane, idleInput, stepPlane, type PlaneInput } from './flight';
import type { MapData } from './maps/types';
import { createRng } from './rng';
import { NOBODY, type BotSkill, type Fighter, type World } from './state';
import { createBullets, moveBullets, updateGun } from './weapons';

export interface Entrant {
  name: string;
  /** Leave out for a human. */
  bot?: BotSkill;
}

export function createWorld(map: MapData, seed: number, entrants: Entrant[]): World {
  const world: World = {
    map,
    rng: createRng(seed),
    tick: 0,
    fighters: [],
    bullets: createBullets(),
    pickups: map.pickups.map(() => 0),
    events: [],
  };
  world.fighters = entrants.map(({ name, bot }, id): Fighter => {
    const plane = createPlane(map.spawns[id % map.spawns.length]!);
    return {
      ...plane,
      id,
      name,
      bot: bot ? createBrain(bot, world) : null,
      touch: false,
      health: COMBAT.health,
      heat: 0,
      overheated: 0,
      gunWait: 0,
      leftGun: false,
      doubleDamage: 0,
      lastHitBy: NOBODY,
      lastHitTick: 0,
      eliminations: 0,
      out: false,
      fromX: plane.x,
      fromY: plane.y,
      fromZ: plane.z,
    };
  });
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
  moveBullets(world);
  fighters.forEach((f, i) => {
    if (f.alive) updateGun(world, f, orders[i]!.fire);
  });
  updatePickups(world);
  resolveEliminations(world);
}

function updatePickups(world: World): void {
  world.map.pickups.forEach((spot, i) => {
    if (world.pickups[i]! > 0) {
      world.pickups[i] = Math.max(0, world.pickups[i]! - DT);
      return;
    }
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

/** Runs once per tick for everyone, so planes that fall together are treated the same. */
function resolveEliminations(world: World): void {
  for (const f of world.fighters) {
    const crashed = !f.alive;
    if (f.out || (!crashed && f.health > 0)) continue;
    f.alive = false;
    f.out = true;
    f.health = 0;
    const recent = world.tick - f.lastHitTick <= COMBAT.crashCreditSeconds * TICK_RATE;
    const by = f.lastHitBy !== NOBODY && recent ? f.lastHitBy : null;
    if (by !== null) world.fighters[by]!.eliminations++;
    world.events.push({ type: 'out', victim: f.id, by, crashed });
  }
}

export const planesLeft = (world: World): number => world.fighters.reduce((n, f) => n + (f.alive ? 1 : 0), 0);
