import { BOT_NAMES } from '../shared/app';
import {
  RANKED_PLAYERS,
  SEATS,
  SNAPSHOT_TICKS,
  type InputPacket,
  type RoomSettings,
  type SentInput,
  type ServerMessage,
} from '../shared/protocol';
import { createBrain } from '../sim/bots';
import { DT, LAG, TEAM_SIZE } from '../sim/const';
import { PLACES } from '../sim/maps';
import { createRoom, fastForward, startNextRound, stepRoom, type Room } from '../sim/room';
import { addOwn, writeShared, type TimedEvent } from '../sim/snapshot';
import type { Fighter } from '../sim/state';
import type { Entrant } from '../sim/world';
import { InputQueue } from './input-queue';
import type { RoundScores } from './leaderboard';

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
  /** Which side this player is on whenever the room plays in teams. */
  team: number;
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
  /** Who gets a high score from this round. Kept apart from the members, because leaving does not cancel a score. */
  private ranked: { seat: number; name: string }[] = [];

  constructor(
    readonly code: string,
    private settings: RoomSettings,
    private readonly randomSeed: () => number,
    /** Made by Find match: strangers may join, and nobody is in charge. */
    readonly open = false,
    private readonly onScores: (scores: RoundScores) => void = () => {},
  ) {}

  get playing(): boolean {
    return this.sim !== null;
  }

  get map(): RoomSettings['map'] {
    return this.settings.map;
  }

  get mode(): RoomSettings['mode'] {
    return this.settings.mode;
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
    const m: Seated = { ...member, seat: null, team: this.smallerTeam(), queue: new InputQueue(0), away: false, fresh: false, idle: 0 };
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
    if (!this.members.length) {
      // The last to leave still gets their score, so the round is played out first
      if (this.ranked.length && this.sim?.phase === 'round') this.skipping = true;
      else this.sim = null;
    }
    this.announce();
  }

  change(settings: RoomSettings): void {
    if (this.playing) return;
    this.settings = settings;
    this.announce();
  }

  /** Friends pick their own sides, as long as there is room. */
  pickTeam(id: number, team: number): void {
    const m = this.members.find((o) => o.id === id);
    if (!m || this.open || this.playing || m.team === team || this.sizeOf(team) >= TEAM_SIZE) return;
    m.team = team;
    this.announce();
  }

  private sizeOf(team: number): number {
    return this.members.filter((m) => m.team === team).length;
  }

  private smallerTeam(): number {
    return this.sizeOf(1) < this.sizeOf(0) ? 1 : 0;
  }

  /** In matches between strangers, both sides get the same number of real players, give or take one. */
  private balance(): void {
    for (;;) {
      const [red, blue] = [this.sizeOf(0), this.sizeOf(1)];
      if (Math.abs(red - blue) < 2) return;
      // The latest to arrive moves
      const crowded = red > blue ? 0 : 1;
      this.members.filter((m) => m.team === crowded).at(-1)!.team = 1 - crowded;
    }
  }

  start(): void {
    if (this.playing) return;
    const { map, pace } = this.settings;
    this.sim = createRoom(PLACES[map], this.randomSeed(), this.seatEveryone(), pace);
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
    if (this.open) this.balance();
    const { mode, skill } = this.settings;
    const bots = BOT_NAMES.slice(0, SEATS - this.members.length).map((name) => ({ name, bot: skill }));
    if (mode === 'solo') return [...this.members.map(({ name }) => ({ name })), ...bots];
    let red = TEAM_SIZE - this.sizeOf(0);
    return [
      ...this.members.map(({ name, team }) => ({ name, team })),
      ...bots.map((bot) => ({ ...bot, team: red-- > 0 ? 0 : 1 })),
    ];
  }

  private beginRound(): void {
    const { round } = this.sim!;
    this.events = [];
    this.stats = '';
    this.emptyFor = 0;
    this.skipping = this.cut = false;
    this.frozen.clear();
    const seated = this.members.filter((m) => m.seat !== null);
    const counts = this.open && seated.filter((m) => !m.away).length >= RANKED_PLAYERS;
    this.ranked = counts ? seated.map(({ seat, name }) => ({ seat: seat!, name })) : [];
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
      ranked: this.ranked.some((r) => r.seat === m.seat),
      planes: entrants.map(({ name, bot, team }) => ({ name, bot: !!bot, team })),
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
    const members = this.members.map(({ id, name, away, team }) => ({ id, name, away, team }));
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
      this.record(sim);
      if (!this.members.length) {
        this.sim = null;
        return;
      }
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
    const { phase } = sim;
    const counting = phase === 'countdown';
    stepRoom(sim, this.inputs);
    this.keepFrozen(sim);
    if (phase === 'round' && sim.phase !== 'round') this.record(sim);
    if (!counting) {
      for (const event of sim.world.events) if (event.type !== 'splash') this.events.push({ net: this.net, event });
    }
    if (this.net % SNAPSHOT_TICKS === 0) this.sendSnapshots(sim);
    this.watchForSkip(sim);
  }

  /** Hands over the final scores, once per round. */
  private record({ world }: Room): void {
    const players = this.ranked
      .map(({ seat, name }) => ({ name, score: world.fighters[seat]!.score, eliminations: world.fighters[seat]!.eliminations }))
      .filter((p) => p.score > 0);
    this.ranked = [];
    if (players.length) this.onScores({ map: this.settings.map, mode: this.settings.mode, players });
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
