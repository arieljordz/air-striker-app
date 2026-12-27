import { expect, test } from 'vitest';
import { AutoQuality, LEVELS, pixelsAt } from '../src/client/quality';

/** Runs for some seconds on a device whose frame time depends on the level. Returns the levels it went through. */
function run(q: AutoQuality, seconds: number, frameAt: (level: number) => number): number[] {
  const seen = [q.level];
  for (let t = 0; t < seconds; ) {
    const frame = frameAt(q.level);
    if (q.frame(frame)) seen.push(q.level);
    t += frame;
  }
  return seen;
}

test('a fast device stays at the best level', () => {
  expect(run(new AutoQuality(0), 300, () => 1 / 60)).toEqual([0]);
  expect(run(new AutoQuality(0), 300, () => 1 / 144)).toEqual([0]);
});

test('a slow device settles where it is smooth, within a few seconds', () => {
  const q = new AutoQuality(0);
  expect(run(q, 9, (level) => [1 / 20, 1 / 30, 1 / 60, 1 / 60][level]!)).toEqual([0, 1, 2]);
});

test('it tries a better level now and then, but less often each time that fails', () => {
  const q = new AutoQuality(1);
  const seen = run(q, 600, (level) => (level === 0 ? 1 / 35 : 1 / 60));
  const tries = seen.filter((level) => level === 0).length;
  expect(tries).toBeGreaterThan(1);
  expect(tries).toBeLessThan(6);
  expect(Math.max(...seen)).toBe(1);
});

test('quality comes back when the device gets faster again', () => {
  const q = new AutoQuality(3);
  run(q, 120, () => 1 / 60);
  expect(q.level).toBe(0);
});

test('a battery saver that caps frames at 30 does not cost the looks', () => {
  const q = new AutoQuality(0);
  run(q, 60, () => 1 / 30);
  expect(q.level).toBe(0);
});

test('one long pause changes nothing', () => {
  const q = new AutoQuality(0);
  run(q, 1.9, () => 1 / 60);
  expect(q.frame(5)).toBe(false);
  expect(run(q, 10, () => 1 / 60)).toEqual([0]);
});

test('each level draws fewer pixels than the one before on a phone, and never more', () => {
  for (const screen of [1, 1.25, 2, 3]) {
    const pixels = LEVELS.map((_, i) => pixelsAt(i, screen));
    for (let i = 1; i < pixels.length; i++) expect(pixels[i]).toBeLessThanOrEqual(pixels[i - 1]!);
    expect(pixels[0]).toBeLessThanOrEqual(2);
  }
  expect(LEVELS.map((_, i) => pixelsAt(i, 3))).toEqual([2, 1.5, 1, 0.75]);
});
