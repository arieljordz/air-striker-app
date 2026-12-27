import { DT, ROUND, type StormPace } from './const';
import type { PlaneInput } from './flight';
import type { MapData } from './maps/types';
import { createRng, nextRandom, type Rng } from './rng';
import type { World } from './state';
import { createWorld, stepWorld, type Entrant } from './world';

/** One group of players going round after round. The server and practice mode both run this. */
export interface Room {
  map: MapData;
  entrants: Entrant[];
  rng: Rng;
  pace: StormPace;
  /** How far players are moved round the starting circle this round. */
  shift: number;
  phase: 'countdown' | 'round' | 'results';
  /** Seconds left in the countdown or the results. */
  clock: number;
  /** Counts up from 1. */
  round: number;
  world: World;
}

export function createRoom(map: MapData, seed: number, entrants: Entrant[], pace: StormPace = 'normal'): Room {
  const rng = createRng(seed);
  const { world, shift } = newWorld(map, rng, entrants, pace);
  return {
    map,
    entrants,
    rng,
    pace,
    shift,
    phase: 'countdown',
    clock: ROUND.countdownSeconds,
    round: 1,
    world,
  };
}

function newWorld(map: MapData, rng: Rng, entrants: Entrant[], pace: StormPace): { world: World; shift: number } {
  const seed = Math.floor(nextRandom(rng) * 2 ** 32);
  const shift = Math.floor(nextRandom(rng) * map.spawns.length);
  return { world: createWorld(map, seed, entrants, shift, pace), shift };
}

export function startNextRound(room: Room): void {
  Object.assign(room, newWorld(room.map, room.rng, room.entrants, room.pace));
  room.phase = 'countdown';
  room.clock = ROUND.countdownSeconds;
  room.round++;
}

/** Advances the room by one tick. Planes wait in place during the countdown. */
export function stepRoom(room: Room, inputs: readonly (PlaneInput | undefined)[]): void {
  if (room.phase === 'countdown') {
    room.clock -= DT;
    if (room.clock <= 0) room.phase = 'round';
    return;
  }
  stepWorld(room.world, inputs);
  if (room.phase === 'round') {
    if (room.world.over) {
      room.phase = 'results';
      room.clock = ROUND.resultsSeconds;
    }
    return;
  }
  room.clock -= DT;
  if (room.clock <= 0) startNextRound(room);
}

/** Plays up to `ticks` of the round without waiting. Returns true once the round is over. */
export function fastForward(room: Room, ticks: number): boolean {
  for (let i = 0; i < ticks && room.phase === 'round'; i++) stepRoom(room, []);
  return room.phase !== 'round';
}
