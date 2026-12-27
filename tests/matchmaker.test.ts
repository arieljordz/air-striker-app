import { expect, test } from 'vitest';
import { Matchmaker } from '../src/server/matchmaker';

const solo = (...maps: string[]) => ({ modes: ['solo'], maps });
const make = (random = 0) => new Matchmaker(8, 15_000, () => random);

test('eight players start at once', () => {
  const m = make();
  for (let id = 1; id <= 7; id++) m.add(id, solo('a'), id);
  expect(m.next(100)).toBeNull();
  m.add(8, solo('a'), 100);
  m.add(9, solo('a'), 101);
  expect(m.next(101)).toEqual({ ids: [1, 2, 3, 4, 5, 6, 7, 8], mode: 'solo', map: 'a' });
  expect(m.next(101)).toBeNull();
  expect(m.size).toBe(1);
});

test('fewer start once the first has waited 15 seconds', () => {
  const m = make();
  m.add(1, solo('a'), 0);
  m.add(2, solo('a'), 9000);
  expect(m.statusOf(2, 9000)).toEqual({ players: 2, wait: 6000 });
  expect(m.untilNext(9000)).toBe(6000);
  expect(m.next(14_999)).toBeNull();
  expect(m.next(15_000)?.ids).toEqual([1, 2]);
  expect(m.untilNext(15_000)).toBeNull();
});

test('only players who share a place and a mode are put together', () => {
  const m = make();
  m.add(1, solo('a'), 0);
  m.add(2, solo('b'), 0);
  m.add(3, solo('a', 'b', 'c'), 0);
  m.add(4, solo('b', 'c'), 0);
  m.add(5, { modes: ['teams'], maps: ['a', 'b'] }, 0);
  expect(m.next(15_000)).toEqual({ ids: [1, 3], mode: 'solo', map: 'a' });
  expect(m.next(15_000)).toEqual({ ids: [2, 4], mode: 'solo', map: 'b' });
  expect(m.next(15_000)).toEqual({ ids: [5], mode: 'teams', map: 'a' });
});

test('an open-minded player goes where most others are', () => {
  const m = make();
  m.add(1, solo('a', 'b'), 0);
  m.add(2, solo('a'), 1);
  m.add(3, solo('b'), 1);
  m.add(4, solo('b'), 1);
  expect(m.next(15_000)).toMatchObject({ map: 'b', ids: [1, 3, 4] });
});

test('places that suit a group equally well all get their turn', () => {
  const chosen = [0, 0.3, 0.6, 0.99].map((random) => {
    const m = make(random);
    m.add(1, { modes: ['solo', 'teams'], maps: ['a', 'b'] }, 0);
    m.add(2, { modes: ['solo', 'teams'], maps: ['a', 'b', 'c'] }, 0);
    const group = m.next(15_000)!;
    expect(group.ids).toEqual([1, 2]);
    return `${group.mode} ${group.map}`;
  });
  expect(chosen).toEqual(['solo a', 'solo b', 'teams a', 'teams b']);
});

test('someone who stops looking is forgotten', () => {
  const m = make();
  m.add(1, solo('a'), 0);
  m.remove(1);
  expect(m.next(60_000)).toBeNull();
  expect(m.statusOf(1, 0)).toBeNull();
});
