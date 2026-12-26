import { describe, expect, test } from 'vitest';
import { SCORE, TICK_RATE } from '../src/sim/const';
import { coralIslands as map } from '../src/sim/maps/coral-islands';
import { ranking } from '../src/sim/scoring';
import type { Fighter, World } from '../src/sim/state';
import { createWorld, stepWorld } from '../src/sim/world';

function sky(count: number): World {
  const world = createWorld(map, 1, Array.from({ length: count }, (_, i) => ({ name: `P${i}` })));
  world.tick = 10 * TICK_RATE;
  return world;
}

/** Puts a plane out on the next tick, as if shot down by someone. */
function shoot(world: World, victim: number, by: number): void {
  Object.assign(world.fighters[victim]!, { health: 0, lastHitBy: by, lastHitTick: world.tick });
}

const step = (world: World): void => stepWorld(world, []);
const f = (world: World, id: number): Fighter => world.fighters[id]!;

describe('elimination points', () => {
  test('the multiplier grows to five and stays there', () => {
    const world = sky(8);
    const gains: number[] = [];
    for (let victim = 1; victim <= 6; victim++) {
      const before = f(world, 0).score;
      shoot(world, victim, 0);
      step(world);
      gains.push(f(world, 0).score - before);
    }
    expect(gains).toEqual([100, 200, 300, 400, 500, 500]);
  });

  test('shooting down the score leader pays a bonus', () => {
    const world = sky(8);
    shoot(world, 1, 2);
    step(world);
    expect(world.leader).toBe(2);
    shoot(world, 2, 3);
    step(world);
    expect(f(world, 3).score).toBe(SCORE.elimination + SCORE.leaderBonus);
    expect(world.leader).toBe(3);
  });

  test('nobody wears the crown before there is a score, and a level score does not take it', () => {
    const world = sky(8);
    step(world);
    expect(world.leader).toBe(-1);
    shoot(world, 1, 5);
    step(world);
    shoot(world, 2, 3);
    step(world);
    expect(f(world, 3).score).toBe(f(world, 5).score);
    expect(world.leader).toBe(5);
  });
});

describe('assists', () => {
  const assistWith = (amount: number, secondsAgo: number): World => {
    const world = sky(8);
    f(world, 1).recentDamage = [{ by: 4, amount, tick: world.tick + 1 - secondsAgo * TICK_RATE }];
    shoot(world, 1, 0);
    step(world);
    return world;
  };

  test('needs 30 damage within 8 s', () => {
    expect(f(assistWith(30, 7), 4)).toMatchObject({ score: SCORE.assist, assists: 1, eliminations: 0 });
    expect(f(assistWith(29, 1), 4).score).toBe(0);
    expect(f(assistWith(90, 9), 4).score).toBe(0);
  });

  test('the shooter never gets an assist as well', () => {
    const world = sky(8);
    f(world, 1).recentDamage = [{ by: 0, amount: 100, tick: world.tick }];
    shoot(world, 1, 0);
    step(world);
    expect(f(world, 0)).toMatchObject({ score: SCORE.elimination, assists: 0 });
  });
});

describe('places', () => {
  test('first, second and third earn points, and the last plane wins', () => {
    const world = sky(4);
    for (const victim of [3, 2, 1]) {
      f(world, victim).health = 0;
      step(world);
    }
    expect(world.fighters.map((x) => x.place)).toEqual([1, 2, 3, 4]);
    expect(world.fighters.map((x) => x.score)).toEqual([500, 250, 100, 0]);
    expect(world.over).toBe(true);
    expect(world.events).toContainEqual({ type: 'over', winners: [0] });
  });

  test('survival wins, even against a higher score', () => {
    const world = sky(3);
    f(world, 2).score = 5000;
    f(world, 2).health = 0;
    step(world);
    f(world, 1).health = 0;
    step(world);
    expect(f(world, 0).place).toBe(1);
    expect(f(world, 2).score).toBeGreaterThan(f(world, 0).score);
    expect(ranking(world).map((x) => x.id)).toEqual([0, 1, 2]);
  });

  test.each([
    ['the higher score', { score: 200 }, {}, [1, 2]],
    ['more eliminations when scores are level', { eliminations: 3 }, {}, [1, 2]],
    ['nobody alone when everything is level', {}, {}, [1, 1]],
  ])('last planes falling together: the win goes to %s', (_, first, second, places) => {
    const world = sky(2);
    Object.assign(f(world, 0), { health: 0 }, first);
    Object.assign(f(world, 1), { health: 0 }, second);
    step(world);
    expect(world.fighters.map((x) => x.place)).toEqual(places);
    expect(world.over).toBe(true);
    if (places[1] === 1) expect(world.fighters.map((x) => x.score)).toEqual([500, 500]);
  });

  test('two planes that shoot each other down count those points before places', () => {
    const world = sky(2);
    f(world, 0).eliminations = 1;
    shoot(world, 0, 1);
    shoot(world, 1, 0);
    step(world);
    expect(world.fighters.map((x) => x.place)).toEqual([1, 2]);
  });

  test('nothing is scored after the round is decided', () => {
    const world = sky(2);
    f(world, 1).health = 0;
    step(world);
    const before = world.fighters.map((x) => [x.score, x.place]);
    shoot(world, 0, 1);
    step(world);
    expect(world.fighters.map((x) => [x.score, x.place])).toEqual(before);
  });
});
