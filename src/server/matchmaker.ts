/** What a player is willing to play. Each list has at least one entry. */
export interface Wish {
  modes: readonly string[];
  maps: readonly string[];
}

export interface Group {
  ids: number[];
  mode: string;
  map: string;
}

interface Waiting extends Wish {
  id: number;
  since: number;
}

/** Players waiting for a match, first come first served. Only those who share a mode and a place are put together. */
export class Matchmaker {
  private waiting: Waiting[] = [];

  constructor(
    private readonly seats: number,
    /** The longest anyone waits before bots fill the rest, in milliseconds. */
    private readonly patience: number,
    /** 0 up to 1. Picks between places and modes that suit a group equally well. */
    private readonly random: () => number = Math.random,
  ) {}

  get size(): number {
    return this.waiting.length;
  }

  has(id: number): boolean {
    return this.waiting.some((w) => w.id === id);
  }

  add(id: number, { modes, maps }: Wish, now: number): void {
    this.remove(id);
    this.waiting.push({ id, modes, maps, since: now });
  }

  remove(id: number): void {
    this.waiting = this.waiting.filter((w) => w.id !== id);
  }

  /** The next group that should start now, or null. Its players stop waiting. */
  next(now: number): Group | null {
    let found: Group | null = null;
    for (const w of this.waiting) {
      const choices = this.bestFor(w);
      const best = choices[Math.floor(this.random() * choices.length)]!;
      if (best.ids.length < this.seats && now - w.since < this.patience) continue;
      found = best;
      break;
    }
    if (found) this.waiting = this.waiting.filter((w) => !found.ids.includes(w.id));
    return found;
  }

  /** Milliseconds until somebody has waited long enough, or null when nobody is waiting. */
  untilNext(now: number): number | null {
    const [first] = this.waiting;
    return first ? Math.max(0, first.since + this.patience - now) : null;
  }

  /** What to tell a player: how many are ready to fly with them, and the most they still have to wait. */
  statusOf(id: number, now: number): { players: number; wait: number } | null {
    const me = this.waiting.find((w) => w.id === id);
    if (!me) return null;
    const { ids } = this.bestFor(me)[0]!;
    const since = Math.min(...this.waiting.filter((w) => ids.includes(w.id)).map((w) => w.since));
    return { players: ids.length, wait: Math.max(0, since + this.patience - now) };
  }

  /** The modes and places that bring this player together with the most others. Often there are several. */
  private bestFor(me: Waiting): Group[] {
    let best: Group[] = [];
    for (const mode of me.modes) {
      for (const map of me.maps) {
        const others = this.waiting.filter((w) => w !== me && w.modes.includes(mode) && w.maps.includes(map));
        const ids = [me.id, ...others.slice(0, this.seats - 1).map((w) => w.id)];
        const most = best[0]?.ids.length ?? 0;
        if (ids.length > most) best = [];
        if (ids.length >= most) best.push({ ids, mode, map });
      }
    }
    return best;
  }
}
