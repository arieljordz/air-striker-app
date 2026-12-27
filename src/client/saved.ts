import type { BotSkill } from '../sim/state';

/** Small things kept on this device. Private browsing may refuse, and the game works without them. */
interface Saved {
  best: Record<string, number>;
  skill: BotSkill;
  muted: boolean;
  /** The name used online. */
  name: string;
  /** Choices for practice, and for a new room. */
  place: string;
  mode: string;
  /** Choices for Find match. */
  findPlaces: string[];
  findMode: string;
  /** From 0 to 1. */
  volume: number;
  /** 1 is the usual speed. */
  sensitivity: number;
  /** Swaps up and down. */
  invert: boolean;
  /** Touch only: guns fire by themselves with an enemy in the sights. */
  autoFire: boolean;
  /** Touch only: steers with the right thumb. */
  leftHanded: boolean;
  /** Less camera movement. Null follows the device. */
  calm: boolean | null;
  quality: 'auto' | 'high' | 'medium' | 'low';
  /** Where automatic quality ended up last time. Null before the first time. */
  autoLevel: number | null;
}

const KEY = 'air-striker';
const defaults: Saved = {
  best: {},
  skill: 'normal',
  muted: false,
  name: '',
  place: 'coral-islands',
  mode: 'solo',
  findPlaces: [],
  findMode: 'any',
  volume: 1,
  sensitivity: 1,
  invert: false,
  autoFire: true,
  leftHanded: false,
  calm: null,
  quality: 'auto',
  autoLevel: null,
};

const within = (value: unknown, min: number, max: number, usual: number): number =>
  typeof value === 'number' && value >= min && value <= max ? value : usual;

function load(): Saved {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>;
    return {
      ...defaults,
      ...found,
      best: { ...found.best },
      volume: within(found.volume, 0, 1, 1),
      sensitivity: within(found.sensitivity, 0.4, 2.5, 1),
      quality: ['high', 'medium', 'low'].includes(found.quality!) ? found.quality! : 'auto',
    };
  } catch {
    return { ...defaults, best: {} };
  }
}

export const saved = load();

export function save(change: Partial<Saved>): void {
  Object.assign(saved, change);
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Kept for this visit only
  }
}

/** Bests are kept apart for each place, way to play and bot skill. */
export const bestKey = (map: string, mode: string, skill: BotSkill): string =>
  mode === 'solo' ? `${map}/${skill}` : `${map}/${mode}/${skill}`;

export const bestScore = (key: string): number => Number(saved.best[key]) || 0;

/** Returns true when the score beats the best so far. */
export function offerScore(key: string, score: number): boolean {
  if (score <= bestScore(key)) return false;
  save({ best: { ...saved.best, [key]: score } });
  return true;
}
