import { MAPS, MODES, type MapName, type ModeName } from '../shared/protocol';
import { PostgresScores, type Database, type Score } from './scores';

const KIND = 'air-striker-scores';
const VERSION = 1;
/** Scores sent to the database at once. */
const BATCH = 200;
const REHEARSAL = 'scores_restore_test';
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const writeBackup = (scores: readonly Score[], now = new Date()): string =>
  JSON.stringify({ kind: KIND, version: VERSION, madeAt: now, scores }, null, 1);

/** Reads a backup file. Throws when any part of it is damaged, so a bad file never reaches the database. */
export function readBackup(text: string): Score[] {
  let file: { kind?: unknown; version?: unknown; scores?: unknown } | null;
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw new Error('This file is damaged or incomplete.');
  }
  if (file?.kind !== KIND || !Array.isArray(file.scores)) throw new Error('This is not a score backup.');
  if (file.version !== VERSION) throw new Error('This backup was made by a different version of the game.');
  const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 2 ** 31;
  return file.scores.map((s: Record<string, unknown> | null, i) => {
    const at = new Date(String(s?.at));
    const good =
      s &&
      typeof s.id === 'string' &&
      ID.test(s.id) &&
      typeof s.name === 'string' &&
      count(s.score) &&
      count(s.eliminations) &&
      MAPS.includes(s.map as MapName) &&
      MODES.includes(s.mode as ModeName) &&
      !Number.isNaN(at.getTime());
    if (!good) throw new Error(`Score ${i + 1} in this backup is damaged.`);
    return { id: s.id as string, name: s.name as string, score: s.score as number, eliminations: s.eliminations as number, map: s.map as MapName, mode: s.mode as ModeName, at };
  });
}

/** Adds the scores that are missing. Never changes or removes one, so it is safe to repeat. */
export async function restore(store: PostgresScores, scores: readonly Score[]): Promise<void> {
  for (let i = 0; i < scores.length; i += BATCH) await store.add(scores.slice(i, i + BATCH));
}

/** Restores into a table of its own, checks every score, and removes that table. The real scores are not touched. */
export async function rehearse(database: Database, scores: readonly Score[]): Promise<void> {
  const store = new PostgresScores(database, REHEARSAL);
  await store.drop();
  try {
    await restore(store, scores);
    const plain = (all: readonly Score[]): string =>
      JSON.stringify([...all].sort((a, b) => (a.id < b.id ? -1 : 1)).map((s) => [s.id.toLowerCase(), s.name, s.score, s.eliminations, s.map, s.mode, s.at]));
    if (plain(await store.all()) !== plain(scores)) throw new Error('The restored scores differ from the backup.');
  } finally {
    await store.drop();
  }
}
