import type { BOT_SKILL } from './const';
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
  aimYaw: number;
  aimPitch: number;
  goal: { x: number; y: number; z: number };
  escape: { yaw: number; pitch: number };
  input: PlaneInput;
}

export interface Fighter extends Plane {
  id: number;
  name: string;
  bot: BotBrain | null;
  /** Touch players get a little more aim assist. */
  touch: boolean;
  health: number;
  /** Gun heat, 0 to 1. */
  heat: number;
  /** Seconds until an overheated gun works again. */
  overheated: number;
  gunWait: number;
  leftGun: boolean;
  /** Seconds of double damage left. */
  doubleDamage: number;
  lastHitBy: number;
  lastHitTick: number;
  eliminations: number;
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
}

export type GameEvent =
  | { type: 'hit'; victim: number; by: number; x: number; y: number; z: number }
  | { type: 'splash'; x: number; y: number; z: number; water: boolean }
  | { type: 'out'; victim: number; by: number | null; crashed: boolean }
  | { type: 'pickup'; plane: number; spot: number; kind: PickupKind };

export interface World {
  map: MapData;
  rng: Rng;
  tick: number;
  fighters: Fighter[];
  bullets: Bullet[];
  /** Seconds until each pickup returns. 0 means it is there. */
  pickups: number[];
  /** What happened in the latest tick. */
  events: GameEvent[];
}

/** Id used when a plane has not been hit by anyone. */
export const NOBODY = -1;
