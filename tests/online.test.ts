import { describe, expect, test } from 'vitest';
import { OnlineLink } from '../src/client/online-link';
import { createLine, type LineSettings } from '../src/shared/bad-line';
import { DEFAULT_SETTINGS, readInputs, type RoomSettings, type RoundInfo, type ServerMessage } from '../src/shared/protocol';
import { GameRoom } from '../src/server/game-room';
import { createBrain, thinkBot } from '../src/sim/bots';
import { DT } from '../src/sim/const';
import { idleInput, type PlaneInput } from '../src/sim/flight';
import { PLACES } from '../src/sim/maps';
import { createRng, nextRandom } from '../src/sim/rng';
import type { Room } from '../src/sim/room';
import type { BotBrain } from '../src/sim/state';

/** Sends things through a pretend line, on pretend time, so whole matches run in seconds. */
class Pipe<T> {
  private readonly queue: { at: number; item: T }[] = [];
  private readonly arrival: (now: number) => number;
  constructor(line: LineSettings, random: () => number, private readonly deliver: (item: T) => void) {
    this.arrival = createLine(line, random);
  }
  push(now: number, item: T): void {
    this.queue.push({ at: this.arrival(now), item });
  }
  flush(now: number): void {
    while (this.queue.length && this.queue[0]!.at <= now) this.deliver(this.queue.shift()!.item);
  }
}

type Pilot = (link: OnlineLink) => PlaneInput;

class Player {
  link: OnlineLink | null = null;
  bytesIn = 0;
  corrections: number[] = [];
  results: number[][] = [];
  cuts = 0;
  /** False while the connection is down. */
  connected = true;
  private readonly up: Pipe<Uint8Array>;
  private readonly down: Pipe<string | Uint8Array>;
  private round = 0;

  constructor(
    readonly id: number,
    private readonly match: Match,
    line: LineSettings,
    private readonly pilot: Pilot,
  ) {
    const rng = createRng(id * 77);
    const random = () => nextRandom(rng);
    this.up = new Pipe(line, random, (bytes) => {
      if (this.connected) match.room.input(id, readInputs(bytes)!);
    });
    this.down = new Pipe(line, random, (message) => this.hear(message));
    match.room.add({
      id,
      name: `Player ${id}`,
      rtt: () => line.delay + line.jitter,
      send: (message) => this.down.push(match.now, message),
    });
  }

  drop(): void {
    this.connected = false;
    this.match.room.away(this.id);
  }

  comeBack(): void {
    this.connected = true;
    this.match.room.back(this.id);
  }

  private hear(message: string | Uint8Array): void {
    if (!this.connected) return;
    this.bytesIn += message.length;
    if (typeof message !== 'string') {
      this.link?.receive(message);
      if (this.link && this.link.room.phase === 'round' && this.link.room.world.fighters[this.link.me]?.alive) {
        this.corrections.push(this.link.health.correction);
      }
      return;
    }
    const m = JSON.parse(message) as ServerMessage;
    if (m.t !== 'round') return;
    if (this.link) this.link.begin(m as RoundInfo);
    else this.link = new OnlineLink(m as RoundInfo, PLACES[m.map], (bytes) => this.up.push(this.match.now, bytes));
  }

  step(): void {
    this.up.flush(this.match.now);
    this.down.flush(this.match.now);
    const { link } = this;
    if (!link || !this.connected) return;
    link.tick(this.pilot(link));
    if (link.cut) {
      link.cut = false;
      this.cuts++;
    }
    if (link.room.phase === 'results' && this.round !== link.room.round) {
      this.round = link.room.round;
      this.results.push(link.room.world.fighters.map((f) => f.place));
    }
  }
}

class Match {
  now = 0;
  readonly room: GameRoom;
  readonly players: Player[] = [];
  constructor(settings: Partial<RoomSettings> = {}, seed = 5) {
    this.room = new GameRoom('TEST', { ...DEFAULT_SETTINGS, ...settings }, () => seed);
  }
  join(line: LineSettings, pilot: Pilot): Player {
    const p = new Player(this.players.length + 1, this, line, pilot);
    this.players.push(p);
    return p;
  }
  run(seconds: number, until: () => boolean = () => false): void {
    for (let i = 0; i < seconds / DT && !until(); i++) {
      this.now += DT * 1000;
      this.room.step();
      for (const p of this.players) p.step();
    }
  }
}

/** Flies with a bot's brain, but only sees what a real player's screen would show. */
function goodPilot(): Pilot {
  let brain: BotBrain | null = null;
  let world: unknown;
  return ({ room, me }) => {
    if (world !== room.world) {
      world = room.world;
      brain = createBrain('hard', room.world);
    }
    const f = room.world.fighters[me];
    return f?.alive && room.phase !== 'countdown' ? thinkBot(room.world, f, brain!) : idleInput();
  };
}

const CLEAN: LineSettings = { delay: 0, jitter: 0, loss: 0 };
const FAR: LineSettings = { delay: 150, jitter: 20, loss: 0.005 };
const BAD: LineSettings = { delay: 250, jitter: 60, loss: 0.02 };
const typical = (list: number[], share: number): number => [...list].sort((a, b) => a - b)[Math.floor(list.length * share)] ?? 0;

describe('two players on one server', () => {
  test.each([
    ['a perfect connection', CLEAN, 0.05],
    ['150 ms and some loss', FAR, 1.7],
    ['a bad connection', BAD, 3.5],
  ])('finish rounds together over %s', (_, line, most) => {
    const match = new Match({ skill: 'easy', pace: 'fast' });
    const a = match.join(line, goodPilot());
    const b = match.join(line, goodPilot());
    match.room.start();
    match.run(700, () => a.results.length >= 2 && b.results.length >= 2);
    expect(a.results.length).toBeGreaterThanOrEqual(2);
    // Both screens end with the same places
    expect(a.results[0]).toEqual(b.results[0]);
    expect(a.results[0]!.every((place) => place > 0)).toBe(true);
    // Corrections stay too small to notice
    expect(typical([...a.corrections, ...b.corrections], 0.95)).toBeLessThan(most);
    const perSecond = a.bytesIn / (match.now / 1000);
    console.log(`${line.delay} ms: 95% of corrections under ${typical(a.corrections, 0.95).toFixed(2)} m, 99% ${typical(a.corrections, 0.99).toFixed(2)} m, ${(perSecond / 1000).toFixed(2)} KB/s per player`);
  });
});

test.each(['red-canyon', 'frost-peaks', 'neon-harbor'] as const)('teams play a whole round together in %s', (map) => {
  const match = new Match({ map, mode: 'teams', skill: 'easy', pace: 'fast' });
  const a = match.join(FAR, goodPilot());
  const b = match.join(FAR, goodPilot());
  match.room.start();
  match.run(400, () => a.results.length > 0 && b.results.length > 0);
  expect(a.results[0]).toEqual(b.results[0]);
  expect([...a.results[0]!].sort()).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
  const { world } = a.link!.room;
  expect(world.teams).toBe(true);
  expect(world.fighters.map((f) => f.team)).toEqual(truth(match).world.fighters.map((f) => f.team));
  expect(typical([...a.corrections, ...b.corrections], 0.95)).toBeLessThan(1.7);
});

test('the plane answers at once, whatever the delay', () => {
  const match = new Match();
  let steer = 0;
  const p = match.join(FAR, () => ({ ...idleInput(), steerX: steer }));
  match.room.start();
  match.run(8);
  const f = () => p.link!.room.world.fighters[p.link!.me]!;
  const before = f().yaw;
  steer = 1;
  match.run(0.1);
  expect(Math.abs(f().yaw - before)).toBeGreaterThan(0.01);
});

test('someone who leaves is replaced by a bot, and the round goes on', () => {
  const match = new Match({ pace: 'fast' });
  const a = match.join(CLEAN, goodPilot());
  match.join(CLEAN, goodPilot());
  match.room.start();
  match.run(12);
  match.room.remove(2);
  match.players.pop();
  match.run(400, () => a.results.length > 0);
  expect(a.results).toHaveLength(1);
  expect(match.room.members).toHaveLength(1);
});

/** The server's own view of the match. */
const truth = (match: Match) => (match.room as unknown as { sim: Room }).sim;

describe('losing the connection', () => {
  test('a bot flies meanwhile, and the player gets the same plane and score back', () => {
    const match = new Match({ skill: 'easy', pace: 'slow' });
    const a = match.join(FAR, () => idleInput());
    match.join(FAR, () => idleInput());
    match.room.start();
    match.run(9);
    const plane = truth(match).world.fighters[0]!;
    Object.assign(plane, { score: 350, eliminations: 2 });
    match.run(0.5);
    a.drop();
    match.run(3);
    expect(plane.bot).not.toBeNull();
    // Whatever the bot earns is not the player's
    plane.score += 500;
    match.run(5);
    expect(plane).toMatchObject({ alive: true, score: 350, eliminations: 2 });
    a.comeBack();
    match.run(2);
    expect(plane.bot).toBeNull();
    const { room, me } = a.link!;
    expect(me).toBe(0);
    expect(room.phase).toBe('round');
    const seen = room.world.fighters[0]!;
    expect(seen).toMatchObject({ alive: true, score: 350, eliminations: 2 });
    expect(Math.hypot(seen.x - plane.x, seen.y - plane.y, seen.z - plane.z)).toBeLessThan(60);
    a.corrections = [];
    match.run(3);
    expect(typical(a.corrections, 0.9)).toBeLessThan(1.7);
    // Points count again
    plane.score += 100;
    match.run(0.5);
    expect(plane.score).toBe(450);
  });

  test('someone shot down meanwhile comes back to watch, with their place', () => {
    const match = new Match({ skill: 'easy' });
    const a = match.join(FAR, () => idleInput());
    match.join(FAR, () => idleInput());
    match.room.start();
    match.run(9);
    a.drop();
    match.run(1);
    truth(match).world.fighters[0]!.health = 0;
    match.run(1);
    a.comeBack();
    match.run(1);
    const seen = a.link!.room.world.fighters[0]!;
    expect(seen.alive).toBe(false);
    expect(seen.place).toBe(truth(match).world.fighters[0]!.place);
    expect(seen.place).toBeGreaterThan(0);
    expect(a.link!.room.phase).toBe('round');
  });

  test('coming back during the results shows them, and the next round is normal', () => {
    const match = new Match({ skill: 'hard', pace: 'fast' });
    const a = match.join(CLEAN, () => idleInput());
    const b = match.join(CLEAN, goodPilot());
    match.room.start();
    match.run(20);
    a.drop();
    match.run(400, () => b.results.length > 0);
    a.comeBack();
    match.run(1);
    expect(a.link!.room.phase).toBe('results');
    match.run(30, () => a.link!.room.round === 2 && a.link!.room.phase === 'round');
    expect(a.link!.room.world.fighters[a.link!.me]!.alive).toBe(true);
    match.run(1);
    expect(truth(match).world.fighters[a.link!.me]!.bot).toBeNull();
  });

  test('a silent connection counts too, until it speaks again', () => {
    const match = new Match({ skill: 'easy' });
    const a = match.join(CLEAN, () => idleInput());
    match.room.start();
    match.run(9);
    const { link } = a;
    a.link = null;
    match.run(3);
    expect(truth(match).world.fighters[0]!.bot).not.toBeNull();
    expect(match.room.idlers()).toEqual([]);
    a.link = link;
    match.run(3);
    expect(truth(match).world.fighters[0]!.bot).toBeNull();
  });
});

test('a late player watches the round as it is, then flies in the next one', () => {
  const match = new Match({ skill: 'easy', pace: 'fast' });
  const a = match.join(CLEAN, goodPilot());
  match.room.start();
  match.run(12);
  const b = match.join(FAR, goodPilot());
  match.run(1.5);
  const { room } = b.link!;
  expect(b.link!.me).toBe(-1);
  expect(room.phase).toBe('round');
  const real = truth(match).world;
  expect(room.world.fighters.map((f) => f.alive)).toEqual(real.fighters.map((f) => f.alive));
  expect(room.world.fighters.map((f) => f.score)).toEqual(real.fighters.map((f) => f.score));
  expect(real.tick - room.world.tick).toBeLessThan(40);
  match.run(500, () => b.link!.room.round === 2 && b.link!.room.phase === 'round');
  expect(b.link!.me).toBe(1);
  expect(room.entrants.filter((e) => e.bot)).toHaveLength(6);
  expect(a.link!.me).toBe(0);
});

test('a frozen page rejoins the round where it is now', () => {
  const match = new Match({ skill: 'easy' });
  const a = match.join(FAR, () => idleInput());
  match.room.start();
  match.run(9);
  // Messages keep arriving while the page itself stands still
  const { link } = a;
  a.link = null;
  for (let i = 0; i < 180; i++) {
    match.now += DT * 1000;
    match.room.step();
  }
  a.link = link;
  match.run(1.5);
  a.corrections = [];
  match.run(2);
  expect(typical(a.corrections, 0.9)).toBeLessThan(1.7);
});
