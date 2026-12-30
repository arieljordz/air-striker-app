import { defineConfig, devices } from '@playwright/test';

/** Not the port of `npm run dev`, so the tests never touch a game that is being played. */
const PORT = 5199;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  // One at a time, because a page without a graphics card is hard work and they share one game server
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    screenshot: 'only-on-failure',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] },
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: 'phone.spec.ts',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1024, height: 640 } },
    },
    { name: 'phone', testMatch: 'phone.spec.ts', use: { ...devices['Pixel 7 landscape'] } },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    timeout: 120_000,
  },
});
