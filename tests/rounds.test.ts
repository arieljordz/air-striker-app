import { describe, expect, test } from 'vitest';
import { DT, ROUND, STORM, TICK_RATE } from '../src/sim/const';
import { coralIslands as map } from '../src/sim/maps/coral-islands';
import { createRoom, fastForward, stepRoom } from '../src/sim/room';
import type { BotSkill, World } from '../src/sim/state';
import { finalLoss, pickupReady, timeOf } from '../src/sim/storm';
import { hitsObstacle, surfaceHeight } from '../src/sim/terrain';
import { createWorld, stepWorld, type Entrant } from '../src/sim/world';

const humans = (n: number): Entrant[] => Array.from({ length: n }, (_, i) => ({ name: `P${i}` }));

function at(seconds: number, count = 2): World {
  const world = createWorld(map, 1, humans(count));
  world.tick = Math.round(seconds * TICK_RATE);
  world.fighters.forEach((f, i) => Object.assign(f, { x: world.storm.endX, y: 300, z: world.storm.endZ + i * 40 }));
  return world;
}

const healthLost = (world: World, id: number, seconds: number): number => {
  const before = world.fighters[id]!.health;
  for (let i = 0; i < seconds * TICK_RATE; i++) stepWorld(world, []);
  return before - world.fighters[id]!.health;
};

describe('storm', () => {
  test('hurts only outside planes, and more as it closes', () => {
    const early = at(STORM.startAt);
    Object.assign(early.fighters[1]!, { x: 0, z: -(map.radius + 200) });
    expect(healthLost(early, 0, 0.5)).toBe(0);
    expect(early.fighters[1]!.health).toBeCloseTo(100 - STORM.damageStart * 0.5, 0);
    const late = at(STORM.closedAt);
    late.fighters[1]!.x += STORM.endRadius + 200;
    expect(healthLost(late, 1, 1)).toBeCloseTo(STORM.damageEnd, 0);
    expect(late.fighters[0]!.health).toBe(100);
  });

  test('does nothing before it starts', () => {
    const world = at(STORM.startAt - 2);
    Object.assign(world.fighters[1]!, { x: 0, z: -(map.radius + 200) });
    expect(healthLost(world, 1, 1)).toBe(0);
  });

  test('closes to the final radius on time', () => {
    const world = at(STORM.closedAt);
    stepWorld(world, []);
    expect(world.storm).toMatchObject({ radius: STORM.endRadius, x: world.storm.endX, z: world.storm.endZ });
  });

  test('at the end every plane loses health, slowly and then faster', () => {
    expect(finalLoss(STORM.finalAt - 1)).toBe(0);
    let lost = 0;
    let seconds = 0;
    for (; lost < 100; seconds += DT) lost += finalLoss(STORM.finalAt + seconds) * DT;
    expect(seconds).toBeGreaterThan(20);
    expect(STORM.finalAt + seconds).toBeLessThan(300);
  });

  test('a storm loss soon after being hit counts for the shooter', () => {
    const world = at(STORM.finalAt + 5, 3);
    Object.assign(world.fighters[1]!, { health: 0.01, lastHitBy: 0, lastHitTick: world.tick - 60 });
    stepWorld(world, []);
    expect(world.events).toContainEqual(expect.objectContaining({ type: 'out', victim: 1, by: 0, cause: 'storm' }));
  });

  test('repairs stop when it has closed, other pickups do not', () => {
    const ready = (seconds: number, kind: string): boolean =>
      pickupReady(at(seconds), map.pickups.findIndex((p) => p.kind === kind));
    expect(ready(STORM.closedAt - 1, 'repair')).toBe(true);
    expect(ready(STORM.closedAt, 'repair')).toBe(false);
    expect(ready(STORM.closedAt, 'boost')).toBe(true);
  });

  test('every place it can close on is inside the arena and mostly open air', () => {
    for (const end of map.stormEnds) {
      expect(Math.hypot(end.x, end.z) + STORM.endRadius).toBeLessThan(map.radius);
      let open = 0;
      let total = 0;
      for (let dx = -300; dx <= 300; dx += 20) {
        for (let dz = -300; dz <= 300; dz += 20) {
          if (Math.hypot(dx, dz) > STORM.endRadius) continue;
          total++;
          const x = end.x + dx;
          const z = end.z + dz;
          if (surfaceHeight(map, x, z) < 40 && !hitsObstacle(map, x, 60, z, 15)) open++;
        }
      }
      expect(open / total).toBeGreaterThan(0.85);
    }
  });
});

describe('round flow', () => {
  test('counts down, locks guns, plays, shows results, then starts again', () => {
    const room = createRoom(map, 5, humans(2));
    const start = room.world.fighters[0]!.x;
    const trigger = { steerX: 0, steerY: 0, fire: true, boost: false };
    const run = (seconds: number): void => {
      for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) stepRoom(room, [trigger]);
    };
    run(ROUND.countdownSeconds - 0.1);
    expect(room.phase).toBe('countdown');
    expect(room.world.fighters[0]!.x).toBe(start);
    run(ROUND.gunLockSeconds);
    expect(room.phase).toBe('round');
    expect(room.world.bullets.some((b) => b.live)).toBe(false);
    run(0.4);
    expect(room.world.bullets.some((b) => b.live)).toBe(true);
    room.world.fighters[1]!.health = 0;
    run(0.1);
    expect(room.phase).toBe('results');
    run(ROUND.resultsSeconds);
    expect(room).toMatchObject({ phase: 'countdown', round: 2 });
    expect(room.world.fighters.every((f) => f.alive && f.score === 0)).toBe(true);
  });
});

/** Set ROUNDS=1000 for the full check. SHARD lets several runs share the work with different seeds. */
const rounds = Number(process.env.ROUNDS ?? 24);
const shard = Number(process.env.SHARD ?? 0);

test(`${rounds} simulated rounds all end with a winner or a shared win`, { timeout: 600_000 }, () => {
  const skills: (BotSkill | undefined)[] = ['easy', 'normal', 'hard', undefined];
  let longest = 0;
  for (let i = 0; i < rounds; i++) {
    const seed = shard * 1_000_000 + i;
    // 2 to 8 planes, in every mix of skills and players who never touch the controls
    const entrants = Array.from({ length: 2 + (seed % 7) }, (_, k): Entrant => {
      const bot = skills[(seed * 7 + k * (1 + (seed % 3))) % 4];
      return bot ? { name: `B${k}`, bot } : { name: `P${k}` };
    });
    const room = createRoom(map, seed, entrants);
    while (room.phase === 'countdown') stepRoom(room, []);
    expect(fastForward(room, 300 * TICK_RATE), `seed ${seed}`).toBe(true);
    const { fighters } = room.world;
    longest = Math.max(longest, timeOf(room.world));
    expect(fighters.filter((f) => f.place === 1).length, `seed ${seed}`).toBeGreaterThan(0);
    expect(fighters.every((f) => f.place > 0), `seed ${seed}`).toBe(true);
  }
  expect(longest).toBeLessThan(300);
});
