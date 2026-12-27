import { BOT_NAMES } from '../shared/app';
import {
  SEATS,
  SNAPSHOT_TICKS,
  type InputPacket,
  type RoomSettings,
  type SentInput,
  type ServerMessage,
} from '../shared/protocol';
import { createBrain } from '../sim/bots';
import { DT, LAG } from '../sim/const';
import { coralIslands } from '../sim/maps/coral-islands';
import type { MapData } from '../sim/maps/types';
import { createRoom, fastForward, startNextRound, stepRoom, type Room } from '../sim/room';
import { addOwn, writeShared, type TimedEvent } from '../sim/snapshot';
import type { Fighter } from '../sim/state';
import type { Entrant } from '../sim/world';
import { InputQueue } from './input-queue';

const MAPS: Record<RoomSettings['map'], MapData> = { 'coral-islands': coralIslands };

/** Ticks to let players see the last human fall before the rest is played quickly. */
const SKIP_AFTER = 180;
/** Ticks of the round played per tick of time while skipping. Kept low so other rooms stay smooth. */
const SKIP_SPEED = 10;
/** Drawing delay plus unevenness, in ticks: the most a player's view can trail beyond their round trip. */
const VIEW_ALLOWANCE = 9;
/** Ticks a connected player may leave their flying plane to a bot before losing the seat. */
const IDLE_TICKS = 120 / DT;

export interface Member {
  id: number;
  name: string;
  send(message: string | Uint8Array): void;
  /** Round trip in milliseconds, measured by the server. */
  rtt(): number;
}

interface Seated extends Member {
  /** This round's plane, or null while waiting for the next round. */
  seat: number | null;
  queue: InputQueue;
  /** Not connected right now. The seat is kept for a while. */
  away: boolean;
  /** Has seen nothing of this round yet, so the next snapshot must tell everything. */
  fresh: boolean;
  /** Ticks since this player last flew their own plane. */
  idle: number;
}

type Stats = Pick<Fighter, 'score' | 'eliminations' | 'assists'>;

/** A room: its players, its settings, and the round they are in. */
export class GameRoom {
  readonly members: Seated[] = [];
  private sim: Room | null = null;
  private net = 0;
  private events: TimedEvent[] = [];
  private stats = '';
  private emptyFor = 0;
  private skipping = false;
  private cut = false;
  private readonly inputs: (SentInput | undefined)[] = [];
  /** Scores of planes flown by a stand-in bot, which earns nothing for the player. */
  private readonly frozen = new Map<number, Stats>();

  constructor(
    readonly code: string,
    private settings: RoomSettings,
    private readonly randomSeed: () => number,
    /** Made by Find match: strangers may join, and nobody is in charge. */
    readonly open = false,
  ) {}

  get playing(): boolean {
    return this.sim !== null;
  }

  get map(): RoomSettings['map'] {
    return this.settings.map;
  }

  get round(): number {
    return this.sim?.round ?? 0;
  }

  get full(): boolean {
    return this.members.length >= SEATS;
  }

  /** The longest-present player who is connected. */
  private get host(): Seated | undefined {
    return this.members.find((m) => !m.away) ?? this.members[0];
  }

  isHost(member: Member): boolean {
    return !this.open && this.host?.id === member.id;
  }

  add(member: Member): void {
    const m: Seated = { ...member, seat: null, queue: new InputQueue(0), away: false, fresh: false, idle: 0 };
    this.members.push(m);
    this.announce();
    this.showRound(m);
  }

  /** Keeps the seat of someone whose connection dropped. A bot flies until they are back. */
  away(id: number): void {
    const m = this.members.find((o) => o.id === id);
    if (!m || m.away) return;
    m.away = true;
    this.announce();
  }

  back(id: number): void {
    const m = this.members.find((o) => o.id === id);
    if (!m) return;
    m.away = false;
    m.idle = 0;
    m.queue = new InputQueue(this.round, true);
    this.announce();
    this.showRound(m);
  }

  /** Players who are connected but have not flown for a long time. */
  idlers(): number[] {
    return this.members.filter((m) => !m.away && m.idle > IDLE_TICKS).map((m) => m.id);
  }

  /** A bot takes over the plane of someone who leaves. */
  remove(id: number): void {
    const i = this.members.findIndex((m) => m.id === id);
    if (i < 0) return;
    const [gone] = this.members.splice(i, 1);
    const f = this.fighterOf(gone!);
    if (f?.alive) this.standIn(f);
    if (!this.members.length) this.sim = null;
    this.announce();
  }

  change(settings: RoomSettings): void {
    if (this.playing) return;
    this.settings = settings;
    this.announce();
  }

  start(): void {
    if (this.playing) return;
    const { map, pace } = this.settings;
    this.sim = createRoom(MAPS[map], this.randomSeed(), this.seatEveryone(), pace);
    this.net = 0;
    this.beginRound();
  }

  /** Ends play and returns everyone to the room screen. Only between rounds. */
  toLobby(): void {
    if (this.sim?.phase !== 'results') return;
    this.sim = null;
    this.announce();
  }

  input(id: number, packet: InputPacket): void {
    this.members.find((m) => m.id === id)?.queue.add(packet);
  }

  private standIn(f: Fighter): void {
    if (f.bot) return;
    f.bot = createBrain(this.settings.skill, this.sim!.world);
    f.lag = 0;
    const { score, eliminations, assists } = f;
    this.frozen.set(f.id, { score, eliminations, assists });
  }

  private handBack(f: Fighter): void {
    if (!f.bot) return;
    f.bot = null;
    this.frozen.delete(f.id);
  }

  private keepFrozen(sim: Room): void {
    for (const [seat, stats] of this.frozen) Object.assign(sim.world.fighters[seat]!, stats);
  }

  private fighterOf(m: Seated): Fighter | null {
    return m.seat === null ? null : (this.sim?.world.fighters[m.seat] ?? null);
  }

  /** Humans first, then bots up to a full sky. */
  private seatEveryone(): Entrant[] {
    this.members.forEach((m, i) => (m.seat = i));
    const bots = BOT_NAMES.slice(0, SEATS - this.members.length);
    return [...this.members.map(({ name }) => ({ name })), ...bots.map((name) => ({ name, bot: this.settings.skill }))];
  }

  private beginRound(): void {
    const { round } = this.sim!;
    this.events = [];
    this.stats = '';
    this.emptyFor = 0;
    this.skipping = this.cut = false;
    this.frozen.clear();
    this.announce();
    for (const m of this.members) {
      m.queue = new InputQueue(round);
      m.fresh = false;
      this.tellRound(m);
    }
  }

  private tellRound(m: Seated): void {
    const { round, shift, entrants, phase } = this.sim!;
    this.tell(m, {
      t: 'round',
      seat: m.seat ?? -1,
      phase,
      round,
      map: this.settings.map,
      pace: this.settings.pace,
      shift,
      planes: entrants.map(({ name, bot }) => ({ name, bot: !!bot })),
    });
  }

  /** Brings someone who arrives late, or comes back, into the round that is on. */
  private showRound(m: Seated): void {
    if (!this.sim) return;
    m.fresh = true;
    this.tellRound(m);
    if (this.skipping) this.tell(m, { t: 'skipping' });
  }

  private tell(m: Member, message: ServerMessage): void {
    m.send(JSON.stringify(message));
  }

  private announce(): void {
    const { code, settings, playing, open } = this;
    // An open room is only ever seen in play
    if (open && !playing) return;
    const members = this.members.map(({ id, name, away }) => ({ id, name, away }));
    for (const m of this.members) {
      this.tell(m, { t: 'room', open, code, you: m.id, host: this.host!.id, members, settings, playing });
    }
  }

  /** Advances the room by one tick of real time. */
  step(): void {
    const { sim } = this;
    if (!sim) return;
    this.net++;

    if (this.skipping) {
      if (!fastForward(sim, SKIP_SPEED)) return;
      this.keepFrozen(sim);
      this.skipping = false;
      this.cut = true;
      this.events = [];
      this.sendSnapshots(sim);
      return;
    }
    if (sim.phase === 'results' && sim.clock <= DT) {
      sim.entrants = this.seatEveryone();
      startNextRound(sim);
      this.beginRound();
      return;
    }

    for (const m of this.members) {
      const f = this.fighterOf(m);
      if (!f?.alive) continue;
      const { input, view } = m.queue.next();
      if (m.away || m.queue.silent) {
        if (!m.away) m.idle++;
        this.standIn(f);
        continue;
      }
      m.idle = 0;
      this.handBack(f);
      this.inputs[f.id] = input;
      f.touch = input.touch;
      f.lag = this.lagOf(m, view);
    }
    const counting = sim.phase === 'countdown';
    stepRoom(sim, this.inputs);
    this.keepFrozen(sim);
    if (!counting) {
      for (const event of sim.world.events) if (event.type !== 'splash') this.events.push({ net: this.net, event });
    }
    if (this.net % SNAPSHOT_TICKS === 0) this.sendSnapshots(sim);
    this.watchForSkip(sim);
  }

  /** The player says what they were looking at, but never gets more than their measured connection explains. */
  private lagOf(m: Seated, view: number): number {
    const possible = Math.ceil(m.rtt() / (DT * 1000)) + VIEW_ALLOWANCE + m.queue.length;
    return Math.max(0, Math.min(this.net - view, possible, LAG.maxTicks));
  }

  private watchForSkip(sim: Room): void {
    const flying = this.members.some((m) => this.fighterOf(m)?.alive);
    this.emptyFor = sim.phase === 'round' && !flying ? this.emptyFor + 1 : 0;
    if (this.emptyFor < SKIP_AFTER) return;
    this.skipping = true;
    for (const m of this.members) this.tell(m, { t: 'skipping' });
  }

  private sendSnapshots(sim: Room): void {
    const stats = sim.world.fighters.map((f) => [f.score, f.eliminations, f.assists, f.place]).join();
    const shared = writeShared(sim, this.net, this.events, { stats: stats !== this.stats, cut: this.cut });
    const whole = this.members.some((m) => m.fresh) ? writeShared(sim, this.net, [], { stats: true, cut: true }) : shared;
    this.stats = stats;
    this.cut = false;
    this.events = [];
    for (const m of this.members) {
      if (m.away) continue;
      const f = this.fighterOf(m);
      m.send(addOwn(m.fresh ? whole : shared, f?.alive ? f : null, m.queue.ack));
      m.fresh = false;
    }
  }
}
