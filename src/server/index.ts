import { createServer } from 'node:http';
import { PLACES } from '../sim/maps';
import { prepareTerrain } from '../sim/terrain';
import { GameServer } from './game-server';

/** The online server. The page itself is hosted separately, so this only answers /healthz and players. */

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

const http = createServer((req, res) => {
  const found = req.url?.split('?')[0] === '/healthz';
  res.writeHead(found ? 200 : 404, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(found ? JSON.stringify(game.health()) : '{}');
});
const game = new GameServer(http, {
  origins,
  maxRooms: Number(process.env.MAX_ROOMS) || 4,
  behindProxy: onRender,
});

http.listen(port, '0.0.0.0', () => {
  console.log(`Listening on port ${port}`);
  if (origins.length) console.log(`Pages that may connect: ${origins.join(', ')}`);
  else if (onRender) console.warn('ALLOWED_ORIGIN is not set, so the game page cannot connect yet.');
});

let ending = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (ending) return;
    ending = true;
    console.log('Shutting down');
    void game.shutDown(signal === 'SIGTERM' ? PATIENCE : 0).then(() => process.exit(0));
  });
}
