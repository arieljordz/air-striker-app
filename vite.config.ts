import type { Server } from 'node:http';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** Runs the game server inside `npm run dev`, on the same address as the page. */
const onlineInDevelopment: Plugin = {
  name: 'online-in-development',
  apply: 'serve',
  async configureServer(vite) {
    const http = vite.httpServer as Server | null;
    if (!http || process.env.VITEST) return;
    const { GameServer } = (await vite.ssrLoadModule('/src/server/game-server.ts')) as typeof import('./src/server/game-server');
    const { Leaderboard } = (await vite.ssrLoadModule('/src/server/leaderboard.ts')) as typeof import('./src/server/leaderboard');
    const { MemoryScores } = (await vite.ssrLoadModule('/src/server/scores.ts')) as typeof import('./src/server/scores');
    const { createAnswers } = (await vite.ssrLoadModule('/src/server/answers.ts')) as typeof import('./src/server/answers');
    const board = new Leaderboard(new MemoryScores(), false);
    const game = new GameServer(http, { origins: [], maxRooms: 4, behindProxy: false, onScores: (scores) => board.save(scores) });
    const answer = createAnswers(board, () => game.health(), []);
    vite.middlewares.use((req, res, next) => {
      if (req.url?.split('?')[0] === '/scores') void answer(req, res);
      else next();
    });
    http.on('close', () => game.stop());
  },
};

const warnWithoutServer: Plugin = {
  name: 'warn-without-server',
  apply: (config, { command }) => command === 'build' && !config.build?.ssr,
  configResolved(config) {
    if (!config.env.VITE_SERVER_URL) config.logger.warn('VITE_SERVER_URL is not set, so this page can only play practice.');
  },
};

export default defineConfig({
  plugins: [onlineInDevelopment, warnWithoutServer],
  build: { outDir: 'dist/client', emptyOutDir: true },
  // Browser tests write their results here while the page is open
  server: { port: 5173, watch: { ignored: ['**/test-results/**', '**/playwright-report/**'] } },
  // Whole simulated rounds take a while when every test file runs at once
  test: { include: ['tests/**/*.test.ts'], testTimeout: 120_000, hookTimeout: 60_000 },
});
