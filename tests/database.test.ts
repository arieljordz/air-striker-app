import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { readBackup, rehearse, restore, writeBackup } from '../src/server/backup';
import { Leaderboard } from '../src/server/leaderboard';
import { MemoryScores, PostgresScores, type Database, type Score } from '../src/server/scores';
import { APP_NAME } from '../src/shared/app';
import { MAPS, MODES, type HighScores } from '../src/shared/protocol';

// Real Postgres, running inside this process

const postgres = new PGlite();
const database = {
  // Like pg, several commands at once are fine as long as there are no values
  query: async (text: string, values?: unknown[]) => (values ? postgres.query(text, values) : { rows: (await postgres.exec(text)).at(-1)?.rows ?? [] }),
} as unknown as Database;

const HOUR = 3_600_000;
const make = (n: number, over: Partial<Score> = {}): Score => ({
  id: randomUUID(),
  name: `P${n}`,
  score: (n * 37) % 900,
  eliminations: n % 5,
  map: MAPS[n % MAPS.length]!,
  mode: MODES[n % MODES.length]!,
  at: new Date(Date.now() - n * HOUR),
  ...over,
});
const tables = async (): Promise<string[]> =>
  (await postgres.query<{ tablename: string }>(`select tablename from pg_tables where schemaname = 'public' order by 1`)).rows.map((r) => r.tablename);
const byId = (all: Score[]): Score[] => [...all].sort((a, b) => (a.id < b.id ? -1 : 1));

// Starting takes a while when every test file runs at once
beforeAll(() => postgres.waitReady);
beforeEach(async () => {
  await postgres.exec('drop table if exists scores');
});
afterAll(() => postgres.close());

test('Postgres gives the same lists as the memory store', async () => {
  const real = new PostgresScores(database);
  const memory = new MemoryScores();
  const scores = [
    ...Array.from({ length: 500 }, (_, n) => make(n)),
    make(1, { name: `Bobby'); drop table scores;--`, score: 5000 }),
    make(2, { name: '日本 {a,"b"} \\ ✈', score: 5000 }),
  ];
  await real.add(scores);
  await memory.add(scores);
  for (const map of MAPS) {
    for (const since of [null, new Date(Date.now() - 24 * HOUR)]) {
      const rows = await real.top(map, since);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows).toEqual(await memory.top(map, since));
    }
  }
});

test('saving the same scores twice keeps one of each', async () => {
  const store = new PostgresScores(database);
  const scores = [make(1), make(2)];
  await store.add(scores);
  await store.add([...scores, make(3)]);
  expect(await store.all()).toHaveLength(3);
});

test('a new server finds the old scores, and clears out only those that no list can show', async () => {
  const [map, mode] = ['red-canyon', 'solo'] as const;
  const old = Array.from({ length: 130 }, (_, n) => make(n, { map, mode, score: n, at: new Date(Date.now() - 100 * HOUR) }));
  const fresh = make(0, { map, mode, score: 0, at: new Date() });
  await new PostgresScores(database).add([...old, fresh]);
  expect(await new PostgresScores(database).all()).toHaveLength(131);
  const board = new Leaderboard(new PostgresScores(database, 'scores', true), true);
  const { rows, lasting } = JSON.parse(await board.top(map, 'all')) as HighScores;
  expect(lasting).toBe(true);
  expect(rows.map((r) => r.score)).toEqual(Array.from({ length: 100 }, (_, i) => 129 - i));
  const left = await new PostgresScores(database).all();
  expect(left).toHaveLength(101);
  expect(left.some((s) => s.id === fresh.id)).toBe(true);
});

test('a backup brings every score back after the database is lost, and can be repeated', async () => {
  const scores = Array.from({ length: 450 }, (_, n) => make(n));
  await restore(new PostgresScores(database), scores);
  const file = writeBackup(await new PostgresScores(database).all());

  await postgres.exec('drop table scores');
  const fresh = new PostgresScores(database);
  await restore(fresh, readBackup(file));
  expect(byId(await fresh.all())).toEqual(byId(scores));

  const later = make(999);
  await fresh.add([later]);
  await restore(fresh, readBackup(file));
  expect(await fresh.all()).toHaveLength(451);
});

test('the restore test leaves the real scores alone and cleans up, also when it fails', async () => {
  const store = new PostgresScores(database);
  const real = [make(1), make(2)];
  await store.add(real);
  const backup = Array.from({ length: 300 }, (_, n) => make(n));
  await rehearse(database, backup);
  expect(await tables()).toEqual(['scores']);
  await expect(rehearse(database, [backup[0]!, backup[0]!])).rejects.toThrow('differ');
  expect(await tables()).toEqual(['scores']);
  expect(byId(await store.all())).toEqual(byId(real));
});

test('damaged backups are refused as a whole', () => {
  const good = writeBackup([make(1), make(2)]);
  expect(readBackup(good)).toHaveLength(2);
  expect(readBackup(writeBackup([]))).toEqual([]);
  expect(() => readBackup(good.slice(0, -20))).toThrow('damaged');
  expect(() => readBackup('null')).toThrow('not a score backup');
  expect(() => readBackup('{"scores":[]}')).toThrow('not a score backup');
  const spoil = (change: object): string => writeBackup([make(1), { ...make(2), ...change }]);
  for (const bad of [{ id: 'x' }, { score: -1 }, { score: 1.5 }, { name: 4 }, { map: 'moon' }, { mode: 'x' }, { at: 'soon' }, { eliminations: 2 ** 40 }]) {
    expect(() => readBackup(spoil(bad))).toThrow('Score 2');
  }
});

test('the home screen name is the name of the game', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as Record<string, string>;
  expect([manifest.name, manifest.short_name]).toEqual([APP_NAME, APP_NAME]);
});
