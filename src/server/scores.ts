import { Pool } from 'pg';
import { BOARD_SIZE, type MapName, type ModeName, type ScoreRow } from '../shared/protocol';

export interface Score extends ScoreRow {
  /** Made once per score, so saving the same one twice does nothing. */
  id: string;
  map: MapName;
  at: Date;
}

/** Where scores are kept. The game only needs these two things, so the database can be replaced. */
export interface Scores {
  add(scores: readonly Score[]): Promise<void>;
  /** The best scores on a map, highest first. `since` leaves out older ones. */
  top(map: MapName, since: Date | null): Promise<ScoreRow[]>;
}

/** Forgets everything when the server stops. For tests, development, and servers without a database. */
export class MemoryScores implements Scores {
  private readonly all = new Map<string, Score>();

  async add(scores: readonly Score[]): Promise<void> {
    for (const s of scores) if (!this.all.has(s.id)) this.all.set(s.id, s);
  }

  async top(map: MapName, since: Date | null): Promise<ScoreRow[]> {
    return [...this.all.values()]
      .filter((s) => s.map === map && (!since || s.at >= since))
      .sort((a, b) => b.score - a.score || b.eliminations - a.eliminations || a.at.getTime() - b.at.getTime())
      .slice(0, BOARD_SIZE)
      .map(({ name, score, eliminations, mode }) => ({ name, score, eliminations, mode }));
  }
}

const PREPARE = `
  create table if not exists scores (
    id uuid primary key,
    name text not null,
    score integer not null,
    eliminations integer not null,
    map text not null,
    mode text not null,
    played_at timestamptz not null
  );
  create index if not exists scores_by_score on scores (map, score desc);
  create index if not exists scores_by_time on scores (map, played_at);
  delete from scores where id in (
    select id from (
      select id, played_at, row_number() over (partition by map order by score desc, eliminations desc, played_at) as rank
      from scores
    ) ranked
    where rank > ${BOARD_SIZE} and played_at < now() - interval '2 days'
  );`;

const ADD = `
  insert into scores (id, name, score, eliminations, map, mode, played_at)
  select * from unnest($1::uuid[], $2::text[], $3::int[], $4::int[], $5::text[], $6::text[], $7::timestamptz[])
  on conflict (id) do nothing`;

const TOP = `
  select name, score, eliminations, mode from scores
  where map = $1 and ($2::timestamptz is null or played_at >= $2)
  order by score desc, eliminations desc, played_at
  limit ${BOARD_SIZE}`;

type Database = Pick<Pool, 'query'>;

/** Keeps scores in Postgres. Makes its own table, and clears out scores that no list can show. */
export class PostgresScores implements Scores {
  private ready: Promise<unknown> | null = null;

  constructor(private readonly database: Database) {}

  static connect(address: string): PostgresScores {
    const pool = new Pool({
      connectionString: address,
      max: 2,
      // Lets a free database go to sleep between matches
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      query_timeout: 10_000,
    });
    // A connection that breaks while unused is replaced by the next one
    pool.on('error', (e) => console.warn(`Score database: ${e.message}`));
    return new PostgresScores(pool);
  }

  private prepare(): Promise<unknown> {
    this.ready ??= this.database.query(PREPARE).catch((e: unknown) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }

  async add(scores: readonly Score[]): Promise<void> {
    await this.prepare();
    const all = <K extends keyof Score>(key: K): Score[K][] => scores.map((s) => s[key]);
    await this.database.query(ADD, [all('id'), all('name'), all('score'), all('eliminations'), all('map'), all('mode'), all('at')]);
  }

  async top(map: MapName, since: Date | null): Promise<ScoreRow[]> {
    await this.prepare();
    const { rows } = await this.database.query<{ name: string; score: number; eliminations: number; mode: ModeName }>(TOP, [map, since]);
    return rows;
  }
}
