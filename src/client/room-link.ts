import type { PlaneInput } from '../sim/flight';
import type { MapData } from '../sim/maps/types';
import { createRoom, fastForward, startNextRound, stepRoom, type Room } from '../sim/room';
import type { Entrant } from '../sim/world';

/**
 * How the game talks to a room. Practice runs the room in this tab. Online play runs it on a
 * server behind the same interface, so drawing, sound and menus do not need to know which it is.
 */
export interface RoomLink {
  /** The latest state. A new round replaces `room.world`. */
  readonly room: Readonly<Room>;
  /** Which plane belongs to this player, or -1 when only watching. */
  readonly me: number;
  /** Online rounds never pause. */
  readonly online: boolean;
  /** Seconds that shots must lead by, on top of the usual, because of a slow connection. */
  readonly ahead: number;
  /** Set when planes have jumped to new places. The reader clears it. */
  cut: boolean;
  /** True while the server plays the rest of a round quickly. */
  readonly skipping: boolean;
  /** Advances one tick with this player's input. What happened is in `room.world.events`. */
  tick(input: PlaneInput): void;
  /** Plays part of the round without waiting. Returns true once it is over. */
  skip(ticks: number): boolean;
  nextRound(): void;
}

export function openPractice(map: MapData, seed: number, player: string, bots: Entrant[]): RoomLink {
  const room = createRoom(map, seed, [{ name: player }, ...bots]);
  return {
    room,
    me: 0,
    online: false,
    ahead: 0,
    cut: false,
    skipping: false,
    tick: (input) => stepRoom(room, [input]),
    skip: (ticks) => fastForward(room, ticks),
    nextRound: () => startNextRound(room),
  };
}
