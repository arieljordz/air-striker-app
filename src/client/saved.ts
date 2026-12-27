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
}

const KEY = 'air-striker';
const defaults: Saved = { best: {}, skill: 'normal', muted: false, name: '', place: 'coral-islands', mode: 'solo', findPlaces: [], findMode: 'any' };

function load(): Saved {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>;
    return { ...defaults, ...found, best: { ...found.best } };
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
