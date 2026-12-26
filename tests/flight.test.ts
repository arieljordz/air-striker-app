import { describe, expect, test } from 'vitest';
import { BOOST, FLIGHT, GROUND, TICK_RATE } from '../src/sim/const';
import { createPlane, idleInput, stepPlane, type Plane, type PlaneInput } from '../src/sim/flight';
import { coralIslands as map } from '../src/sim/maps/coral-islands';
import { createRng, nextRandom, randomRange } from '../src/sim/rng';
import { surfaceHeight, surfaceSlope, touchesObstacle } from '../src/sim/terrain';

const input = (part: Partial<PlaneInput> = {}): PlaneInput => ({ ...idleInput(), ...part });
/** Open sea, away from land and the edge. */
const overSea = (y = 300): Plane => createPlane({ x: -300, y, z: 1400, yaw: 0 });

function fly(p: Plane, seconds: number, what: Partial<PlaneInput> = {}, each?: (p: Plane) => void): Plane {
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) {
    stepPlane(p, input(what), map);
    each?.(p);
  }
  return p;
}

describe('speed and boost', () => {
  test('flies forward at normal speed with no input', () => {
    const p = fly(overSea(), 1);
    expect(p.speed).toBeCloseTo(FLIGHT.normalSpeed);
    expect(1400 - p.z).toBeCloseTo(FLIGHT.normalSpeed, 0);
  });

  test('boost reaches about full speed and never passes it', () => {
    let top = 0;
    fly(overSea(), 3, { boost: true }, (p) => (top = Math.max(top, p.speed)));
    expect(top).toBeGreaterThan(FLIGHT.boostSpeed * 0.98);
    expect(top).toBeLessThanOrEqual(FLIGHT.boostSpeed);
  });

  test('boost drains and refills in the set times', () => {
    const p = overSea();
    let ticks = 0;
    while (!p.boostSpent) {
      stepPlane(p, input({ boost: true }), map);
      ticks++;
    }
    expect(ticks / TICK_RATE).toBeCloseTo(BOOST.drainSeconds, 1);
    ticks = 0;
    while (p.boost < 1) {
      stepPlane(p, input(), map);
      ticks++;
    }
    expect(ticks / TICK_RATE).toBeCloseTo(BOOST.refillSeconds, 1);
  });

  test('empty boost does not flicker while the button stays down', () => {
    const p = fly(overSea(), 3.2, { boost: true });
    fly(p, 1, { boost: true }, () => expect(p.boosting).toBe(false));
    fly(p, 0.1);
    fly(p, 0.1, { boost: true });
    expect(p.boosting).toBe(true);
  });
});

describe('steering', () => {
  test('turn and climb stay within limits', () => {
    fly(overSea(), 6, { steerX: 1, steerY: 1 }, (p) => {
      expect(Math.abs(p.yawRate)).toBeLessThanOrEqual(FLIGHT.turnRate);
      expect(Math.abs(p.pitch)).toBeLessThanOrEqual(FLIGHT.maxPitch);
      expect(Math.abs(p.roll)).toBeLessThanOrEqual(FLIGHT.maxBank);
    });
  });

  test('right steers right and banks right', () => {
    const p = fly(overSea(), 0.5, { steerX: 1 });
    expect(p.yaw).toBeGreaterThan(0);
    expect(p.roll).toBeGreaterThan(0);
    expect(p.x).toBeGreaterThan(-300);
  });

  test('levels out slowly after release', () => {
    const p = fly(overSea(), 0.8, { steerX: 1, steerY: 1 });
    const pitch = p.pitch;
    fly(p, 1);
    expect(p.pitch).toBeGreaterThan(pitch * 0.5);
    fly(p, 5);
    expect(p.pitch).toBeLessThan(pitch * 0.2);
    expect(p.roll).toBeCloseTo(0, 3);
  });

  test('bad input cannot break or speed up a plane', () => {
    const p = fly(overSea(), 1, { steerX: Number.NaN, steerY: Infinity });
    expect(p.yaw).toBe(0);
    expect(p.pitch).toBe(0);
    expect(fly(overSea(), 1, { steerX: 99 })).toEqual(fly(overSea(), 1, { steerX: 1 }));
  });
});

describe('limits of the arena', () => {
  test.each([false, true])('comes back from the edge without help (boost %s)', (boost) => {
    const p = createPlane({ x: 0, y: 300, z: -map.radius + 50, yaw: 0 });
    let furthest = 0;
    let warned = false;
    fly(p, 12, { boost }, () => {
      furthest = Math.max(furthest, Math.hypot(p.x, p.z));
      warned ||= p.outOfBounds;
    });
    expect(warned).toBe(true);
    expect(furthest).toBeLessThan(map.radius + 350);
    expect(p.outOfBounds).toBe(false);
  });

  test('holding climb cannot escape the ceiling', () => {
    fly(overSea(600), 20, { steerY: 1, steerX: 0.5, boost: true }, (p) => {
      expect(p.y).toBeLessThan(map.ceiling + 80);
    });
  });
});

describe('ground', () => {
  test('a full dive over the sea pulls up and never crashes', () => {
    let lowest = Infinity;
    const p = fly(overSea(), 5, { steerY: -1, boost: true, steerX: 0.8 }, (q) => (lowest = Math.min(lowest, q.y)));
    expect(p.alive).toBe(true);
    expect(lowest).toBeLessThan(40);
    expect(lowest).toBeGreaterThanOrEqual(GROUND.minClearance - 1e-9);
  });

  test('flying into a mountain destroys the plane', () => {
    expect(fly(createPlane({ x: 70, y: 110, z: 500, yaw: 0 }), 8).alive).toBe(false);
  });

  test('gentle beaches lift the plane instead', () => {
    expect(fly(createPlane({ x: -620, y: 15, z: 1300, yaw: 0 }), 8).alive).toBe(true);
  });

  test('random flying never sinks through the ground', () => {
    const rng = createRng(99);
    let deepest = Infinity;
    for (let run = 0; run < 24; run++) {
      const p = createPlane(map.spawns[run % 8]!);
      const held = input();
      for (let i = 0; i < 60 * TICK_RATE && p.alive; i++) {
        if (i % 45 === 0) {
          held.steerX = randomRange(rng, -1, 1);
          held.steerY = randomRange(rng, -1, 0.7);
          held.boost = nextRandom(rng) > 0.5;
        }
        stepPlane(p, held, map);
        if (p.alive) deepest = Math.min(deepest, p.y - surfaceHeight(map, p.x, p.z));
      }
    }
    expect(deepest).toBeGreaterThan(0);
  });
});

describe('map', () => {
  test('spawns are in open air, evenly spaced, and face the centre', () => {
    expect(map.spawns).toHaveLength(8);
    for (const s of map.spawns) {
      expect(s.y - surfaceHeight(map, s.x, s.z)).toBeGreaterThan(100);
      const r = Math.hypot(s.x, s.z);
      expect(Math.sin(s.yaw)).toBeCloseTo(-s.x / r);
      expect(-Math.cos(s.yaw)).toBeCloseTo(-s.z / r);
      expect(fly(createPlane(s), 10).alive).toBe(true);
    }
  });

  test('has both safe ground and dangerous rock', () => {
    expect(surfaceSlope(map, -620, 780)).toBeLessThan(GROUND.steepSlope);
    let steep = 0;
    for (let x = -150; x < 290; x += 10) if (surfaceSlope(map, x, -50) > GROUND.steepSlope) steep++;
    expect(steep).toBeGreaterThan(5);
  });

  test('the arch is solid at the sides and open in the middle', () => {
    const hit = (x: number, y: number, z: number) => map.obstacles.some((o) => touchesObstacle(o, x, y, z, 2.5));
    expect(hit(423.5, 45, -857)).toBe(false);
    expect(hit(372, 45, -838)).toBe(true);
    expect(hit(475, 45, -876)).toBe(true);
    expect(hit(423.5, 102, -857)).toBe(true);
  });
});

test('the same seed and inputs give the same flight', () => {
  const run = (seed: number): Plane => {
    const rng = createRng(seed);
    const p = createPlane(map.spawns[0]!);
    for (let i = 0; i < 1200; i++) {
      const what = { steerX: randomRange(rng, -1, 1), steerY: randomRange(rng, -0.5, 1), boost: nextRandom(rng) > 0.5 };
      stepPlane(p, input(what), map);
    }
    return p;
  };
  expect(run(5)).toEqual(run(5));
  expect(run(5)).not.toEqual(run(6));
});
