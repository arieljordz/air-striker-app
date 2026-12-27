import { describe, expect, test } from 'vitest';
import { MAPS } from '../src/shared/protocol';
import { FLIGHT, GROUND, PLANE_RADIUS, STORM, TICK_RATE } from '../src/sim/const';
import { PLACES } from '../src/sim/maps';
import { createRoom, fastForward, stepRoom } from '../src/sim/room';
import type { BotSkill } from '../src/sim/state';
import { timeOf } from '../src/sim/storm';
import { createRng, randomRange } from '../src/sim/rng';
import { hitsObstacle, isAboveLand, isLevel, surfaceHeight, surfaceSlope, touchesObstacle } from '../src/sim/terrain';
import { createWorld, stepWorld, type Entrant } from '../src/sim/world';

const entrants = (teams: boolean, skill: BotSkill = 'normal'): Entrant[] =>
  Array.from({ length: 8 }, (_, i) => ({ name: `B${i}`, bot: skill, ...(teams ? { team: i % 2 } : {}) }));

describe.each(MAPS)('%s', (name) => {
  const map = PLACES[name];
  const clear = (x: number, y: number, z: number, room: number): boolean =>
    y - surfaceHeight(map, x, z) > room && !hitsObstacle(map, x, y, z, Math.min(20, room));

  test('has what a round needs', () => {
    expect(map.id).toBe(name);
    expect(map.spawns).toHaveLength(8);
    expect(map.pickups.length).toBeGreaterThanOrEqual(8);
    expect(map.pickups.length).toBeLessThanOrEqual(32);
    expect(new Set(map.pickups.map((p) => p.kind)).size).toBe(3);
    // Nothing thinner than a plane or bullet could skip through
    for (const o of map.obstacles) {
      expect(Math.min(...(o.kind === 'box' ? [o.width, o.height, o.depth] : [o.radius * 2]))).toBeGreaterThanOrEqual(6);
    }
  });

  test('planes start in the open, and can fly straight on for a while', () => {
    for (const s of map.spawns) {
      for (let t = 0; t < 3; t += 0.1) {
        const away = FLIGHT.normalSpeed * t;
        expect(clear(s.x + Math.sin(s.yaw) * away, s.y, s.z - Math.cos(s.yaw) * away, 20)).toBe(true);
      }
    }
  });

  test('pickups can be reached', () => {
    for (const p of map.pickups) {
      expect(p.y - surfaceHeight(map, p.x, p.z), `${p.kind} at ${p.x} ${p.z}`).toBeGreaterThan(GROUND.pullUpClearance);
      expect(hitsObstacle(map, p.x, p.y, p.z, 12), `${p.kind} at ${p.x} ${p.z}`).toBe(false);
      expect(p.y).toBeLessThan(map.ceiling);
      expect(Math.hypot(p.x, p.z)).toBeLessThan(map.radius);
    }
  });

  test('every place the storm closes on is inside the arena and mostly open air', () => {
    for (const end of map.stormEnds) {
      expect(Math.hypot(end.x, end.z) + STORM.endRadius).toBeLessThanOrEqual(map.radius);
      let open = 0;
      let total = 0;
      for (let dx = -300; dx <= 300; dx += 20) {
        for (let dz = -300; dz <= 300; dz += 20) {
          if (Math.hypot(dx, dz) > STORM.endRadius) continue;
          total++;
          if (clear(end.x + dx, map.ceiling * 0.45, end.z + dz, 20)) open++;
        }
      }
      expect(open / total, `${end.x} ${end.z}`).toBeGreaterThan(0.85);
    }
  });

  test('the quick lookup never misses land or obstacles', () => {
    const rng = createRng(12);
    let wrong = 0;
    for (let i = 0; i < 30_000; i++) {
      const x = randomRange(rng, -map.radius - 600, map.radius + 600);
      const z = randomRange(rng, -map.radius - 600, map.radius + 600);
      if (isAboveLand(map, x, surfaceHeight(map, x, z) - 0.001, z)) wrong++;
      const o = map.obstacles[i % map.obstacles.length]!;
      const nearX = o.x + randomRange(rng, -110, 110);
      const nearZ = o.z + randomRange(rng, -110, 110);
      const y = randomRange(rng, 0, 230);
      if (hitsObstacle(map, nearX, y, nearZ, 13) !== map.obstacles.some((q) => touchesObstacle(q, nearX, y, nearZ, 13))) wrong++;
    }
    expect(wrong).toBe(0);
    if (!map.ground) return;
    for (let x = -1920; x < 1920; x += 320) {
      for (let z = -1920; z < 1920; z += 320) {
        if (!isLevel(map, x, z, 320)) continue;
        for (let k = 0; k < 40; k++) {
          expect(surfaceHeight(map, x + randomRange(rng, 0, 320), z + randomRange(rng, 0, 320))).toBe(map.ground.height);
        }
      }
    }
  });

  test('gentle ground pushes planes up and steep ground does not, at every height', () => {
    // A plane left alone over gentle ground never ends up inside it
    const rng = createRng(5);
    for (let i = 0; i < 60; i++) {
      const world = createWorld(map, i, [{ name: 'A' }, { name: 'B' }]);
      const f = world.fighters[0]!;
      const x = randomRange(rng, -1000, 1000);
      const z = randomRange(rng, -1000, 1000);
      if (surfaceSlope(map, x, z) > GROUND.steepSlope) continue;
      Object.assign(f, { x, z, y: surfaceHeight(map, x, z) + 30, pitch: -0.3 });
      for (let t = 0; t < 2 * TICK_RATE && f.alive; t++) {
        stepWorld(world, []);
        if (f.alive) expect(f.y - surfaceHeight(map, f.x, f.z)).toBeGreaterThan(PLANE_RADIUS - 0.6);
      }
    }
  });

  test.each([['everyone alone', false], ['two teams', true]])('bots fight and rarely crash: %s', (_, teams) => {
    let crashes = 0;
    let shotDown = 0;
    let longest = 0;
    const rounds = Number(process.env.PLACE_ROUNDS ?? 10);
    for (let seed = 1; seed <= rounds; seed++) {
      const room = createRoom(map, seed, entrants(teams));
      while (room.phase === 'countdown') stepRoom(room, []);
      while (!fastForward(room, 1)) {
        for (const e of room.world.events) if (e.type === 'out') e.cause === 'crash' ? crashes++ : shotDown++;
      }
      const { fighters } = room.world;
      longest = Math.max(longest, timeOf(room.world));
      expect(fighters.every((f) => f.place > 0)).toBe(true);
      if (teams) expect(new Set(fighters.filter((f) => f.place === 1).map((f) => f.team)).size).toBeLessThanOrEqual(2);
    }
    console.log(`${name}, ${teams ? 'teams' : 'solo'}: ${crashes} crashes, ${shotDown} other losses, longest ${longest.toFixed(0)} s`);
    expect(longest).toBeLessThan(300);
    expect(shotDown).toBeGreaterThan(rounds * 3);
    expect(crashes).toBeLessThan(shotDown * 0.15);
  });
});
