/** Everything the page and the server must agree on. Change PROTOCOL whenever a message changes. */

export const PROTOCOL = 4;
export const SOCKET_PATH = '/play';
export const SCORES_PATH = '/scores';
export const SEATS = 8;
export const NAME_LENGTH = 14;
export const CODE_LENGTH = 4;
/** No vowels, so codes never spell words. No letters that look like others. */
export const CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';

/** Snapshots go out every this many ticks. */
export const SNAPSHOT_TICKS = 3;
/** Inputs are sent in groups of this many ticks. */
export const INPUT_TICKS = 2;
/** The most inputs one message may carry. */
export const MAX_INPUTS = 12;
/** The biggest message the server accepts, in bytes. */
export const MAX_MESSAGE = 512;

export const SKILLS = ['easy', 'normal', 'hard'] as const;
export const PACES = ['slow', 'normal', 'fast'] as const;
export const MAPS = ['coral-islands', 'red-canyon', 'frost-peaks', 'neon-harbor'] as const;
export const MODES = ['solo', 'teams'] as const;

export type MapName = (typeof MAPS)[number];
export type ModeName = (typeof MODES)[number];

/** The socket was closed because the same player connected again, for example in another tab. */
export const MOVED = 4001;
/** Closing code when the server restarts. */
export const RESTARTING = 1012;

export interface RoomSettings {
  map: MapName;
  /** `solo` is a free for all, `teams` is four against four. */
  mode: ModeName;
  skill: (typeof SKILLS)[number];
  pace: (typeof PACES)[number];
}

export const DEFAULT_SETTINGS: RoomSettings = { map: 'coral-islands', mode: 'solo', skill: 'normal', pace: 'normal' };

export type ClientMessage =
  /** The key from an earlier welcome asks for the same seat back. */
  | { t: 'hello'; v: number; name: string; key?: string }
  | { t: 'find'; modes: ModeName[]; maps: MapName[] }
  | { t: 'create'; settings: RoomSettings }
  | { t: 'join'; code: string }
  | { t: 'set'; settings: RoomSettings }
  /** Changes this player's side, in the room screen. */
  | { t: 'team'; team: number }
  | { t: 'start' }
  | { t: 'lobby' }
  | { t: 'leave' };

export type Refusal = 'full' | 'no-room' | 'busy' | 'closing';

export interface RoomInfo {
  /** Made by Find match, so there is no host and no settings. */
  open: boolean;
  code: string;
  you: number;
  host: number;
  members: { id: number; name: string; away: boolean; team: number }[];
  settings: RoomSettings;
  playing: boolean;
}

export interface RoundInfo {
  /** Which plane is yours, or -1 to watch until the next round. */
  seat: number;
  /** Where the round is now. Not always the countdown, because players can arrive late. */
  phase: 'countdown' | 'round' | 'results';
  round: number;
  map: RoomSettings['map'];
  pace: RoomSettings['pace'];
  shift: number;
  /** This player's score goes on the high scores when the round ends. */
  ranked: boolean;
  /** `team` is there only when playing in teams. */
  planes: { name: string; bot: boolean; team?: number }[];
}

export type ServerMessage =
  /** `back` means the seat was still there, and its room and round follow. */
  | { t: 'welcome'; key: string; back: boolean }
  /** Looking for a match: players found so far, and the most seconds left to wait. */
  | { t: 'waiting'; players: number; seconds: number }
  | { t: 'reload' }
  | { t: 'refused'; why: Refusal }
  | ({ t: 'room' } & RoomInfo)
  | ({ t: 'round' } & RoundInfo)
  /** Everyone is out, so the server is playing the rest quickly. */
  | { t: 'skipping' }
  | { t: 'closing' };

const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T => list.includes(value as T);

function readSettings(value: unknown): RoomSettings | null {
  if (typeof value !== 'object' || value === null) return null;
  const { map, mode, skill, pace } = value as Record<string, unknown>;
  return oneOf(MAPS, map) && oneOf(MODES, mode) && oneOf(SKILLS, skill) && oneOf(PACES, pace) ? { map, mode, skill, pace } : null;
}

/** A list of known choices, or null if it is empty, repeats itself or has anything unknown in it. */
function readChoices<T extends string>(list: readonly T[], value: unknown): T[] | null {
  if (!Array.isArray(value) || !value.length || value.length > list.length) return null;
  return value.every((v) => oneOf(list, v)) && new Set(value).size === value.length ? (value as T[]) : null;
}

// High scores, asked for as an ordinary web address

export const PERIODS = ['today', 'all'] as const;
export type Period = (typeof PERIODS)[number];
/** Places on one high-score list. */
export const BOARD_SIZE = 100;
/** Real players a round needs at its start for its scores to count. */
export const RANKED_PLAYERS = 2;

export interface ScoreRow {
  name: string;
  score: number;
  eliminations: number;
  mode: ModeName;
}

export interface HighScores {
  rows: ScoreRow[];
  /** False when this server has no database, so the list empties when it restarts. */
  lasting: boolean;
}

export function readScoresQuery(query: string): { map: MapName; period: Period } | null {
  const wish = new URLSearchParams(query);
  const map = wish.get('map');
  const period = wish.get('period');
  return oneOf(MAPS, map) && oneOf(PERIODS, period) ? { map, period } : null;
}

const KEY = /^[\w-]{22}$/;

export function readCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_LETTERS.includes(c)) ? code : null;
}

/** Turns text from a player into a message, or null if anything about it is wrong. */
export function readClientMessage(text: string): ClientMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const m = value as Record<string, unknown>;
  switch (m.t) {
    case 'hello':
      if (!Number.isInteger(m.v) || typeof m.name !== 'string') return null;
      if (m.key !== undefined && (typeof m.key !== 'string' || !KEY.test(m.key))) return null;
      return { t: 'hello', v: m.v as number, name: m.name, ...(m.key ? { key: m.key as string } : {}) };
    case 'find': {
      const modes = readChoices(MODES, m.modes);
      const maps = readChoices(MAPS, m.maps);
      return modes && maps && { t: 'find', modes, maps };
    }
    case 'create':
    case 'set': {
      const settings = readSettings(m.settings);
      return settings && { t: m.t, settings };
    }
    case 'team':
      return m.team === 0 || m.team === 1 ? { t: 'team', team: m.team } : null;
    case 'join': {
      const code = readCode(m.code);
      return code ? { t: 'join', code } : null;
    }
    case 'start':
    case 'lobby':
    case 'leave':
      return { t: m.t };
    default:
      return null;
  }
}

/** Removes anything that could hide, reorder or break up text, then trims to the longest length. */
export function cleanName(raw: string): string {
  const plain = raw
    .normalize('NFKC')
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')
    // Long stacks of accents would spill over other text
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return [...plain].slice(0, NAME_LENGTH).join('').trim() || 'Pilot';
}

// Inputs travel as bytes: steering in steps of 1/127, and three switches

export interface SentInput {
  steerX: number;
  steerY: number;
  fire: boolean;
  boost: boolean;
  touch: boolean;
}

export interface InputPacket {
  /** The low byte of the round number, so late inputs never leak into the next round. */
  round: number;
  /** Number of the first input. The rest follow on. */
  first: number;
  /** The server tick the player was looking at when the first input was made. */
  view: number;
  inputs: SentInput[];
}

const INPUT_KIND = 1;
const INPUT_HEAD = 11;

const steps = (v: number): number => Math.round(Math.min(1, Math.max(-1, Number.isFinite(v) ? v : 0)) * 127);
/** What a steering value becomes after sending. Prediction uses this too, so both sides agree. */
export const asSent = (v: number): number => steps(v) / 127;

export function writeInputs({ round, first, view, inputs }: InputPacket): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(INPUT_HEAD + inputs.length * 3);
  const data = new DataView(bytes.buffer);
  data.setUint8(0, INPUT_KIND);
  data.setUint8(1, round);
  data.setUint32(2, first);
  data.setUint32(6, Math.max(0, Math.round(view)));
  data.setUint8(10, inputs.length);
  inputs.forEach((input, i) => {
    const at = INPUT_HEAD + i * 3;
    data.setInt8(at, steps(input.steerX));
    data.setInt8(at + 1, steps(input.steerY));
    data.setUint8(at + 2, (input.fire ? 1 : 0) | (input.boost ? 2 : 0) | (input.touch ? 4 : 0));
  });
  return bytes;
}

export function readInputs(bytes: Uint8Array): InputPacket | null {
  if (bytes.length < INPUT_HEAD + 3 || bytes[0] !== INPUT_KIND) return null;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const count = data.getUint8(10);
  if (count > MAX_INPUTS || bytes.length !== INPUT_HEAD + count * 3) return null;
  const inputs: SentInput[] = [];
  for (let at = INPUT_HEAD; at < bytes.length; at += 3) {
    const flags = data.getUint8(at + 2);
    if (flags > 7) return null;
    inputs.push({
      steerX: Math.max(-1, data.getInt8(at) / 127),
      steerY: Math.max(-1, data.getInt8(at + 1) / 127),
      fire: (flags & 1) !== 0,
      boost: (flags & 2) !== 0,
      touch: (flags & 4) !== 0,
    });
  }
  return { round: data.getUint8(1), first: data.getUint32(2), view: data.getUint32(6), inputs };
}
