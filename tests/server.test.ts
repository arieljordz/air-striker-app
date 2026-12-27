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

async function greet(name = 'Ann'): Promise<Caller> {
  const c = await connect();
  c.say({ t: 'hello', v: PROTOCOL, name });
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
