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
    const game = new GameServer(http, { origins: [], maxRooms: 4, behindProxy: false });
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
  server: { port: 5173 },
  test: { testTimeout: 30_000 },
});
