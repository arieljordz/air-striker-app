import { MAPS, PERIODS, SCORES_PATH, SOCKET_PATH, type HighScores, type MapName, type Period } from '../shared/protocol';
import { serverAddress } from './connection';
import { fillPlaceCards } from './place-cards';
import { saved } from './saved';

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const ATTEMPT_MS = 20_000;
const WAKING_AFTER_MS = 3000;
/** The free server can take about a minute to wake up. */
const GIVE_UP_MS = 120_000;
const PAUSE_MS = 3000;

const wait = (ms: number, stop: AbortSignal): Promise<void> =>
  new Promise((done) => {
    const timer = setTimeout(done, ms);
    stop.addEventListener('abort', () => {
      clearTimeout(timer);
      done();
    });
  });

/** The high-score screen: one list for each place, for today and for all time. */
export class HighScoreScreen {
  private readonly places = fillPlaceCards(byId('score-places'), 'score-map', 'radio');
  private readonly periods = [...document.querySelectorAll<HTMLInputElement>('input[name="period"]')];
  private readonly status = byId('scores-status');
  private readonly table = byId('scores-table');
  private readonly rows = byId<HTMLTableSectionElement>('scores-rows');
  /** Stops the request that is under way. */
  private current: AbortController | null = null;

  constructor() {
    for (const input of [...this.places, ...this.periods]) input.addEventListener('change', () => void this.load());
  }

  open(): void {
    const map = MAPS.find((m) => m === saved.place) ?? MAPS[0];
    for (const input of this.places) input.checked = input.value === map;
    if (!this.periods.some((p) => p.checked)) this.periods[0]!.checked = true;
    void this.load();
  }

  close(): void {
    this.current?.abort();
    this.current = null;
  }

  private async load(): Promise<void> {
    this.close();
    const stop = (this.current = new AbortController());
    const map = this.places.find((p) => p.checked)!.value as MapName;
    const period = this.periods.find((p) => p.checked)!.value as Period;
    this.table.hidden = true;
    const url = serverAddress();
    if (!url) {
      this.status.textContent = 'High scores are not set up on this page yet.';
      return;
    }
    this.status.textContent = 'Loading...';
    const address = `${url.replace(/^ws/, 'http').replace(SOCKET_PATH, SCORES_PATH)}?map=${map}&period=${period}`;
    const waking = setTimeout(() => (this.status.textContent = 'Waking the server. This can take a minute.'), WAKING_AFTER_MS);
    stop.signal.addEventListener('abort', () => clearTimeout(waking));
    const found = await this.ask(address, stop.signal);
    clearTimeout(waking);
    if (stop.signal.aborted) return;
    if (found) this.show(found, period);
    else this.status.textContent = 'High scores are not available right now. Matches still work.';
  }

  /** Keeps asking while the server wakes up. Null when it has no answer. */
  private async ask(address: string, stop: AbortSignal): Promise<HighScores | null> {
    const until = performance.now() + GIVE_UP_MS;
    while (!stop.aborted && performance.now() < until) {
      const attempt = new AbortController();
      const end = (): void => attempt.abort();
      const timer = setTimeout(end, ATTEMPT_MS);
      stop.addEventListener('abort', end);
      try {
        const answer = await fetch(address, { signal: attempt.signal });
        if (answer.ok) return (await answer.json()) as HighScores;
        // The game server is awake but its database is not answering
        if (answer.status === 503 && answer.headers.get('content-type')?.includes('json')) return null;
        if (answer.status < 500) return null;
      } catch {
        // Asleep, or no connection
      } finally {
        clearTimeout(timer);
        stop.removeEventListener('abort', end);
      }
      await wait(PAUSE_MS, stop);
    }
    return null;
  }

  private show({ rows, lasting }: HighScores, period: Period): void {
    const empty = period === PERIODS[0] ? 'No scores here today. Yours could be the first.' : 'No scores here yet. Yours could be the first.';
    this.status.textContent = (rows.length ? '' : `${empty} `) + (lasting ? '' : 'This server clears its scores when it restarts.');
    this.table.hidden = !rows.length;
    this.table.scrollTop = 0;
    this.rows.replaceChildren(
      ...rows.map((r, i) => {
        const row = document.createElement('tr');
        // Names are always written as text, never as HTML
        for (const text of [i + 1, r.name, r.score, r.eliminations, r.mode === 'teams' ? 'Two teams' : 'Free for all']) {
          row.insertCell().textContent = String(text);
        }
        return row;
      }),
    );
  }
}
