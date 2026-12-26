import { expect, test } from 'vitest';
import { coralIslands as map } from '../src/sim/maps/coral-islands';
import { createRng, randomRange } from '../src/sim/rng';
import { hitsObstacle, isAboveLand, surfaceHeight, touchesObstacle } from '../src/sim/terrain';

test('the quick map lookup never misses land or obstacles', () => {
  const rng = createRng(12);
  let wrong = 0;
  for (let i = 0; i < 40_000; i++) {
    const x = randomRange(rng, -2400, 2400);
    const z = randomRange(rng, -2400, 2400);
    if (isAboveLand(map, x, surfaceHeight(map, x, z) - 0.001, z)) wrong++;
    const o = map.obstacles[i % map.obstacles.length]!;
    const nearX = o.x + randomRange(rng, -110, 110);
    const nearZ = o.z + randomRange(rng, -110, 110);
    const y = randomRange(rng, 0, 130);
    if (hitsObstacle(map, nearX, y, nearZ, 13) !== map.obstacles.some((q) => touchesObstacle(q, nearX, y, nearZ, 13))) wrong++;
  }
  expect(wrong).toBe(0);
});
