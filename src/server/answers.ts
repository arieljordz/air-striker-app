import type { IncomingMessage, ServerResponse } from 'node:http';
import { readScoresQuery, SCORES_PATH } from '../shared/protocol';
import type { Leaderboard } from './leaderboard';

/** Answers ordinary web requests: the health check and the high scores. There is no way to send a score. */
export function createAnswers(board: Leaderboard, health: () => object, origins: readonly string[]) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, body: string, keep = 'no-store'): void => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': keep, 'x-content-type-options': 'nosniff' });
      res.end(body);
    };
    const [path, query = ''] = (req.url ?? '').split('?');
    if (path !== '/healthz' && path !== SCORES_PATH) return send(404, '{}');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, '{}');
    if (path === '/healthz') return send(200, JSON.stringify(health()));

    const { origin } = req.headers;
    res.setHeader('vary', 'origin');
    if (origin && origins.includes(origin)) res.setHeader('access-control-allow-origin', origin);
    const wish = readScoresQuery(query);
    if (!wish) return send(400, '{}');
    try {
      send(200, await board.top(wish.map, wish.period), 'public, max-age=10');
    } catch (e) {
      console.warn(`High scores are unavailable: ${(e as Error).message}`);
      send(503, '{}');
    }
  };
}
