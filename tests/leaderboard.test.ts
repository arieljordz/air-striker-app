import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, vi } from 'vitest';
import { createAnswers } from '../src/server/answers';
import { GameRoom } from '../src/server/game-room';
import { Leaderboard, startOfDay, type RoundScores } from '../src/server/leaderboard';
import { politeName } from '../src/server/polite';
import { MemoryScores, PostgresScores, type Score, type Scores } from '../src/server/scores';
import { BOARD_SIZE, DEFAULT_SETTINGS, type HighScores, type ModeName, type ServerMessage } from '../src/shared/protocol';
import type { Room } from '../src/sim/room';

// Which rounds count

interface Played {
  room: GameRoom;
  saved: RoundScores[];
  told: ServerMessage[];
  fighters(): Room['world']['fighters'];
  /** Plays until the round is over, or until `stop` says so. */
  play(stop?: () => boolean): void;
}

function match(people: number, { open = true, mode = 'solo' as ModeName, seed = 1 } = {}): Played {
  const saved: RoundScores[] = [];
  const told: ServerMessage[] = [];
  const room = new GameRoom('TEST', { ...DEFAULT_SETTINGS, mode }, () => seed, open, (s) => saved.push(s));
  for (let id = 1; id <= people; id++) {
    room.add({ id, name: `P${id}`, rtt: () => 0, send: (m) => typeof m === 'string' && told.push(JSON.parse(m) as ServerMessage) });
  }
  room.start();
  const sim = (): Room => (room as unknown as { sim: Room }).sim;
  let first = 1;
  const inputs = [0, 1].map(() => ({ steerX: 0.25, steerY: 0.02, fire: true, boost: false, touch: false }));
  return {
    room,
    saved,
    told,
    fighters: () => sim().world.fighters,
    play(stop = () => sim().phase === 'results') {
      for (let t = 0; t < 40_000 && room.playing && !stop(); t++) {
        if (sim().phase === 'round' && t % 2 === 0) {
          for (const m of room.members) room.input(m.id, { round: 1, first, view: 0, inputs });
          first += 2;
        }
        room.step();
      }
    },
  };
}

test.each(['solo', 'teams'] as const)('a match between strangers saves what the scoreboard shows: %s', (mode) => {
  let kept = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const m = match(3, { mode, seed });
    m.play();
    const shown = m.fighters().slice(0, 3).filter((f) => f.score > 0);
    expect(m.saved).toHaveLength(shown.length ? 1 : 0);
    if (!shown.length) continue;
    expect(m.saved[0]).toEqual({
      map: 'coral-islands',
      mode,
      players: shown.map(({ name, score, eliminations }) => ({ name, score, eliminations })),
    });
    kept += shown.length;
  }
  expect(kept).toBeGreaterThan(3);
});

test('players are told whether their score counts', () => {
  const ranked = (m: Played): unknown => m.told.find((o) => o.t === 'round' && o.seat === 0);
  expect(ranked(match(2))).toMatchObject({ ranked: true });
  expect(ranked(match(1))).toMatchObject({ ranked: false });
  expect(ranked(match(4, { open: false }))).toMatchObject({ ranked: false });
});

test.each([
  ['one player against bots', 1, true],
  ['a private room', 4, false],
])('%s saves nothing', (_, people, open) => {
  for (let seed = 1; seed <= 3; seed++) {
    const m = match(people, { open, seed });
    m.play();
    expect(m.fighters().some((f) => f.score > 0)).toBe(true);
    expect(m.saved).toEqual([]);
  }
});

test('leaving after being shot down does not cancel a score, even for the last to leave', () => {
  let kept = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const m = match(2, { mode: 'teams', seed });
    m.play(() => m.fighters().slice(0, 2).every((f) => !f.alive) || m.fighters().some((f) => f.place === 1));
    const before = m.fighters().slice(0, 2).map(({ name, score }) => ({ name, score }));
    m.room.remove(1);
    m.room.remove(2);
    m.play(() => false);
    expect(m.room.playing).toBe(false);
    for (const p of m.saved[0]?.players ?? []) {
      // A teammate may still win it for them after they left
      expect([0, 300]).toContain(p.score - before.find((b) => b.name === p.name)!.score);
      kept++;
    }
    expect(m.saved.length).toBeLessThanOrEqual(1);
  }
  expect(kept).toBeGreaterThan(3);
});

test('a match left during the countdown just ends', () => {
  const m = match(2);
  m.room.remove(1);
  m.room.remove(2);
  expect(m.room.playing).toBe(false);
  expect(m.saved).toEqual([]);
});

// The lists

const at = (iso: string): Date => new Date(iso);
const players = (...scores: number[]): RoundScores['players'] => scores.map((score) => ({ name: `S${score}`, score, eliminations: 1 }));
const read = async (b: Leaderboard, period: 'today' | 'all', map: RoundScores['map'] = 'red-canyon'): Promise<number[]> =>
  (JSON.parse(await b.top(map, period)) as HighScores).rows.map((r) => r.score);

test('today starts at midnight UTC, all time keeps everything, and maps are apart', async () => {
  let now = at('2027-01-05T23:59:00Z');
  const b = new Leaderboard(new MemoryScores(), false, 1, () => now);
  b.save({ map: 'red-canyon', mode: 'solo', players: players(500, 900) });
  b.save({ map: 'frost-peaks', mode: 'teams', players: players(700) });
  await b.settle(1000);
  expect(await read(b, 'today')).toEqual([900, 500]);
  now = at('2027-01-06T00:00:30Z');
  expect(await read(b, 'today')).toEqual([]);
  b.save({ map: 'red-canyon', mode: 'solo', players: players(600) });
  await b.settle(1000);
  expect(await read(b, 'today')).toEqual([600]);
  expect(await read(b, 'all')).toEqual([900, 600, 500]);
  expect(await read(b, 'all', 'frost-peaks')).toEqual([700]);
  expect(startOfDay(now)).toEqual(at('2027-01-06T00:00:00Z'));
});

test('a list holds the best 100, with level scores in order of eliminations, then time', async () => {
  const store = new MemoryScores();
  const one = (id: string, score: number, eliminations: number, minute: number): Score => ({
    id, name: id, score, eliminations, map: 'red-canyon', mode: 'solo', at: new Date(minute * 60_000),
  });
  await store.add(Array.from({ length: 120 }, (_, i) => one(`n${i}`, i, 0, i)));
  await store.add([one('late', 500, 3, 9), one('early', 500, 3, 1), one('sharp', 500, 4, 20), one('late', 999, 9, 0)]);
  const rows = await store.top('red-canyon', null);
  expect(rows).toHaveLength(BOARD_SIZE);
  expect(rows.slice(0, 4).map((r) => r.name)).toEqual(['sharp', 'early', 'late', 'n119']);
});

test('lists come from memory until a new score changes them', async () => {
  const store = new MemoryScores();
  const top = vi.spyOn(store, 'top');
  const b = new Leaderboard(store, true, 1);
  await Promise.all([read(b, 'all'), read(b, 'all'), read(b, 'all')]);
  expect(top).toHaveBeenCalledTimes(1);
  b.save({ map: 'red-canyon', mode: 'solo', players: players(10) });
  await b.settle(1000);
  expect(await read(b, 'all')).toEqual([10]);
  expect(top).toHaveBeenCalledTimes(2);
});

test('a database that is away loses no scores and saves none twice', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const inner = new MemoryScores();
  let failures = 3;
  const flaky: Scores = {
    async add(scores) {
      // The last failure happens after the scores arrived, like a dropped connection
      if (failures === 1) await inner.add(scores);
      if (failures-- > 0) throw new Error('away');
      await inner.add(scores);
    },
    top: async (map, since) => {
      if (failures > 0) throw new Error('away');
      return inner.top(map, since);
    },
  };
  const b = new Leaderboard(flaky, true, 5);
  b.save({ map: 'red-canyon', mode: 'solo', players: players(1) });
  await expect(read(b, 'all')).rejects.toThrow('away');
  b.save({ map: 'red-canyon', mode: 'solo', players: players(2) });
  await b.settle(2000);
  expect(await read(b, 'all')).toEqual([2, 1]);
  warn.mockRestore();
});

test('Postgres gets values apart from the commands, and makes its table again after a failure', async () => {
  const asked: { text: string; values?: unknown[] }[] = [];
  let down = true;
  const database = {
    query: async (text: string, values?: unknown[]) => {
      asked.push({ text, values });
      if (down) throw new Error('down');
      return { rows: [] };
    },
  };
  const store = new PostgresScores(database as unknown as ConstructorParameters<typeof PostgresScores>[0]);
  const score: Score = { id: 'x', name: "Bobby'); drop table scores;--", score: 5, eliminations: 0, map: 'red-canyon', mode: 'solo', at: new Date(0) };
  await expect(store.add([score])).rejects.toThrow('down');
  down = false;
  await store.add([score]);
  await store.top('red-canyon', null);
  expect(asked).toHaveLength(4);
  expect(asked.filter((a) => a.text.includes('create table'))).toHaveLength(2);
  expect(asked.every((a) => !a.text.includes('Bobby'))).toBe(true);
  expect(asked[2]!.values).toEqual([['x'], [score.name], [5], [0], ['red-canyon'], ['solo'], [score.at]]);
});

// Web requests

test('anyone can read the lists, only the game page from a browser, and nobody can send a score', async () => {
  const board = new Leaderboard(new MemoryScores(), false, 1);
  board.save({ map: 'red-canyon', mode: 'teams', players: players(42) });
  await board.settle(1000);
  const answer = createAnswers(board, () => ({ ok: true }), ['https://game.example']);
  const http = createServer((req, res) => void answer(req, res));
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const ask = (path: string, init?: RequestInit): Promise<Response> => fetch(base + path, init);

  const good = await ask('/scores?map=red-canyon&period=today', { headers: { origin: 'https://game.example' } });
  expect(good.headers.get('access-control-allow-origin')).toBe('https://game.example');
  expect(await good.json()).toEqual({ rows: [{ name: 'S42', score: 42, eliminations: 1, mode: 'teams' }], lasting: false });
  const stranger = await ask('/scores?map=red-canyon&period=all', { headers: { origin: 'https://evil.example' } });
  expect(stranger.headers.get('access-control-allow-origin')).toBeNull();

  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    expect((await ask('/scores?map=red-canyon&period=today', { method, body: '{"score":1}' })).status).toBe(405);
  }
  for (const bad of ['', '?map=red-canyon', '?map=x&period=all', "?map=red-canyon&period=all'--"]) {
    expect((await ask(`/scores${bad}`)).status).toBe(400);
  }
  expect((await ask('/other')).status).toBe(404);
  expect(await (await ask('/healthz')).json()).toEqual({ ok: true });
  await new Promise((done) => http.close(done));
});

// Names

test('offensive names are swapped, and ordinary ones that look like them are not', () => {
  for (const bad of ['Fuck', 'f.u.c.k', 'FUUUCK you', 'sh1t', 'xXnaziXx nazi', 'b!tch', 'Fück', 'c-u-n-t']) {
    expect(politeName(bad)).toMatch(/^Pilot \d{3}$/);
  }
  for (const fine of ['Scunthorpe', 'Nigeria', 'Niger', 'Hitchcock', 'Grape', 'Dick', 'Shitake Mo', 'Cockpit', 'Ann', 'Ariel', '日本', 'Pilot', '1234', 'Class Act']) {
    expect(politeName(fine)).toBe(fine);
  }
});
