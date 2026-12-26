import { DT, ROUND } from './const';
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
  phase: 'countdown' | 'round' | 'results';
  /** Seconds left in the countdown or the results. */
  clock: number;
  /** Counts up from 1. */
  round: number;
  world: World;
}

export function createRoom(map: MapData, seed: number, entrants: Entrant[]): Room {
  const rng = createRng(seed);
  return {
    map,
    entrants,
    rng,
    phase: 'countdown',
    clock: ROUND.countdownSeconds,
    round: 1,
    world: newWorld(map, rng, entrants),
  };
}

function newWorld(map: MapData, rng: Rng, entrants: Entrant[]): World {
  const seed = Math.floor(nextRandom(rng) * 2 ** 32);
  return createWorld(map, seed, entrants, Math.floor(nextRandom(rng) * map.spawns.length));
}

export function startNextRound(room: Room): void {
  room.world = newWorld(room.map, room.rng, room.entrants);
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
