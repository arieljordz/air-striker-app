import type { BotSkill } from '../sim/state';

/** Small things kept on this device. Private browsing may refuse, and the game works without them. */
interface Saved {
  best: Record<string, number>;
  skill: BotSkill;
  muted: boolean;
  /** The name used online. */
  name: string;
}

const KEY = 'air-striker';
const defaults: Saved = { best: {}, skill: 'normal', muted: false, name: '' };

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

/** Bests are kept apart for each place and bot skill. */
const bestKey = (map: string, skill: BotSkill): string => `${map}/${skill}`;

export const bestScore = (map: string, skill: BotSkill): number => Number(saved.best[bestKey(map, skill)]) || 0;

/** Returns true when the score beats the best so far. */
export function offerScore(map: string, skill: BotSkill, score: number): boolean {
  if (score <= bestScore(map, skill)) return false;
  save({ best: { ...saved.best, [bestKey(map, skill)]: score } });
  return true;
}
