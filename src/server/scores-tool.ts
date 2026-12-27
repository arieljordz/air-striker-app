import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { readBackup, rehearse, restore, writeBackup } from './backup';
import { openPool, PostgresScores } from './scores';

/** `npm run scores -- backup`, `-- test <file>` or `-- restore <file>`. Run by hand, on your own computer. */

const HELP = `Use one of these:
  npm run scores -- backup            Saves all scores to a new file in backups/
  npm run scores -- test <file>       Restores into a separate table, checks it, and removes it
  npm run scores -- restore <file>    Adds the scores that are missing from the database`;

async function run([command, file]: string[]): Promise<string> {
  if (!['backup', 'test', 'restore'].includes(command!) || (command !== 'backup' && !file)) throw new Error(HELP);
  const address = process.env.DATABASE_URL?.trim();
  if (!address) throw new Error('DATABASE_URL is not set. Add it to deploy/.env.server, which Git ignores.');
  // Read first, so a bad file is found before connecting
  const scores = command === 'backup' ? [] : readBackup(readFileSync(file!, 'utf8'));
  const pool = openPool(address);
  try {
    const store = new PostgresScores(pool);
    if (command === 'backup') {
      const all = await store.all();
      const to = file ?? `backups/scores-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`;
      mkdirSync(dirname(to), { recursive: true });
      // Never writes over an earlier backup
      writeFileSync(to, writeBackup(all), { flag: 'wx' });
      return `Saved ${all.length} scores to ${to}`;
    }
    if (command === 'test') {
      await rehearse(pool, scores);
      return `All ${scores.length} scores restored correctly. The real scores were not touched.`;
    }
    const before = (await store.all()).length;
    await restore(store, scores);
    return `Added ${(await store.all()).length - before} of ${scores.length} scores. The others were already there.`;
  } finally {
    await pool.end();
  }
}

run(process.argv.slice(2)).then(console.log, (e: Error) => {
  console.error(e.message);
  process.exitCode = 1;
});
