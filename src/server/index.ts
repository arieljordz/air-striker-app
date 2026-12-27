import { createServer } from 'node:http';
import { PLACES } from '../sim/maps';
import { prepareTerrain } from '../sim/terrain';
import { createAnswers } from './answers';
import { GameServer } from './game-server';
import { Leaderboard } from './leaderboard';
import { MemoryScores, PostgresScores } from './scores';

/** The online server. The page itself is hosted separately, so this answers players, high scores and /healthz. */

const port = Number(process.env.PORT) || 10_000;
// Render sets RENDER on its machines, and puts its own proxy in front
const onRender = !!process.env.RENDER;
const origins = (process.env.ALLOWED_ORIGIN ?? '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);
/** Render allows 30 s between the warning and the end. */
const PATIENCE = 25_000;

// Done once now, so no round has to wait for it on a slow machine
Object.values(PLACES).forEach(prepareTerrain);

const database = process.env.DATABASE_URL?.trim();
const board = new Leaderboard(database ? PostgresScores.connect(database) : new MemoryScores(), !!database);
const answer = createAnswers(board, () => game.health(), origins);
const http = createServer((req, res) => void answer(req, res));
const game = new GameServer(http, {
  origins,
  maxRooms: Number(process.env.MAX_ROOMS) || 4,
  behindProxy: onRender,
  onScores: (scores) => board.save(scores),
});

http.listen(port, '0.0.0.0', () => {
  console.log(`Listening on port ${port}`);
  if (origins.length) console.log(`Pages that may connect: ${origins.join(', ')}`);
  else if (onRender) console.warn('ALLOWED_ORIGIN is not set, so the game page cannot connect yet.');
  if (!database) console.warn('DATABASE_URL is not set, so high scores are lost when the server stops.');
});

let ending = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (ending) return;
    ending = true;
    console.log('Shutting down');
    void game
      .shutDown(signal === 'SIGTERM' ? PATIENCE : 0)
      .then(() => board.settle(3000))
      .then(() => process.exit(0));
  });
}
