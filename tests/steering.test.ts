import { expect, test } from 'vitest';
import { moveAim, stickValue } from '../src/client/steering';
import { steerTowards } from '../src/sim/aim';
import { TICK_RATE } from '../src/sim/const';
import { createPlane, idleInput, stepPlane } from '../src/sim/flight';
import { coralIslands as map } from '../src/sim/maps/coral-islands';

test('the plane settles on the mouse aim point without wobbling', () => {
  const p = createPlane({ x: -300, y: 300, z: 1400, yaw: 0 });
  const aim = { yaw: 0, pitch: 0 };
  moveAim(aim, p, 160, -90);
  const target = aim.yaw;
  let furthest = 0;
  for (let i = 0; i < 3 * TICK_RATE; i++) {
    const s = steerTowards(aim, p);
    stepPlane(p, { ...idleInput(), steerX: s.x, steerY: s.y }, map);
    furthest = Math.max(furthest, p.yaw);
  }
  expect(target).toBeGreaterThan(0.3);
  expect(p.yaw).toBeCloseTo(target, 1);
  expect(p.pitch).toBeCloseTo(aim.pitch, 1);
  expect(furthest).toBeLessThan(target * 1.12);
});

test('the aim point stays near the nose however fast the mouse moves', () => {
  const p = createPlane({ x: 0, y: 300, z: 0, yaw: 3 });
  const aim = { yaw: 3, pitch: 0 };
  moveAim(aim, p, 9000, 0);
  expect(Math.abs(steerTowards(aim, p).x)).toBe(1);
  expect(Math.abs(Math.atan2(Math.sin(aim.yaw - 3), Math.cos(aim.yaw - 3)))).toBeLessThan(0.7);
});

test('the touch stick has a dead zone, full reach, and climbs when pushed up', () => {
  expect(stickValue(2, 2, 56)).toEqual({ x: 0, y: 0 });
  expect(stickValue(56, 0, 56).x).toBeCloseTo(1);
  expect(stickValue(500, 0, 56).x).toBeCloseTo(1);
  expect(stickValue(0, -56, 56).y).toBeCloseTo(1);
  expect(stickValue(28, 0, 56).x).toBeLessThan(0.5);
});
