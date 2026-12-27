import type { BOT_SKILL, StormPace } from './const';
import type { Plane, PlaneInput } from './flight';
import type { MapData, PickupKind } from './maps/types';
import type { Rng } from './rng';

export type BotSkill = keyof typeof BOT_SKILL;

export interface Motion {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface BotBrain {
  skill: BotSkill;
  state: 'roam' | 'hunt' | 'break';
  /** Seconds left in this state, or until a new place to roam to. */
  stateTime: number;
  /** Seconds until the next decision. This is the bot's reaction time. */
  think: number;
  target: number;
  /** Where the target was at the last decision. Bots act on this, not on live data. */
  seen: Motion;
  seenAge: number;
  /** False while clouds, land or buildings are in the way. */
  sees: boolean;
  aimYaw: number;
  aimPitch: number;
  goal: { x: number; y: number; z: number };
  escape: { yaw: number; pitch: number };
  input: PlaneInput;
}

export interface Fighter extends Plane {
  id: number;
  name: string;
  /** Planes of one team cannot hurt each other. In a free for all everyone is a team of their own. */
  team: number;
  bot: BotBrain | null;
  /** Touch players get a little more aim assist. */
  touch: boolean;
  health: number;
  /** Gun heat, 0 to 1. */
  heat: number;
  /** Seconds until an overheated gun works again. */
  overheated: number;
  gunWait: number;
  /** How many ticks behind this player sees everyone else. 0 for bots and in practice. */
  lag: number;
  leftGun: boolean;
  /** Seconds of double damage left. */
  doubleDamage: number;
  lastHitBy: number;
  lastHitTick: number;
  eliminations: number;
  assists: number;
  score: number;
  /** Finishing place, or 0 while still flying. */
  place: number;
  /** Damage taken lately, used to work out assists. */
  recentDamage: { by: number; amount: number; tick: number }[];
  /** True when the storm took the last of the plane's health. */
  stormed: boolean;
  /** Set once the elimination has been announced and credited. */
  out: boolean;
  /** Position at the start of the tick. */
  fromX: number;
  fromY: number;
  fromZ: number;
}

export interface Bullet extends Motion {
  live: boolean;
  owner: number;
  life: number;
  damage: number;
  /** Targets are tested where they were this many ticks ago, which is where the shooter saw them. */
  lag: number;
}

export type GameEvent =
  | ({ type: 'shot'; plane: number } & Motion)
  | { type: 'hit'; victim: number; by: number; x: number; y: number; z: number }
  | { type: 'splash'; x: number; y: number; z: number; water: boolean }
  | { type: 'out'; victim: number; by: number | null; cause: 'shot' | 'crash' | 'storm'; points: number }
  | { type: 'assist'; plane: number; victim: number }
  | { type: 'over'; winners: number[] }
  | { type: 'pickup'; plane: number; spot: number; kind: PickupKind };

export interface Storm {
  active: boolean;
  /** The safe area now. */
  x: number;
  z: number;
  radius: number;
  /** Where the safe area is shrinking to. */
  endX: number;
  endZ: number;
  /** Health lost per second outside. */
  damage: number;
}

export interface World {
  map: MapData;
  /** Two teams, or everyone for themselves. */
  teams: boolean;
  rng: Rng;
  tick: number;
  fighters: Fighter[];
  bullets: Bullet[];
  /** Seconds until each pickup returns. 0 means it is there. */
  pickups: number[];
  storm: Storm;
  pace: StormPace;
  /** Where planes were lately. See past.ts. */
  past: Float64Array;
  /** The flying plane with the most points, which wears the crown. */
  leader: number;
  /** Set when the round is decided. */
  over: boolean;
  /** What happened in the latest tick. */
  events: GameEvent[];
}

/** Id used when a plane has not been hit by anyone. */
export const NOBODY = -1;
