import { randomBytes, randomInt } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import {
  cleanName,
  CODE_LENGTH,
  CODE_LETTERS,
  DEFAULT_SETTINGS,
  MAX_MESSAGE,
  MOVED,
  PROTOCOL,
  readClientMessage,
  readInputs,
  RESTARTING,
  SEATS,
  SOCKET_PATH,
  type ClientMessage,
  type MapName,
  type ModeName,
  type Refusal,
  type ServerMessage,
} from '../shared/protocol';
import { DT } from '../sim/const';
import { GameRoom, type Member } from './game-room';
import type { RoundScores } from './leaderboard';
import { addressOf, Allowance, originAllowed } from './limits';
import { Matchmaker, type Group } from './matchmaker';
import { politeName } from './polite';

export interface ServerOptions {
  /** Page addresses that may connect. Empty means only pages from this same host. */
  origins: string[];
  maxRooms: number;
  behindProxy: boolean;
  /** Milliseconds to look for players before bots fill the rest. */
  matchWait?: number;
  /** Milliseconds a seat is kept during play after the connection drops. */
  holdSeat?: number;
  /** Gets the scores of every round that counts. */
  onScores?: (scores: RoundScores) => void;
}

const MAX_CONNECTIONS = 80;
const MAX_PER_ADDRESS = 12;
const PING_EVERY = 2000;
const GONE_AFTER = 15_000;
const HELLO_WITHIN = 10_000;
/** A room nobody has started for this long is closed, so forgotten tabs do not hold a place. */
const IDLE_ROOM = 15 * 60_000;
/** Seats are kept longer in the room screen, where people switch apps to invite friends. */
const HOLD_IN_LOBBY = 5 * 60_000;
const MAX_WRONG_CODES = 10;
/** Stop sending to a connection this far behind, in bytes. */
const MAX_BACKLOG = 256 * 1024;
/** After a stall, catch up by at most this much. */
const MOST_OWED = 0.15;

const BAD_MESSAGE = 1008;

/** A player, who may be between connections. */
interface Session {
  /** Known only to this player. Whoever has it gets the seat. */
  key: string;
  member: Member;
  client: Client | null;
  room: GameRoom | null;
  awaySince: number;
  /** The match just left, so Find match does not lead straight back to the same round. */
  avoid: { room: GameRoom; round: number } | null;
}

interface Client {
  socket: WebSocket;
  session: Session | null;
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
  private readonly sessions = new Map<string, Session>();
  private readonly matchmaker: Matchmaker;
  private matchTimer: NodeJS.Timeout | null = null;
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
  private bytesBefore = 0;
  private measuredFrom = performance.now();
  private load = { cpuPercent: 0, slowestTickMs: 0, latestByMs: 0, kbPerSecond: 0 };

  constructor(
    private readonly http: Server,
    private readonly options: ServerOptions,
  ) {
    this.matchmaker = new Matchmaker(SEATS, options.matchWait ?? 15_000);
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
      lookingForMatch: this.matchmaker.size,
      maxRooms: this.options.maxRooms,
      memoryMb: Math.round(process.memoryUsage.rss() / 1e6),
      hoursUp: Number((process.uptime() / 3600).toFixed(1)),
      // Game messages only. Render counts a little more
      sentMb: Number(((this.bytesBefore + this.bytesOut) / 1e6).toFixed(1)),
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
    if (this.matchTimer) clearTimeout(this.matchTimer);
    this.timer = this.matchTimer = null;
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
      session: null,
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
      this.lose(c);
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
    if (!(isBinary ? c.inputs : c.texts).take(now)) return this.kick(c, 'too fast');
    if (isBinary) {
      const packet = readInputs(data as Buffer);
      if (!packet) return this.kick(c, 'bad input');
      c.session?.room?.input(c.session.member.id, packet);
      return;
    }
    const message = readClientMessage((data as Buffer).toString('utf8'));
    if (!message) return this.kick(c, 'bad message');
    this.obey(c, message);
  }

  private obey(c: Client, message: ClientMessage): void {
    if (message.t === 'hello') {
      if (c.session) return;
      if (message.v !== PROTOCOL) {
        this.tell(c, { t: 'reload' });
        c.socket.close(1000);
        return;
      }
      this.greet(c, message.name, message.key);
      return;
    }
    const { session } = c;
    if (!session) return this.kick(c, 'hello first');
    const { member, room } = session;
    switch (message.t) {
      case 'create': {
        if (room) return;
        if (this.closing) return this.refuse(c, 'closing');
        if (this.rooms.size >= this.options.maxRooms) return this.refuse(c, 'busy');
        const made = new GameRoom(this.newCode(), message.settings, () => randomInt(2 ** 32));
        this.rooms.set(made.code, made);
        this.enter(session, made);
        return;
      }
      case 'find': {
        if (room) return;
        if (this.closing) return this.refuse(c, 'closing');
        this.find(session, message);
        return;
      }
      case 'join': {
        if (room) return;
        const wanted = this.rooms.get(message.code);
        if (!wanted || wanted.open) {
          // Slows down anyone trying every code
          if (++c.wrongCodes >= MAX_WRONG_CODES) return this.kick(c, 'too many codes');
          return this.refuse(c, 'no-room');
        }
        if (wanted.full) return this.refuse(c, 'full');
        this.enter(session, wanted);
        return;
      }
      case 'team':
        room?.pickTeam(member.id, message.team);
        return;
      case 'leave':
        this.leave(session);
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

  // Players

  /** Gives a returning player their seat back, or makes a new player. */
  private greet(c: Client, name: string, key: string | undefined): void {
    const known = key ? this.sessions.get(key) : undefined;
    if (known?.room) {
      const old = known.client;
      if (old) {
        old.session = null;
        old.socket.close(MOVED);
      }
      known.client = c;
      c.session = known;
      this.tell(c, { t: 'welcome', key: known.key, back: true });
      known.room.back(known.member.id);
      return;
    }
    const session: Session = {
      key: randomBytes(16).toString('base64url'),
      member: {
        id: this.nextId++,
        name: politeName(cleanName(name)),
        send: (m) => session.client && this.send(session.client, m),
        rtt: () => session.client?.rtt ?? 0,
      },
      client: c,
      room: null,
      awaySince: 0,
      avoid: null,
    };
    this.sessions.set(session.key, session);
    c.session = session;
    this.tell(c, { t: 'welcome', key: session.key, back: false });
  }

  /** The connection is gone. In a room, the seat is kept for a while. */
  private lose(c: Client): void {
    const { session } = c;
    if (!session) return;
    c.session = null;
    session.client = null;
    if (!session.room) return this.forget(session);
    session.awaySince = performance.now();
    session.room.away(session.member.id);
  }

  private forget(session: Session): void {
    this.leave(session);
    this.sessions.delete(session.key);
  }

  /** For anyone breaking the rules. Their seat is not kept. */
  private kick(c: Client, why: string): void {
    if (c.session) this.forget(c.session);
    c.session = null;
    c.socket.close(BAD_MESSAGE, why);
  }

  private enter(session: Session, room: GameRoom): void {
    session.room = room;
    session.avoid = null;
    room.add(session.member);
  }

  private leave(session: Session): void {
    const { room, member } = session;
    if (this.matchmaker.has(member.id)) {
      this.matchmaker.remove(member.id);
      this.arrange();
    }
    if (!room) return;
    session.room = null;
    if (room.open) session.avoid = { room, round: room.round };
    room.remove(member.id);
    if (!room.members.length && !room.playing) this.close(room);
  }

  // Finding a match

  /** A match that is on has free seats and real players, so it comes before waiting for a new one. */
  private find(session: Session, wish: { modes: ModeName[]; maps: MapName[] }): void {
    const { avoid } = session;
    const possible = [...this.rooms.values()]
      .filter((r) => r.open && !r.full && wish.maps.includes(r.map) && wish.modes.includes(r.mode))
      .sort((a, b) => b.members.length - a.members.length);
    const wanted = possible.find((r) => r !== avoid?.room || r.round !== avoid.round);
    const noSpace = this.rooms.size >= this.options.maxRooms;
    const room = wanted ?? (noSpace ? possible[0] : undefined);
    if (room) return this.enter(session, room);
    if (noSpace) return this.refuse(session.client!, 'busy');
    this.matchmaker.add(session.member.id, wish, performance.now());
    this.arrange();
  }

  /** Starts every group that is ready, tells the others how it is going, and looks again when needed. */
  private arrange(): void {
    if (this.matchTimer) clearTimeout(this.matchTimer);
    this.matchTimer = null;
    const now = performance.now();
    for (let group = this.matchmaker.next(now); group; group = this.matchmaker.next(now)) this.startMatch(group);
    for (const s of this.sessions.values()) {
      const status = s.client && this.matchmaker.statusOf(s.member.id, now);
      if (status) this.tell(s.client!, { t: 'waiting', players: status.players, seconds: Math.ceil(status.wait / 1000) });
    }
    const wait = this.matchmaker.untilNext(now);
    if (wait !== null) this.matchTimer = setTimeout(() => this.arrange(), wait + 5);
  }

  private startMatch({ ids, map, mode }: Group): void {
    const players = [...this.sessions.values()].filter((s) => ids.includes(s.member.id));
    if (this.closing || this.rooms.size >= this.options.maxRooms) {
      for (const s of players) if (s.client) this.refuse(s.client, this.closing ? 'closing' : 'busy');
      return;
    }
    const settings = { ...DEFAULT_SETTINGS, map: map as MapName, mode: mode as ModeName };
    const room = new GameRoom(this.newCode(), settings, () => randomInt(2 ** 32), true, this.options.onScores);
    this.rooms.set(room.code, room);
    for (const s of players) this.enter(s, room);
    room.start();
    this.keepTime();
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
      for (const room of this.rooms.values()) {
        room.step();
        if (!room.members.length && !room.playing) this.close(room);
      }
      this.slowest = Math.max(this.slowest, performance.now() - started);
    }
    const playing = [...this.rooms.values()].some((r) => r.playing);
    this.timer = playing ? setTimeout(this.loop, Math.max(1, (DT - this.owed) * 1000)) : null;
  };

  private tidy(): void {
    const now = performance.now();
    for (const c of this.clients) {
      const silent = now - c.lastHeard > GONE_AFTER;
      const shy = !c.session && now - c.since > HELLO_WITHIN;
      if (silent || shy) c.socket.terminate();
      else this.ping(c);
    }
    for (const s of [...this.sessions.values()]) {
      if (s.client || !s.room) continue;
      const hold = s.room.playing ? (this.options.holdSeat ?? 30_000) : HOLD_IN_LOBBY;
      if (now - s.awaySince > hold) this.forget(s);
    }
    for (const room of [...this.rooms.values()]) {
      if (room.playing) {
        for (const id of room.idlers()) this.dismiss((s) => s.member.id === id);
        this.idleSince.delete(room);
        continue;
      }
      const since = this.idleSince.get(room) ?? now;
      this.idleSince.set(room, since);
      if (now - since > IDLE_ROOM) {
        this.dismiss((s) => s.room === room);
      }
    }
    this.measure(now);
  }

  /** Lets go of players who stopped playing. */
  private dismiss(who: (s: Session) => boolean): void {
    for (const s of [...this.sessions.values()].filter(who)) {
      const { client } = s;
      this.forget(s);
      if (client) {
        client.session = null;
        client.socket.close(1000, 'idle');
      }
    }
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
    this.bytesBefore += this.bytesOut;
    this.cpu = process.cpuUsage();
    this.slowest = this.lateBy = this.bytesOut = 0;
  }
}
