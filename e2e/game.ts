import { test as base, expect, type Browser, type Locator, type Page, type WebSocket } from '@playwright/test';

/** The part of the development hook in `src/client/main.ts` that the tests use. */
interface Hook {
  draw(alpha: number, dt: number, time: number): void;
  renderer: { getContext(): WebGL2RenderingContext };
  room(): { phase: string; round: number; clock: number; world: { tick: number; fighters: { alive: boolean }[] } } | undefined;
}
declare global {
  interface Window {
    airStriker: Hook;
  }
}

/** Quiet and easy to draw. Only for a first visit, so choices made in a test survive a reload. */
async function prepare(page: Page, drawing: boolean): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (!localStorage.getItem('air-striker')) localStorage.setItem('air-striker', JSON.stringify({ quality: 'low', muted: true }));
  });
  // The game catches up on the time between frames, so 10 a second plays at normal speed with far less work
  await page.addInitScript(() => {
    window.requestAnimationFrame = (draw) => window.setTimeout(() => draw(performance.now()), 100);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
  });
  if (!drawing) {
    // Without a graphics card, drawing takes nearly all of the computer. Everything else still runs.
    await page.addInitScript(() => {
      for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'] as const) {
        WebGL2RenderingContext.prototype[name] = () => {};
      }
    });
  }
  return errors;
}

export interface Pilot {
  page: Page;
  errors: string[];
  sockets: WebSocket[];
}

async function newPilot(browser: Browser): Promise<Pilot> {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await context.newPage();
  const sockets: WebSocket[] = [];
  page.on('websocket', (s) => sockets.push(s));
  return { page, errors: await prepare(page, false), sockets };
}

/**
 * `page` fails its test on any uncaught error. `pilots` opens two players who share nothing.
 * The 3D scene is only drawn in tests that set `drawing`.
 */
export const test = base.extend<{ drawing: boolean; pilots: [Page, Page] }>({
  drawing: [false, { option: true }],
  page: async ({ page, drawing }, use) => {
    const errors = await prepare(page, drawing);
    await use(page);
    expect(errors, 'uncaught errors on the page').toEqual([]);
  },
  pilots: async ({ browser }, use) => {
    const pilots = [await newPilot(browser), await newPilot(browser)] as const;
    await use([pilots[0].page, pilots[1].page]);
    for (const { page, sockets } of pilots) {
      // The server keeps the seats of players who only vanish, which would use up its rooms
      await page.evaluate(() => document.getElementById('leave-room')?.click());
      // Closing the page any sooner can lose the goodbye. Vite has a socket of its own, which stays open.
      // Only the last one counts, because Playwright never reports the end of a socket from before a reload.
      const last = sockets.filter((s) => new URL(s.url()).pathname === '/play').at(-1);
      await expect.poll(() => last?.isClosed() ?? true).toBe(true);
      await page.context().close();
    }
    expect(pilots.flatMap((p) => p.errors), 'uncaught errors on the pages').toEqual([]);
  },
});

export { expect };

export async function openGame(page: Page, address = '/'): Promise<void> {
  await page.goto(address);
  // Set by the last line of the page's script
  await page.waitForFunction(() => !!window.airStriker);
}

export const expectScreen = (page: Page, name: string): Promise<void> =>
  expect(page.locator('body')).toHaveAttribute('data-screen', name);

/** The page hides its radio buttons and checkboxes behind their labels, so a player clicks the label. */
export const choose = (input: Locator): Promise<void> => input.locator('xpath=ancestor::label').click();

export async function startPractice(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Practice' }).click();
  await expectScreen(page, 'practice');
  await page.getByRole('button', { name: 'Fly' }).click();
  await expectScreen(page, 'flying');
}

/** Goes straight to the fight. One test waits for the real countdown. */
export async function skipCountdown(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.airStriker.room()!.clock = 0.05;
  });
  await page.waitForFunction(() => window.airStriker.room()?.phase === 'round');
}

/** Takes the player's plane down, which the game treats as a crash. */
export const crash = (page: Page): Promise<void> =>
  page.evaluate(() => {
    window.airStriker.room()!.world.fighters[0]!.alive = false;
  });

export const ticks = (page: Page): Promise<number> => page.evaluate(() => window.airStriker.room()!.world.tick);
