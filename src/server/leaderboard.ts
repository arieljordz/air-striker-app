import { randomUUID } from 'node:crypto';
import type { HighScores, MapName, ModeName, Period, ScoreRow } from '../shared/protocol';
import type { Score, Scores } from './scores';

/** The scores of the real players in one round. */
export interface RoundScores {
  map: MapName;
  mode: ModeName;
  players: Omit<ScoreRow, 'mode'>[];
}

/** Scores waiting for a database that is away. Older ones are dropped beyond this. */
const MOST_WAITING = 500;
const LONGEST_PAUSE = 60_000;

/** Today starts at midnight UTC, the same for everyone. */
export const startOfDay = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** Saves scores without ever holding up a match, and answers lists from memory until they change. */
export class Leaderboard {
  private waiting: Score[] = [];
  private saving: Promise<void> | null = null;
  private readonly lists = new Map<string, { day: number; answer: Promise<string> }>();

  constructor(
    private readonly store: Scores,
    /** False when scores are lost as soon as the server stops. */
    private readonly lasting: boolean,
    private readonly firstPause = 2000,
    private readonly now = (): Date => new Date(),
  ) {}

  save({ map, mode, players }: RoundScores): void {
    const at = this.now();
    this.waiting.push(...players.map((p) => ({ ...p, id: randomUUID(), map, mode, at })));
    this.waiting = this.waiting.slice(-MOST_WAITING);
    this.saving ??= this.saveAll().finally(() => (this.saving = null));
  }

  private async saveAll(): Promise<void> {
    let pause = this.firstPause;
    while (this.waiting.length) {
      const batch = [...this.waiting];
      try {
        await this.store.add(batch);
      } catch (e) {
        console.warn(`Scores not saved yet, trying again: ${(e as Error).message}`);
        await new Promise((done) => setTimeout(done, pause).unref());
        pause = Math.min(pause * 2, LONGEST_PAUSE);
        continue;
      }
      pause = this.firstPause;
      this.waiting = this.waiting.filter((s) => !batch.includes(s));
      for (const s of batch) for (const period of ['today', 'all']) this.lists.delete(`${s.map}/${period}`);
    }
  }

  /** Waits for scores that are still being saved, for at most this many milliseconds. */
  async settle(patience: number): Promise<void> {
    if (this.saving) await Promise.race([this.saving, new Promise((done) => setTimeout(done, patience))]);
  }

  /** A list as text, ready to send. Fails when the database is away. */
  top(map: MapName, period: Period): Promise<string> {
    const key = `${map}/${period}`;
    const today = startOfDay(this.now());
    const known = this.lists.get(key);
    if (known && (period === 'all' || known.day === today.getTime())) return known.answer;
    const answer = this.store
      .top(map, period === 'today' ? today : null)
      .then((rows) => JSON.stringify({ rows, lasting: this.lasting } satisfies HighScores));
    const list = { day: today.getTime(), answer };
    this.lists.set(key, list);
    answer.catch(() => {
      if (this.lists.get(key) === list) this.lists.delete(key);
    });
    return answer;
  }
}
