import { randomInt } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import {
  cleanName,
  CODE_LENGTH,
  CODE_LETTERS,
  MAX_MESSAGE,
  PROTOCOL,
  readClientMessage,
  readInputs,
  SOCKET_PATH,
  type ClientMessage,
  type Refusal,
  type ServerMessage,
} from '../shared/protocol';
import { DT } from '../sim/const';
import { GameRoom, type Member } from './game-room';
import { addressOf, Allowance, originAllowed } from './limits';

export interface ServerOptions {
  /** Page addresses that may connect. Empty means only pages from this same host. */
  origins: string[];
  maxRooms: number;
  behindProxy: boolean;
}

const MAX_CONNECTIONS = 80;
const MAX_PER_ADDRESS = 12;
const PING_EVERY = 2000;
const GONE_AFTER = 15_000;
const HELLO_WITHIN = 10_000;
/** A room nobody has started for this long is closed, so forgotten tabs do not hold a place. */
const IDLE_ROOM = 15 * 60_000;
const MAX_WRONG_CODES = 10;
/** Stop sending to a connection this far behind, in bytes. */
const MAX_BACKLOG = 256 * 1024;
/** After a stall, catch up by at most this much. */
const MOST_OWED = 0.15;

const BAD_MESSAGE = 1008;
const RESTARTING = 1012;

interface Client {
  socket: WebSocket;
  member: Member | null;
  room: GameRoom | null;
  rtt: number;
  pingSent: number;
  lastHeard: number;
  since: number;
  wrongCodes: number;
  texts: Allowance;
  inputs: Allowance;
}

/** Accepts players, checks everything they send, and keeps the rooms running. */
export class GameServer {
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE, perMessageDeflate: false });
  private readonly clients = new Set<Client>();
  private readonly perAddress = new Map<string, number>();
  private readonly rooms = new Map<string, GameRoom>();
  private readonly idleSince = new Map<GameRoom, number>();
  private readonly housekeeping: NodeJS.Timeout;
  private nextId = 1;
  private closing = false;

  private timer: NodeJS.Timeout | null = null;
  private last = 0;
  private owed = 0;

  // For /healthz: how hard the server is working
  private cpu = process.cpuUsage();

  private slowest = 0;
  private lateBy = 0;
  private bytesOut = 0;
  private measuredFrom = performance.now();
  private load = { cpuPercent: 0, slowestTickMs: 0, latestByMs: 0, kbPerSecond: 0 };

  constructor(
    private readonly http: Server,
    private readonly options: ServerOptions,
  ) {
    http.on('upgrade', this.onUpgrade);
    this.housekeeping = setInterval(() => this.tidy(), PING_EVERY);
    this.housekeeping.unref();
  }

  health(): object {
    let playing = 0;
    for (const room of this.rooms.values()) if (room.playing) playing++;
    return {
      ok: !this.closing,
      players: this.clients.size,
      rooms: this.rooms.size,
      playing,
      maxRooms: this.options.maxRooms,
      memoryMb: Math.round(process.memoryUsage.rss() / 1e6),
      lastTenSeconds: this.load,
    };
  }

  /** Tells players, stops new rooms, and waits for running rounds up to `patience` milliseconds. */
  async shutDown(patience: number): Promise<void> {
    this.closing = true;
    for (const c of this.clients) this.tell(c, { t: 'closing' });
    const until = performance.now() + patience;
    while (performance.now() < until && [...this.rooms.values()].some((r) => r.playing)) {
      await new Promise((done) => setTimeout(done, 200));
    }
    this.stop();
  }

  stop(): void {
    clearInterval(this.housekeeping);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.http.off('upgrade', this.onUpgrade);
    for (const c of this.clients) c.socket.close(RESTARTING);
    this.sockets.close();
  }

  // Connections

  private readonly onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    // Other paths belong to someone else, such as the development page
    if ((req.url ?? '').split('?')[0] !== SOCKET_PATH) return;
    const refuse = (status: string): void => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    };
    socket.on('error', () => socket.destroy());
    if (!originAllowed(req, this.options.origins)) return refuse('403 Forbidden');
    const address = addressOf(req, this.options.behindProxy);
    const here = this.perAddress.get(address) ?? 0;
    if (this.closing || this.clients.size >= MAX_CONNECTIONS) return refuse('503 Service Unavailable');
    if (here >= MAX_PER_ADDRESS) return refuse('429 Too Many Requests');
    this.sockets.handleUpgrade(req, socket, head, (ws) => this.welcome(ws, address));
  };

  private welcome(socket: WebSocket, address: string): void {
    const now = performance.now();
    const c: Client = {
      socket,
      member: null,
      room: null,
      rtt: 0,
      pingSent: 0,
      lastHeard: now,
      since: now,
      wrongCodes: 0,
      texts: new Allowance(5, 30, now),
      inputs: new Allowance(45, 300, now),
    };
    this.clients.add(c);
    this.perAddress.set(address, (this.perAddress.get(address) ?? 0) + 1);
    this.ping(c);

    socket.on('message', (data, isBinary) => this.onMessage(c, data, isBinary));
    socket.on('pong', () => {
      const heard = performance.now();
      c.lastHeard = heard;
      const trip = heard - c.pingSent;
      c.rtt = c.rtt ? c.rtt * 0.7 + trip * 0.3 : trip;
    });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      this.leave(c);
      this.clients.delete(c);
      const left = this.perAddress.get(address)! - 1;
      if (left) this.perAddress.set(address, left);
      else this.perAddress.delete(address);
    });
  }

  private ping(c: Client): void {
    c.pingSent = performance.now();
    c.socket.ping();
  }

  private send(c: Client, message: string | Uint8Array): void {
    if (c.socket.readyState !== c.socket.OPEN) return;
    if (c.socket.bufferedAmount > MAX_BACKLOG) {
      c.socket.terminate();
      return;
    }
    this.bytesOut += message.length;
    c.socket.send(message);
  }

  private tell(c: Client, message: ServerMessage): void {
    this.send(c, JSON.stringify(message));
  }

  private onMessage(c: Client, data: RawData, isBinary: boolean): void {
    if (c.socket.readyState !== c.socket.OPEN) return;
    const now = performance.now();
    c.lastHeard = now;
    if (!(isBinary ? c.inputs : c.texts).take(now)) return c.socket.close(BAD_MESSAGE, 'too fast');
    if (isBinary) {
      const packet = readInputs(data as Buffer);
      if (!packet) return c.socket.close(BAD_MESSAGE, 'bad input');
      if (c.member) c.room?.input(c.member.id, packet);
      return;
    }
    const message = readClientMessage((data as Buffer).toString('utf8'));
    if (!message) return c.socket.close(BAD_MESSAGE, 'bad message');
    this.obey(c, message);
  }

  private obey(c: Client, message: ClientMessage): void {
    if (message.t === 'hello') {
      if (c.member) return;
      if (message.v !== PROTOCOL) {
        this.tell(c, { t: 'reload' });
        c.socket.close(1000);
        return;
      }
      c.member = {
        id: this.nextId++,
        name: cleanName(message.name),
        send: (m) => this.send(c, m),
        rtt: () => c.rtt,
      };
      this.tell(c, { t: 'welcome' });
      return;
    }
    const { member, room } = c;
    if (!member) return c.socket.close(BAD_MESSAGE, 'hello first');
    switch (message.t) {
      case 'create': {
        if (room) return;
        if (this.closing) return this.refuse(c, 'closing');
        if (this.rooms.size >= this.options.maxRooms) return this.refuse(c, 'busy');
        const made = new GameRoom(this.newCode(), message.settings, () => randomInt(2 ** 32));
        this.rooms.set(made.code, made);
        this.enter(c, made);
        return;
      }
      case 'join': {
        if (room) return;
        const wanted = this.rooms.get(message.code);
        if (!wanted) {
          // Slows down anyone trying every code
          if (++c.wrongCodes >= MAX_WRONG_CODES) return c.socket.close(BAD_MESSAGE, 'too many codes');
          return this.refuse(c, 'no-room');
        }
        if (wanted.full) return this.refuse(c, 'full');
        this.enter(c, wanted);
        return;
      }
      case 'leave':
        this.leave(c);
        return;
      default:
        if (!room?.isHost(member)) return;
        if (message.t === 'set') room.change(message.settings);
        else if (message.t === 'lobby') room.toLobby();
        else if (!this.closing) {
          room.start();
          this.keepTime();
        }
    }
  }

  private refuse(c: Client, why: Refusal): void {
    this.tell(c, { t: 'refused', why });
  }

  private enter(c: Client, room: GameRoom): void {
    c.room = room;
    room.add(c.member!);
  }

  private leave(c: Client): void {
    const { room, member } = c;
    if (!room || !member) return;
    c.room = null;
    room.remove(member.id);
    if (!room.members.length) this.close(room);
  }

  private close(room: GameRoom): void {
    this.rooms.delete(room.code);
    this.idleSince.delete(room);
  }

  private newCode(): string {
    for (;;) {
      const code = Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
      if (!this.rooms.has(code)) return code;
    }
  }

  // Time

  private keepTime(): void {
    if (this.timer) return;
    this.last = performance.now();
    this.owed = 0;
    this.timer = setTimeout(this.loop, 0);
  }

  /** Every room moves on by whole ticks. Stops when no room is playing, so an idle server does nothing. */
  private readonly loop = (): void => {
    const now = performance.now();
    const passed = (now - this.last) / 1000;
    this.last = now;
    this.lateBy = Math.max(this.lateBy, passed * 1000);
    this.owed = Math.min(this.owed + passed, MOST_OWED);
    while (this.owed >= DT) {
      this.owed -= DT;
      const started = performance.now();
      for (const room of this.rooms.values()) room.step();
      this.slowest = Math.max(this.slowest, performance.now() - started);
    }
    const playing = [...this.rooms.values()].some((r) => r.playing);
    this.timer = playing ? setTimeout(this.loop, Math.max(1, (DT - this.owed) * 1000)) : null;
  };

  private tidy(): void {
    const now = performance.now();
    for (const c of this.clients) {
      const silent = now - c.lastHeard > GONE_AFTER;
      const shy = !c.member && now - c.since > HELLO_WITHIN;
      if (silent || shy) c.socket.terminate();
      else this.ping(c);
    }
    for (const room of [...this.rooms.values()]) {
      if (room.playing) {
        this.idleSince.delete(room);
        continue;
      }
      const since = this.idleSince.get(room) ?? now;
      this.idleSince.set(room, since);
      if (now - since > IDLE_ROOM) {
        for (const c of this.clients) if (c.room === room) c.socket.close(1000, 'idle');
      }
    }
    this.measure(now);
  }

  private measure(now: number): void {
    const span = now - this.measuredFrom;
    if (span < 10_000) return;
    const { user, system } = process.cpuUsage(this.cpu);
    this.load = {
      // Of one whole processor. Render's free tier allows 10.
      cpuPercent: Number(((user + system) / 10 / span).toFixed(1)),
      slowestTickMs: Number(this.slowest.toFixed(1)),
      latestByMs: Math.round(this.lateBy),
      kbPerSecond: Number((this.bytesOut / span).toFixed(1)),
    };
    this.measuredFrom = now;
    this.cpu = process.cpuUsage();
    this.slowest = this.lateBy = this.bytesOut = 0;
  }
}
