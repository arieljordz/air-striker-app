import { PICKUP_KINDS, STORM, stormTimes } from './const';
import type { Room } from './room';
import type { Fighter, GameEvent, World } from './state';
import { timeOf } from './storm';

/**
 * The state of a round in as few bytes as is sensible, because Render's free tier allows 5 GB a month.
 * Everyone gets the same first part. Each player's own plane follows in full, for prediction.
 */
export interface Snapshot {
  round: number;
  /** Counts up for as long as the room plays, through countdowns and results too. */
  net: number;
  phase: Room['phase'];
  /** Set when planes have jumped, so nothing should be blended across this snapshot. */
  cut: boolean;
  worldTick: number;
  /** Ticks left in the countdown or the results. */
  clock: number;
  leader: number;
  /** Which storm end point, or -1 until it is announced. */
  stormEnd: number;
  pickups: number;
  planes: (PlaneState | null)[];
  stats: PlaneStats[] | null;
  events: TimedEvent[];
  own: OwnState | null;
}

export interface PlaneState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  health: number;
  boosting: boolean;
  doubled: boolean;
}

export interface PlaneStats {
  score: number;
  eliminations: number;
  assists: number;
  place: number;
}

export type SentEvent = Exclude<GameEvent, { type: 'splash' }>;
export interface TimedEvent {
  net: number;
  event: SentEvent;
}

/** Everything needed to carry on simulating a plane exactly. */
const OWN_NUMBERS = [
  'x', 'y', 'z', 'yaw', 'pitch', 'roll', 'yawRate', 'pitchRate',
  'speed', 'boost', 'heat', 'overheated', 'gunWait', 'doubleDamage',
] as const;
const OWN_SWITCHES = ['boosting', 'boostSpent', 'leftGun', 'outOfBounds'] as const;

export type OwnPlane = Pick<Fighter, (typeof OWN_NUMBERS)[number] | (typeof OWN_SWITCHES)[number]>;
export interface OwnState {
  /** The last input the server has used. */
  ack: number;
  plane: OwnPlane;
}

export const copyOwn = (from: OwnPlane, to: OwnPlane): void => {
  for (const key of OWN_NUMBERS) to[key] = from[key];
  for (const key of OWN_SWITCHES) to[key] = from[key];
};

const KIND = 2;
const PHASES = ['countdown', 'round', 'results'] as const;
const CAUSES = ['shot', 'crash', 'storm'] as const;
const EVENT_TYPES = ['shot', 'hit', 'pickup', 'assist', 'out', 'over'] as const;
const NONE = 255;
const ANGLE = 32767 / Math.PI;
const TILT = 127 / 1.25;
const PLACE = 10;
const SPEED = 20;

/** Room for the largest possible snapshot: every plane firing, hitting and falling at once. */
const scratch = new DataView(new ArrayBuffer(4096));
let at = 0;

const u8 = (v: number): void => (scratch.setUint8(at, v), void at++);
const i8 = (v: number): void => (scratch.setInt8(at, Math.max(-127, Math.min(127, Math.round(v)))), void at++);
const u16 = (v: number): void => (scratch.setUint16(at, v), void (at += 2));
const i16 = (v: number): void => {
  scratch.setInt16(at, Math.max(-32767, Math.min(32767, Math.round(v))));
  at += 2;
};
const u32 = (v: number): void => (scratch.setUint32(at, v), void (at += 4));
const bits = (list: readonly boolean[]): number => list.reduce((n, on, i) => (on ? n | (1 << i) : n), 0) >>> 0;
const taken = (): Uint8Array => new Uint8Array(scratch.buffer, 0, at).slice();

/** The part every player in the room shares. */
export function writeShared(
  room: Room,
  net: number,
  events: readonly TimedEvent[],
  { stats, cut }: { stats: boolean; cut: boolean },
): Uint8Array {
  const { world } = room;
  const { fighters, storm, map } = world;
  const announced = timeOf(world) >= stormTimes(world.pace).startAt - STORM.warnBefore;
  at = 0;
  u8(KIND);
  u8(room.round & 255);
  u32(net);
  u8(PHASES.indexOf(room.phase) | (cut ? 4 : 0) | (stats ? 8 : 0));
  u16(world.tick);
  u16(room.phase === 'round' ? 0 : Math.max(0, Math.ceil(room.clock * 60 - 0.01)));
  u8(world.leader < 0 ? NONE : world.leader);
  u8(announced ? map.stormEnds.findIndex((e) => e.x === storm.endX && e.z === storm.endZ) : NONE);
  u32(bits(world.pickups.map((wait) => wait === 0)));
  u8(fighters.length);
  u8(bits(fighters.map((f) => f.alive)));
  u8(bits(fighters.map((f) => f.boosting)));
  u8(bits(fighters.map((f) => f.doubleDamage > 0)));
  for (const f of fighters) {
    if (!f.alive) continue;
    i16(f.x * PLACE);
    i16(f.y * PLACE);
    i16(f.z * PLACE);
    i16(f.yaw * ANGLE);
    i8(f.pitch * TILT);
    i8(f.roll * TILT);
    u8(Math.round(f.speed));
    u8(Math.ceil(f.health));
  }
  if (stats) {
    for (const f of fighters) {
      u16(f.score);
      u8(f.eliminations);
      u8(f.assists);
      u8(f.place);
    }
  }
  u8(events.length);
  for (const { net: when, event } of events) writeEvent(net - when, event);
  return taken();
}

function writeEvent(ago: number, e: SentEvent): void {
  u8(EVENT_TYPES.indexOf(e.type) | (Math.min(31, ago) << 3));
  switch (e.type) {
    case 'shot':
      u8(e.plane);
      for (const v of [e.x, e.y, e.z]) i16(v * PLACE);
      for (const v of [e.vx, e.vy, e.vz]) i16(v * SPEED);
      break;
    case 'hit':
      u8(e.victim | (e.by << 4));
      for (const v of [e.x, e.y, e.z]) i16(v * PLACE);
      break;
    case 'pickup':
      u8(e.plane);
      u8(e.spot);
      u8(PICKUP_KINDS.indexOf(e.kind));
      break;
    case 'assist':
      u8(e.plane | (e.victim << 4));
      break;
    case 'out':
      u8(e.victim);
      u8(e.by ?? NONE);
      u8(CAUSES.indexOf(e.cause));
      u16(e.points);
      break;
    case 'over':
      u8(e.winners.reduce((n, id) => n | (1 << id), 0));
      break;
  }
}

/** Adds one player's own plane to the shared part. */
export function addOwn(shared: Uint8Array, f: Fighter | null, ack: number): Uint8Array {
  at = 0;
  u8(f ? 1 : 0);
  if (f) {
    u32(ack);
    for (const key of OWN_NUMBERS) {
      scratch.setFloat32(at, f[key]);
      at += 4;
    }
    u8(bits(OWN_SWITCHES.map((key) => f[key])));
  }
  const all = new Uint8Array(shared.length + at);
  all.set(shared);
  all.set(new Uint8Array(scratch.buffer, 0, at), shared.length);
  return all;
}

export function readSnapshot(bytes: Uint8Array): Snapshot | null {
  if (bytes[0] !== KIND) return null;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let p = 1;
  const g8 = (): number => data.getUint8(p++);
  const gi8 = (): number => data.getInt8(p++);
  const g16 = (): number => data.getUint16((p += 2) - 2);
  const gi16 = (): number => data.getInt16((p += 2) - 2);
  const g32 = (): number => data.getUint32((p += 4) - 4);
  const has = (mask: number, i: number): boolean => (mask & (1 << i)) !== 0;
  const id = (v: number): number => (v === NONE ? -1 : v);

  const round = g8();
  const net = g32();
  const flags = g8();
  const worldTick = g16();
  const clock = g16();
  const leader = id(g8());
  const stormEnd = id(g8());
  const pickups = g32();
  const count = g8();
  const alive = g8();
  const boosting = g8();
  const doubled = g8();
  const planes = Array.from({ length: count }, (_, i): PlaneState | null =>
    has(alive, i)
      ? {
          x: gi16() / PLACE,
          y: gi16() / PLACE,
          z: gi16() / PLACE,
          yaw: gi16() / ANGLE,
          pitch: gi8() / TILT,
          roll: gi8() / TILT,
          speed: g8(),
          health: g8(),
          boosting: has(boosting, i),
          doubled: has(doubled, i),
        }
      : null,
  );
  const stats = has(flags, 3)
    ? planes.map((): PlaneStats => ({ score: g16(), eliminations: g8(), assists: g8(), place: g8() }))
    : null;

  const readEvent = (): TimedEvent => {
    const head = g8();
    const when = net - (head >> 3);
    const type = EVENT_TYPES[head & 7]!;
    const place = () => ({ x: gi16() / PLACE, y: gi16() / PLACE, z: gi16() / PLACE });
    const pair = (): [number, number] => {
      const v = g8();
      return [v & 15, v >> 4];
    };
    switch (type) {
      case 'shot':
        return { net: when, event: { type, plane: g8(), ...place(), vx: gi16() / SPEED, vy: gi16() / SPEED, vz: gi16() / SPEED } };
      case 'hit': {
        const [victim, by] = pair();
        return { net: when, event: { type, victim, by, ...place() } };
      }
      case 'pickup':
        return { net: when, event: { type, plane: g8(), spot: g8(), kind: PICKUP_KINDS[g8()]! } };
      case 'assist': {
        const [plane, victim] = pair();
        return { net: when, event: { type, plane, victim } };
      }
      case 'out': {
        const victim = g8();
        const by = g8();
        return { net: when, event: { type, victim, by: by === NONE ? null : by, cause: CAUSES[g8()]!, points: g16() } };
      }
      case 'over': {
        const mask = g8();
        return { net: when, event: { type, winners: planes.map((_, i) => i).filter((i) => has(mask, i)) } };
      }
    }
  };
  const events = Array.from({ length: g8() }, readEvent);

  let own: OwnState | null = null;
  if (g8()) {
    const ack = g32();
    const plane = {} as OwnPlane;
    for (const key of OWN_NUMBERS) plane[key] = data.getFloat32((p += 4) - 4);
    const switches = g8();
    OWN_SWITCHES.forEach((key, i) => (plane[key] = has(switches, i)));
    own = { ack, plane };
  }
  return {
    round, net, phase: PHASES[flags & 3]!, cut: has(flags, 2), worldTick, clock, leader, stormEnd, pickups, planes, stats, events, own,
  };
}

/** Waiting times for a client's pickups, from the list of those that are there. */
export const pickupsOf = (world: World, mask: number): number[] => world.pickups.map((_, i) => (mask & (1 << i) ? 0 : 1));
