import { expect, test } from 'vitest';
import { GameRoom } from '../src/server/game-room';
import { DEFAULT_SETTINGS, type SentInput } from '../src/shared/protocol';
import { COMBAT, LAG, ROUND, TICK_RATE } from '../src/sim/const';
import { idleInput } from '../src/sim/flight';
import { coralIslands as map } from '../src/sim/maps/coral-islands';
import type { World } from '../src/sim/state';
import { createWorld, stepWorld } from '../src/sim/world';

/** Fires at where a crossing plane was `aimBack` ticks ago, with compensation for `lag` ticks. */
function crossingShot(lag: number, aimBack: number): boolean {
  const world = createWorld(map, 1, [{ name: 'A' }, { name: 'B' }]);
  world.tick = ROUND.gunLockSeconds * TICK_RATE;
  const [a, b] = world.fighters as [World['fighters'][0], World['fighters'][0]];
  Object.assign(b, { x: -60, y: 400, z: 1200, yaw: Math.PI / 2, speed: 95 });
  Object.assign(a, { x: 0, y: 400, z: 1400, yaw: 0, lag });
  for (let i = 0; i < 20; i++) stepWorld(world, []);
  // A still bullet waits on the target's old path
  const bullet = world.bullets[0]!;
  Object.assign(bullet, {
    live: true, owner: 0, lag, life: COMBAT.bulletLife, damage: 10,
    x: b.x - (95 / 60) * aimBack, y: b.y, z: b.z, vx: 0, vy: 0, vz: 0,
  });
  stepWorld(world, []);
  return world.events.some((e) => e.type === 'hit');
}

test('shots are judged by where the shooter saw the target', () => {
  expect(crossingShot(0, 0)).toBe(true);
  expect(crossingShot(12, 12)).toBe(true);
  // Without compensation the same shot passes behind
  expect(crossingShot(0, 12)).toBe(false);
});

test('compensation never goes back more than 200 ms, whatever the player claims', () => {
  expect(LAG.maxTicks / TICK_RATE).toBeLessThanOrEqual(0.2);
  const room = new GameRoom('TEST', DEFAULT_SETTINGS, () => 1);
  let rtt = 5000;
  room.add({ id: 1, name: 'A', send: () => {}, rtt: () => rtt });
  room.start();
  const { world } = (room as unknown as { sim: { world: World } }).sim;
  const lags = new Set<number>();
  const input: SentInput = { ...idleInput(), touch: false };
  for (let i = 1; i < 600; i++) {
    // Claims to see the very distant past, then the future
    room.input(1, { round: 1, first: i, view: i < 300 ? 0 : 1e9, inputs: [input] });
    room.step();
    lags.add(world.fighters[0]!.lag);
  }
  expect(Math.max(...lags)).toBeLessThanOrEqual(LAG.maxTicks);
  expect(Math.min(...lags)).toBe(0);
  // A quick connection cannot claim a slow one's allowance in full
  rtt = 0;
  room.input(1, { round: 1, first: 600, view: 0, inputs: [input] });
  room.step();
  expect(world.fighters[0]!.lag).toBeLessThan(LAG.maxTicks);
});
