import { describe, expect, test } from 'vitest';
import { createLead, createMotion, leadShot, motionOf } from '../src/sim/aim';
import { COMBAT, PICKUPS, ROUND, TICK_RATE } from '../src/sim/const';
import { idleInput, type PlaneInput } from '../src/sim/flight';
import { coralIslands as map } from '../src/sim/maps/coral-islands';
import type { Fighter, GameEvent, World } from '../src/sim/state';
import { timeOfHit } from '../src/sim/weapons';
import { createWorld, planesLeft, stepWorld } from '../src/sim/world';

const trigger: PlaneInput = { ...idleInput(), fire: true };

/** Humans only, so nothing moves unless a test says so. High over open sea, all facing -Z. */
function duel(count = 2): World {
  const world = createWorld(map, 1, Array.from({ length: count }, (_, i) => ({ name: `P${i}` })));
  world.tick = ROUND.gunLockSeconds * TICK_RATE;
  world.fighters.forEach((f, i) => place(f, -300 + i * 300, 400, 1400));
  return world;
}

function place(f: Fighter, x: number, y: number, z: number, yaw = 0): void {
  Object.assign(f, { x, y, z, yaw, pitch: 0, fromX: x, fromY: y, fromZ: z });
}

function run(world: World, seconds: number, inputs: PlaneInput[] = []): GameEvent[] {
  const seen: GameEvent[] = [];
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) {
    stepWorld(world, inputs);
    seen.push(...world.events);
  }
  return seen;
}

const shotsInAir = (w: World): number => w.bullets.filter((b) => b.live).length;

describe('guns', () => {
  test('fires at the set rate and overheats, then recovers', () => {
    const world = duel();
    const f = world.fighters[0]!;
    run(world, 1, [trigger]);
    expect(shotsInAir(world)).toBeGreaterThanOrEqual(COMBAT.shotsPerSecond);
    expect(shotsInAir(world)).toBeLessThanOrEqual(COMBAT.shotsPerSecond + 1);
    run(world, 2.1, [trigger]);
    expect(f.overheated).toBeGreaterThan(0);
    run(world, COMBAT.overheatLock + 0.05);
    expect(f.overheated).toBe(0);
    expect(f.heat).toBe(0);
  });

  test('short bursts never overheat', () => {
    const world = duel();
    for (let i = 0; i < 10; i++) {
      run(world, 1, [trigger]);
      run(world, 0.7);
      expect(world.fighters[0]!.overheated).toBe(0);
    }
  });

  test('bullets carry the speed of the plane and expire', () => {
    const world = duel();
    run(world, 1 / TICK_RATE, [trigger]);
    const b = world.bullets.find((o) => o.live)!;
    expect(-b.vz).toBeCloseTo(COMBAT.bulletSpeed + world.fighters[0]!.speed);
    run(world, COMBAT.bulletLife + 0.05);
    expect(shotsInAir(world)).toBe(0);
  });
});

describe('hits', () => {
  test('a bullet cannot skip through a plane, however fast', () => {
    expect(timeOfHit(0, 0, 50, 0, 0, -50)).toBeCloseTo(0.45);
    expect(timeOfHit(6, 0, 50, 6, 0, -50)).toBe(2);
    expect(timeOfHit(0, 0, 50, 0, 0, 40)).toBe(2);
    expect(timeOfHit(0, 0, 10, 0, 0, 90)).toBe(2);
    expect(timeOfHit(1, 1, 1, 90, 0, 0)).toBe(0);
  });

  test('ten hits destroy a plane, and the shooter gets the credit', () => {
    const world = duel();
    place(world.fighters[1]!, -300, 400, 1200);
    const seen = run(world, 2, [trigger]);
    expect(seen.filter((e) => e.type === 'hit')).toHaveLength(COMBAT.health / COMBAT.damage);
    expect(seen.filter((e) => e.type === 'out')).toMatchObject([{ victim: 1, by: 0, cause: 'shot' }]);
    expect(world.fighters[0]!.eliminations).toBe(1);
    expect(planesLeft(world)).toBe(1);
  });

  test('hits planes crossing at boost speed when led correctly', () => {
    const world = duel();
    const [a, b] = world.fighters as [Fighter, Fighter];
    place(b, -500, 400, 1150, Math.PI / 2);
    b.speed = 160;
    // Bullets carry the shooter's speed, so turning to aim shifts the aim point a little
    for (let i = 0; i < 6; i++) {
      const lead = leadShot(motionOf(a, createMotion()), motionOf(b, createMotion()), createLead());
      a.yaw = lead.yaw;
      a.pitch = lead.pitch;
    }
    const steady = { ...idleInput(), boost: true };
    expect(run(world, 1.2, [trigger, steady]).some((e) => e.type === 'hit')).toBe(true);
  });

  test('aim assist helps near misses only, and touch a little more', () => {
    const hitsAt = (degrees: number, touch: boolean): number => {
      const world = duel();
      const [a, b] = world.fighters as [Fighter, Fighter];
      place(b, -300, 400, 1050);
      a.yaw = (degrees * Math.PI) / 180;
      a.touch = touch;
      return run(world, 0.95, [trigger]).filter((e) => e.type === 'hit').length;
    };
    expect(hitsAt(3, false)).toBeGreaterThan(0);
    expect(hitsAt(5, false)).toBe(0);
    expect(hitsAt(4.6, false)).toBe(0);
    expect(hitsAt(4.6, true)).toBeGreaterThan(0);
    expect(hitsAt(8, true)).toBe(0);
  });

  test('mountains and obstacles stop bullets', () => {
    const world = duel();
    // Either side of the main peak
    place(world.fighters[0]!, 70, 100, 230);
    place(world.fighters[1]!, 70, 100, -290);
    const seen = run(world, 0.9, [trigger]);
    expect(seen.some((e) => e.type === 'splash')).toBe(true);
    expect(seen.some((e) => e.type === 'hit')).toBe(false);
  });
});

describe('eliminations', () => {
  test('two planes can shoot each other down in the same tick', () => {
    const world = duel();
    world.fighters.forEach((f) => (f.health = 0));
    stepWorld(world, []);
    expect(world.events.filter((e) => e.type === 'out')).toHaveLength(2);
    expect(planesLeft(world)).toBe(0);
  });

  test.each([
    [COMBAT.crashCreditSeconds - 1, 0],
    [COMBAT.crashCreditSeconds + 1, null],
  ])('a crash %s s after a hit is credited to %s', (seconds, by) => {
    const world = duel();
    const victim = world.fighters[1]!;
    world.tick = 10_000;
    victim.lastHitBy = 0;
    victim.lastHitTick = world.tick - seconds * TICK_RATE;
    place(victim, 372, 45, -838); // inside the arch
    stepWorld(world, []);
    expect(world.events).toContainEqual(expect.objectContaining({ type: 'out', victim: 1, by, cause: 'crash' }));
  });

  test('planes pass through each other', () => {
    const world = duel();
    place(world.fighters[1]!, -300, 400, 1300, Math.PI);
    run(world, 2);
    expect(planesLeft(world)).toBe(2);
  });
});

describe('pickups', () => {
  const collect = (kind: string, change: Partial<Fighter>): { world: World; f: Fighter; spot: number } => {
    const world = duel();
    const f = world.fighters[0]!;
    const spot = map.pickups.findIndex((p) => p.kind === kind);
    const { x, y, z } = map.pickups[spot]!;
    place(f, x, y, z);
    Object.assign(f, change);
    stepWorld(world, []);
    return { world, f, spot };
  };

  test('repair restores health up to the limit, then returns', () => {
    expect(collect('repair', { health: 30 }).f.health).toBe(30 + PICKUPS.repair);
    const { world, f, spot } = collect('repair', { health: 90 });
    expect(f.health).toBe(COMBAT.health);
    place(f, -300, 400, 1400);
    expect(world.pickups[spot]).toBe(PICKUPS.returnSeconds);
    world.pickups[spot] = 0.01;
    stepWorld(world, []);
    expect(world.pickups[spot]).toBe(0);
  });

  test('a healthy plane leaves repairs for others', () => {
    const { world, spot } = collect('repair', {});
    expect(world.pickups[spot]).toBe(0);
  });

  test('boost refills and double damage doubles', () => {
    expect(collect('boost', { boost: 0.1 }).f.boost).toBe(1);
    const { world, f } = collect('double', {});
    stepWorld(world, [trigger]);
    expect(world.bullets.find((b) => b.live)!.damage).toBe(COMBAT.damage * 2);
    run(world, PICKUPS.doubleDamageSeconds);
    expect(f.doubleDamage).toBe(0);
  });

  test('every pickup floats in open air', () => {
    for (const p of map.pickups) {
      const world = duel();
      place(world.fighters[0]!, p.x, p.y, p.z);
      stepWorld(world, []);
      expect(world.fighters[0]!.alive).toBe(true);
    }
  });
});
