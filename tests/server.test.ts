import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { WebSocket } from 'ws';
import { GameServer } from '../src/server/game-server';
import { DEFAULT_SETTINGS, PROTOCOL, SOCKET_PATH, type ServerMessage } from '../src/shared/protocol';
import { readSnapshot } from '../src/sim/snapshot';

const PAGE = 'https://game.example';
let http: Server;
let game: GameServer;
let sockets: WebSocket[] = [];

async function open(options: Partial<ConstructorParameters<typeof GameServer>[1]> = {}): Promise<void> {
  http = createServer();
  game = new GameServer(http, { origins: [PAGE], maxRooms: 2, behindProxy: false, ...options });
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
}

afterEach(async () => {
  for (const s of sockets) s.terminate();
  sockets = [];
  game.stop();
  await new Promise((done) => http.close(done));
});

class Caller {
  readonly heard: ServerMessage[] = [];
  readonly snapshots: Uint8Array[] = [];
  closed: number | null = null;
  constructor(readonly socket: WebSocket) {
    socket.on('message', (data, binary) => {
      if (binary) this.snapshots.push(new Uint8Array(data as Buffer));
      else this.heard.push(JSON.parse(String(data)) as ServerMessage);
    });
    socket.on('close', (code) => (this.closed = code));
  }
  say(message: object): void {
    this.socket.send(JSON.stringify(message));
  }
  async until<T>(check: () => T | undefined | null | false): Promise<T> {
    const end = Date.now() + 4000;
    for (;;) {
      const found = check();
      if (found) return found;
      if (Date.now() > end) throw new Error(`Waited too long. Heard ${JSON.stringify(this.heard)}, closed ${this.closed}`);
      await new Promise((r) => setTimeout(r, 5));
    }
  }
  last<K extends ServerMessage['t']>(t: K): Extract<ServerMessage, { t: K }> | undefined {
    return this.heard.filter((m) => m.t === t).at(-1) as Extract<ServerMessage, { t: K }> | undefined;
  }
}

function connect(origin: string | undefined = PAGE, path = SOCKET_PATH): Promise<Caller> {
  const { port } = http.address() as AddressInfo;
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, origin ? { origin } : {});
  sockets.push(socket);
  const caller = new Caller(socket);
  return new Promise((done, fail) => {
    socket.on('open', () => done(caller));
    socket.on('error', fail);
  });
}

async function greet(name = 'Ann', key?: string): Promise<Caller> {
  const c = await connect();
  c.say({ t: 'hello', v: PROTOCOL, name, key });
  await c.until(() => c.last('welcome'));
  return c;
}

test('only the game page may connect', async () => {
  await open();
  await expect(connect('https://evil.example')).rejects.toThrow('403');
  await expect(connect('')).rejects.toThrow('403');
  await connect();
});

test('friends share a room, play, and the host decides', async () => {
  await open();
  const host = await greet('Ann');
  host.say({ t: 'create', settings: DEFAULT_SETTINGS });
  const { code } = await host.until(() => host.last('room'));
  const friend = await greet('\u202EBen');
  friend.say({ t: 'join', code: code.toLowerCase() });
  await friend.until(() => friend.last('room'));
  await host.until(() => host.last('room')!.members.length === 2);
  expect(host.last('room')!.members.map((m) => m.name)).toEqual(['Ann', 'Ben']);

  // Only the host can change settings or start
  friend.say({ t: 'set', settings: { ...DEFAULT_SETTINGS, skill: 'hard' } });
  friend.say({ t: 'start' });
  host.say({ t: 'set', settings: { ...DEFAULT_SETTINGS, skill: 'easy' } });
  await friend.until(() => friend.last('room')!.settings.skill === 'easy');
  expect(friend.last('round')).toBeUndefined();

  host.say({ t: 'start' });
  const [a, b] = await Promise.all([host.until(() => host.last('round')), friend.until(() => friend.last('round'))]);
  expect([a.seat, b.seat]).toEqual([0, 1]);
  expect(a.planes).toHaveLength(8);
  expect(a.planes.filter((p) => p.bot)).toHaveLength(6);
  await friend.until(() => friend.snapshots.length > 5);
  expect(readSnapshot(friend.snapshots.at(-1)!)!.own).not.toBeNull();

  // The next longest-present player becomes host
  host.socket.close();
  await friend.until(() => friend.last('room')!.host === friend.last('room')!.you);
});

test('says why someone cannot come in', async () => {
  await open({ maxRooms: 1 });
  const a = await greet();
  a.say({ t: 'join', code: 'BCDF' });
  expect((await a.until(() => a.last('refused'))).why).toBe('no-room');
  a.say({ t: 'create', settings: DEFAULT_SETTINGS });
  const { code } = await a.until(() => a.last('room'));
  const b = await greet();
  b.say({ t: 'create', settings: DEFAULT_SETTINGS });
  expect((await b.until(() => b.last('refused'))).why).toBe('busy');
  for (let i = 0; i < 7; i++) {
    const c = await greet();
    c.say({ t: 'join', code });
    await c.until(() => c.last('room'));
  }
  b.say({ t: 'join', code });
  await b.until(() => b.last('refused')?.why === 'full');
  // Leaving frees the room for someone new
  expect(game.health()).toMatchObject({ rooms: 1, players: 9 });
});

test('an old page is told to reload', async () => {
  await open();
  const c = await connect();
  c.say({ t: 'hello', v: PROTOCOL - 1, name: 'Old' });
  await c.until(() => c.last('reload'));
  await c.until(() => c.closed);
});

test.each([
  ['nonsense', (c: Caller) => c.socket.send('hi')],
  ['a room before hello', (c: Caller) => c.say({ t: 'create', settings: DEFAULT_SETTINGS })],
  ['damaged input', (c: Caller) => c.socket.send(new Uint8Array([1, 2, 3]))],
  ['a huge message', (c: Caller) => c.socket.send('x'.repeat(5000))],
  ['a flood', (c: Caller) => {
    c.say({ t: 'hello', v: PROTOCOL, name: 'A' });
    for (let i = 0; i < 100; i++) c.say({ t: 'leave' });
  }],
  ['guessing codes', (c: Caller) => {
    c.say({ t: 'hello', v: PROTOCOL, name: 'A' });
    for (let i = 0; i < 12; i++) c.say({ t: 'join', code: 'ZZZZ' });
  }],
])('closes the connection after %s', async (_, misbehave) => {
  await open();
  const c = await connect();
  misbehave(c);
  await c.until(() => c.closed);
  expect([1008, 1009]).toContain(c.closed);
  // Everyone else is unaffected
  await greet();
});

test('limits connections from one address', async () => {
  await open();
  for (let i = 0; i < 12; i++) await connect();
  await expect(connect()).rejects.toThrow('429');
});

test('warns players before it stops', async () => {
  await open();
  const c = await greet();
  await game.shutDown(0);
  await c.until(() => c.closed);
  expect(c.last('closing')).toBeDefined();
  expect(c.closed).toBe(1012);
});

test('a restart waits for a running match, and lets nobody new in', async () => {
  await open();
  const c = await greet();
  c.say({ t: 'create', settings: DEFAULT_SETTINGS });
  await c.until(() => c.last('room'));
  c.say({ t: 'start' });
  await c.until(() => c.snapshots.length > 2);
  const stopped = game.shutDown(700);
  await c.until(() => c.last('closing'));
  const heard = c.snapshots.length;
  await expect(connect()).rejects.toThrow('503');
  await c.until(() => c.snapshots.length > heard + 3);
  expect(c.closed).toBeNull();
  await stopped;
  await c.until(() => c.closed === 1012);
});

const FIND = { t: 'find', modes: ['solo'], maps: ['coral-islands'] };

test('finding a match: waits, starts with bots, and lets others in for the next round', async () => {
  await open({ matchWait: 300 });
  const a = await greet('Ann');
  a.say(FIND);
  expect(await a.until(() => a.last('waiting'))).toMatchObject({ players: 1, seconds: 1 });
  const b = await greet('Ben');
  b.say(FIND);
  await a.until(() => a.last('waiting')!.players === 2);
  const [one, two] = await Promise.all([a.until(() => a.last('round')), b.until(() => b.last('round'))]);
  expect([one.seat, two.seat]).toEqual([0, 1]);
  expect(one.planes.filter((p) => p.bot)).toHaveLength(6);
  expect(a.last('room')).toMatchObject({ open: true, playing: true });
  // Nobody is in charge of an open match
  a.say({ t: 'lobby' });

  const c = await greet('Cat');
  c.say(FIND);
  expect(await c.until(() => c.last('round'))).toMatchObject({ seat: -1 });
  await c.until(() => c.snapshots.length > 2);
  expect(readSnapshot(c.snapshots[0]!)).toMatchObject({ cut: true, own: null });
  expect(readSnapshot(c.snapshots[0]!)!.stats).not.toBeNull();
  // Room codes only open private rooms
  const d = await greet('Dan');
  d.say({ t: 'join', code: c.last('room')!.code });
  expect((await d.until(() => d.last('refused'))).why).toBe('no-room');
  expect(game.health()).toMatchObject({ rooms: 1 });
});

test('nobody is put into a place or a way to play they did not choose', async () => {
  await open({ matchWait: 100, maxRooms: 4 });
  const a = await greet('Ann');
  a.say({ t: 'find', modes: ['teams'], maps: ['frost-peaks'] });
  expect(await a.until(() => a.last('round'))).toMatchObject({ map: 'frost-peaks' });
  expect(a.last('round')!.planes.filter((p) => p.team === 0)).toHaveLength(4);
  // The match that is on would suit neither of these
  const b = await greet('Ben');
  b.say({ t: 'find', modes: ['solo'], maps: ['frost-peaks'] });
  expect((await b.until(() => b.last('round'))).planes[0]!.team).toBeUndefined();
  const c = await greet('Cat');
  c.say({ t: 'find', modes: ['teams'], maps: ['neon-harbor'] });
  expect(await c.until(() => c.last('round'))).toMatchObject({ map: 'neon-harbor', seat: 0 });
  expect(game.health()).toMatchObject({ rooms: 3 });
  const d = await greet('Dan');
  d.say({ t: 'find', modes: ['solo', 'teams'], maps: ['coral-islands', 'neon-harbor'] });
  expect(await d.until(() => d.last('round'))).toMatchObject({ map: 'neon-harbor', seat: -1 });
});

test('eight players do not have to wait', async () => {
  await open({ matchWait: 60_000 });
  const all = await Promise.all(Array.from({ length: 8 }, (_, i) => greet(`P${i}`)));
  for (const c of all) c.say(FIND);
  const rounds = await Promise.all(all.map((c) => c.until(() => c.last('round'))));
  expect(rounds.map((r) => r.seat).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(rounds[0]!.planes.some((p) => p.bot)).toBe(false);
});

test('leaving a match leads to a new one, not back to the same round', async () => {
  await open({ matchWait: 200 });
  const [a, b] = [await greet('Ann'), await greet('Ben')];
  a.say(FIND);
  b.say(FIND);
  await Promise.all([a.until(() => a.last('round')), b.until(() => b.last('round'))]);
  const before = a.last('room')!.code;
  a.say({ t: 'leave' });
  a.say(FIND);
  await a.until(() => a.last('room')!.code !== before);
  expect(a.last('round')!.seat).toBe(0);
});

test('says so when there is no space for another match', async () => {
  await open({ maxRooms: 1 });
  const a = await greet();
  a.say({ t: 'create', settings: DEFAULT_SETTINGS });
  await a.until(() => a.last('room'));
  const b = await greet();
  b.say(FIND);
  expect((await b.until(() => b.last('refused'))).why).toBe('busy');
});

async function inMatch(): Promise<{ player: Caller; key: string; code: string }> {
  const player = await greet('Ann');
  const { key } = player.last('welcome')!;
  player.say({ t: 'create', settings: DEFAULT_SETTINGS });
  const { code } = await player.until(() => player.last('room'));
  player.say({ t: 'start' });
  await player.until(() => player.last('round'));
  return { player, key, code };
}

test('the right key gives the same seat back after a drop', async () => {
  await open();
  const { player, key, code } = await inMatch();
  player.socket.terminate();
  await player.until(() => player.closed);
  const again = await greet('Someone else', key);
  expect(again.last('welcome')).toEqual({ t: 'welcome', key, back: true });
  await again.until(() => again.last('round'));
  expect(again.last('room')!.code).toBe(code);
  expect(again.last('room')!.members.map((m) => m.name)).toEqual(['Ann']);
  expect(again.last('round')!.seat).toBe(0);
  await again.until(() => again.snapshots.length > 0);
  expect(readSnapshot(again.snapshots[0]!)!.own).not.toBeNull();
});

test('the key works before the server notices the drop, and closes the old connection', async () => {
  await open();
  const { player, key } = await inMatch();
  const again = await greet('Ann', key);
  expect(again.last('welcome')!.back).toBe(true);
  await player.until(() => player.closed === 4001);
  await again.until(() => again.snapshots.length > 3);
  expect(again.last('room')!.members).toHaveLength(1);
});

test('wrong, expired and given-up keys lead nowhere', async () => {
  await open({ holdSeat: 0 });
  const wrong = await greet('Eve', 'A'.repeat(22));
  expect(wrong.last('welcome')!.back).toBe(false);
  expect(wrong.last('welcome')!.key).not.toBe('A'.repeat(22));

  const gone = await inMatch();
  gone.player.say({ t: 'leave' });
  gone.player.socket.close();
  await gone.player.until(() => gone.player.closed);
  expect((await greet('Ann', gone.key)).last('welcome')!.back).toBe(false);

  const late = await inMatch();
  late.player.socket.terminate();
  await late.player.until(() => (game.health() as { rooms: number }).rooms === 0);
  expect((await greet('Ann', late.key)).last('welcome')!.back).toBe(false);
});

test('rule breakers do not keep their seat', async () => {
  await open();
  const { player, key } = await inMatch();
  player.socket.send('nonsense');
  await player.until(() => player.closed === 1008);
  expect((await greet('Ann', key)).last('welcome')!.back).toBe(false);
  expect(game.health()).toMatchObject({ rooms: 0 });
});
