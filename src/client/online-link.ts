import { asSent, INPUT_TICKS, writeInputs, type RoundInfo, type SentInput } from '../shared/protocol';
import { COMBAT, DT, LAG, ROUND } from '../sim/const';
import { stepPlane, type PlaneInput } from '../sim/flight';
import type { MapData } from '../sim/maps/types';
import { clamp, lerp, wrapAngle } from '../sim/math';
import { createRng } from '../sim/rng';
import type { Room } from '../sim/room';
import { copyOwn, pickupsOf, readSnapshot, type OwnState, type Snapshot, type TimedEvent } from '../sim/snapshot';
import type { Fighter, World } from '../sim/state';
import { placeStorm } from '../sim/storm';
import { fire, moveBullets, stepGun } from '../sim/weapons';
import { createWorld } from '../sim/world';
import type { RoomLink } from './room-link';

/** Other planes are drawn at least this many ticks in the past, so there are two snapshots to blend. */
const VIEW_DELAY = 6;
const MOST_VIEW_DELAY = 18;
/** Beyond this many ticks out of step, the view jumps instead of catching up. */
const JUMP = 30;
/** Other planes keep their course this long when snapshots stop. */
const COAST = 9;
/** Corrections fade away at this rate per second. */
const HEAL = 7;
/** A bigger mistake than this, in metres, is not worth hiding. */
const SNAP = 40;
const MOST_PENDING = 150;

interface Pending {
  id: number;
  input: SentInput;
}

/**
 * A round that runs on the server. This player's plane moves at once and is corrected when the
 * server disagrees. Everything else is drawn from snapshots, a little in the past.
 */
export class OnlineLink implements RoomLink {
  readonly online = true;
  readonly room: Room;
  me = 0;
  ahead = 0;
  cut = false;
  skipping = false;
  /** Size of the last correction in metres, and ticks between an input and its confirmation. */
  readonly health = { correction: 0, confirmTicks: 0, viewDelay: 0 };

  /** Ticks played on this device, which is the clock everything else is measured against. */
  private local = 0;
  /** The server tick being drawn. */
  private view = 0;
  /** Average of (server tick - local tick) when snapshots arrive, and how much it varies. */
  private offset: number | null = null;
  private unevenness = 0;
  private snapshots: Snapshot[] = [];
  /** The last snapshot the view has passed. */
  private reached: Snapshot | null = null;
  private events: TimedEvent[] = [];
  private urgent: TimedEvent[] = [];

  /** This player's plane as the server will have it, without the smoothing. Null once it is out. */
  private truth: Fighter | null = null;
  /** Ticks until planes may move, and ticks since they did. */
  private wait = 0;
  private roundTick = 0;
  private lastId = 0;
  private pending: Pending[] = [];
  private outgoing: SentInput[] = [];
  private outgoingFirst = 0;
  private outgoingView = 0;
  /** Drawn position minus true position. Shrinks to nothing after each correction. */
  private readonly slip = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };

  constructor(
    start: RoundInfo,
    private readonly map: MapData,
    private readonly send: (bytes: Uint8Array<ArrayBuffer>) => void,
  ) {
    this.room = {
      map,
      entrants: [],
      rng: createRng(0),
      pace: start.pace,
      shift: 0,
      phase: 'countdown',
      clock: ROUND.countdownSeconds,
      round: 0,
      world: createWorld(map, 0, []),
    };
    this.begin(start);
  }

  /** Called for the first round and each one after it. */
  begin(start: RoundInfo): void {
    const { room } = this;
    room.entrants = start.planes.map(({ name, bot, team }) => ({ name, team, bot: bot ? 'normal' : undefined }));
    room.world = createWorld(this.map, 0, room.entrants, start.shift, start.pace);
    room.pace = start.pace;
    const early = start.phase === 'countdown';
    room.phase = early ? 'countdown' : 'round';
    room.clock = early ? ROUND.countdownSeconds : 0;
    room.round = start.round;
    this.me = start.seat;
    const mine = room.world.fighters[this.me];
    this.truth = mine ? { ...mine } : null;
    this.wait = early ? ROUND.countdownSeconds / DT : 0;
    this.roundTick = 0;
    this.lastId = 0;
    this.pending = [];
    this.outgoing = [];
    this.snapshots = [];
    this.reached = null;
    this.events = [];
    this.urgent = [];
    this.offset = null;
    this.skipping = this.cut = false;
    this.ahead = 0;
    this.clearSlip();
  }

  // What the server says

  receive(bytes: Uint8Array): void {
    const s = readSnapshot(bytes);
    if (!s || s.round !== (this.room.round & 255)) return;
    this.keepClock(s.net);
    this.snapshots.push(s);
    for (const e of s.events) {
      // Being shot down should not wait for the drawing delay
      const mine = e.event.type === 'out' && e.event.victim === this.me;
      (mine ? this.urgent : this.events).push(e);
    }
    if (s.cut) this.skipping = false;
    const me = this.room.world.fighters[this.me];
    const mine = s.planes[this.me];
    if (me && mine) me.health = mine.health;
    if (s.own && this.truth) this.correct(s, s.own);
    else this.truth = null;
  }

  private keepClock(net: number): void {
    const sample = net - this.local;
    if (this.offset === null || Math.abs(sample - this.offset) > JUMP) {
      this.offset = sample;
      this.unevenness = 0;
      return;
    }
    const off = sample - this.offset;
    this.offset += off * 0.1;
    this.unevenness += (Math.abs(off) - this.unevenness) * 0.1;
  }

  /** Starts from the server's version of this plane and replays every input it has not used yet. */
  private correct(s: Snapshot, { ack, plane }: OwnState): void {
    const truth = this.truth!;
    const drawn = { x: truth.x, y: truth.y, z: truth.z, yaw: truth.yaw, pitch: truth.pitch };
    copyOwn(plane, truth);
    this.wait = s.phase === 'countdown' ? s.clock : 0;
    this.roundTick = s.worldTick;
    this.pending = this.pending.filter((p) => p.id > ack);
    for (const p of this.pending) this.predict(p.input);
    if (ack >= this.lastId) {
      // This device fell behind, for example in a hidden tab, so skip to inputs that still count
      this.lastId = ack + VIEW_DELAY;
      this.outgoing = [];
    }
    this.health.confirmTicks = this.lastId - ack;

    const { slip } = this;
    slip.x += drawn.x - truth.x;
    slip.y += drawn.y - truth.y;
    slip.z += drawn.z - truth.z;
    slip.yaw += wrapAngle(drawn.yaw - truth.yaw);
    slip.pitch += drawn.pitch - truth.pitch;
    this.health.correction = Math.hypot(drawn.x - truth.x, drawn.y - truth.y, drawn.z - truth.z);
    if (Math.hypot(slip.x, slip.y, slip.z) > SNAP) this.clearSlip();
  }

  private clearSlip(): void {
    Object.assign(this.slip, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
  }

  /** One tick of this player's plane, exactly as the server will do it. Returns true when a shot is fired. */
  private predict(input: PlaneInput): boolean {
    if (this.wait > 0) {
      this.wait--;
      return false;
    }
    const p = this.truth!;
    const { x, y, z } = p;
    stepPlane(p, input, this.map);
    if (!p.alive) {
      // Only the server decides who crashes. Hold still until it does.
      p.alive = true;
      Object.assign(p, { x, y, z });
    }
    this.roundTick++;
    return stepGun(p, input.fire && this.roundTick * DT >= ROUND.gunLockSeconds);
  }

  // Each tick on this device

  tick(input: PlaneInput): void {
    const { world } = this.room;
    this.local++;
    world.events.length = 0;
    for (const f of world.fighters) {
      f.fromX = f.x;
      f.fromY = f.y;
      f.fromZ = f.z;
    }
    const fired = this.truth ? this.flyOwn(input) : false;
    this.advanceView();
    this.drawOthers(world);
    this.playEvents(world);
    if (this.truth) this.drawOwn(world, this.truth);
    moveBullets(world);
    if (fired && world.fighters[this.me]!.alive) fire(world, world.fighters[this.me]!);
    placeStorm(world);
  }

  private flyOwn(input: PlaneInput): boolean {
    const touch = this.room.world.fighters[this.me]!.touch;
    const sent: SentInput = {
      steerX: asSent(input.steerX),
      steerY: asSent(input.steerY),
      fire: input.fire,
      boost: input.boost,
      touch,
    };
    const id = ++this.lastId;
    this.pending.push({ id, input: sent });
    if (this.pending.length > MOST_PENDING) this.pending.shift();
    if (!this.outgoing.length) {
      this.outgoingFirst = id;
      this.outgoingView = this.view;
    }
    this.outgoing.push(sent);
    if (this.outgoing.length >= INPUT_TICKS) {
      const { outgoingFirst: first, outgoingView: view, outgoing: inputs } = this;
      this.send(writeInputs({ round: this.room.round & 255, first, view, inputs }));
      this.outgoing = [];
    }
    return this.predict(sent);
  }

  private advanceView(): void {
    if (this.offset === null) return;
    const delay = clamp(4 + this.unevenness * 3, VIEW_DELAY, MOST_VIEW_DELAY);
    this.health.viewDelay = delay;
    const goal = this.local + this.offset - delay;
    const behind = goal - this.view;
    if (Math.abs(behind) > JUMP) {
      if (this.view > 0) this.cut = true;
      this.view = goal;
    } else {
      this.view += 1 + clamp(behind * 0.05, -0.15, 0.15);
    }
    const last = this.snapshots.at(-1);
    if (!last || !this.truth) return;
    // Shots are only judged 200 ms back. Beyond that, the aiming mark has to lead by the rest.
    const lag = last.net + this.health.confirmTicks - this.view;
    this.ahead += (Math.max(0, lag - LAG.maxTicks) * DT - this.ahead) * 0.05;
  }

  private drawOthers(world: World): void {
    const list = this.snapshots;
    while (list.length > 1 && list[1]!.net <= this.view) {
      list.shift();
      this.reach(world, list[0]!);
    }
    const a = list[0];
    if (!a) return;
    if (a.net > this.view) return;
    if (this.reached !== a) this.reach(world, a);
    const next = list[1];
    const b = next && !next.cut ? next : null;
    const past = this.view - a.net;
    if (!this.truth && a.phase !== 'results') {
      this.room.phase = a.phase;
      this.room.clock = Math.max(0, a.clock - past) * DT;
    }
    const t = b ? past / (b.net - a.net) : 0;
    world.tick = a.phase === 'countdown' ? 0 : a.worldTick + Math.min(past, b ? past : COAST);
    a.planes.forEach((from, i) => {
      const f = world.fighters[i]!;
      if (!from || !f.alive || (i === this.me && this.truth)) return;
      const to = b?.planes[i];
      if (to) {
        f.x = lerp(from.x, to.x, t);
        f.y = lerp(from.y, to.y, t);
        f.z = lerp(from.z, to.z, t);
        f.yaw = from.yaw + wrapAngle(to.yaw - from.yaw) * t;
        f.pitch = lerp(from.pitch, to.pitch, t);
        f.roll = lerp(from.roll, to.roll, t);
        f.speed = lerp(from.speed, to.speed, t);
      } else {
        const ahead = Math.min(past, COAST) * DT * (a.phase === 'countdown' ? 0 : from.speed);
        const flat = Math.cos(from.pitch) * ahead;
        f.x = from.x + Math.sin(from.yaw) * flat;
        f.y = from.y + Math.sin(from.pitch) * ahead;
        f.z = from.z - Math.cos(from.yaw) * flat;
        f.yaw = from.yaw;
        f.pitch = from.pitch;
        f.roll = from.roll;
        f.speed = from.speed;
      }
      f.health = from.health;
      f.boosting = from.boosting;
      f.doubleDamage = from.doubled ? 1 : 0;
    });
  }

  /** The view has arrived at a snapshot, so its facts become true. */
  private reach(world: World, s: Snapshot): void {
    const { room } = this;
    this.reached = s;
    if (s.cut) this.cut = true;
    s.stats?.forEach((stats, i) => Object.assign(world.fighters[i]!, stats));
    world.leader = s.leader;
    world.pickups = pickupsOf(world, s.pickups);
    const end = this.map.stormEnds[s.stormEnd];
    if (end) {
      world.storm.endX = end.x;
      world.storm.endZ = end.z;
    }
    if (s.phase === 'results') {
      room.phase = 'results';
      room.clock = s.clock * DT;
      world.over = true;
    }
    if (this.cut) {
      // Whatever happened in between was missed, so take the outcome as it is
      this.events = this.events.filter((e) => e.net > s.net);
      s.planes.forEach((plane, i) => {
        const f = world.fighters[i]!;
        if (!plane && f.alive) Object.assign(f, { alive: false, out: true, health: 0 });
      });
      for (const b of world.bullets) b.live = false;
    }
  }

  private playEvents(world: World): void {
    const due = this.urgent.splice(0);
    this.events = this.events.filter((e) => {
      if (e.net > this.view) return true;
      due.push(e);
      return false;
    });
    for (const { event: e } of due) {
      if (e.type === 'shot') {
        // This player's own shots were drawn when the trigger was pulled
        if (e.plane === this.me) continue;
        const b = world.bullets.find((o) => !o.live);
        if (b) {
          const { x, y, z, vx, vy, vz } = e;
          Object.assign(b, { x, y, z, vx, vy, vz, live: true, owner: e.plane, life: COMBAT.bulletLife, damage: 0, lag: 0 });
        }
      }
      if (e.type === 'out') Object.assign(world.fighters[e.victim]!, { alive: false, out: true, health: 0 });
      if (e.type === 'over') world.over = true;
      world.events.push(e);
    }
  }

  private drawOwn(world: World, truth: Fighter): void {
    const f = world.fighters[this.me]!;
    const { slip, room } = this;
    copyOwn(truth, f);
    const keep = Math.exp(-HEAL * DT);
    for (const key of ['x', 'y', 'z', 'yaw', 'pitch'] as const) {
      slip[key] *= keep;
      f[key] += slip[key];
    }
    if (room.phase !== 'countdown') return;
    // The countdown follows this player's plane, which starts a moment before the others are seen to
    room.clock = this.wait * DT;
    if (this.wait === 0) room.phase = 'round';
  }

  /** The server decides when the rest is skipped and when the next round starts. */
  skip(): boolean {
    return false;
  }

  nextRound(): void {}
}

