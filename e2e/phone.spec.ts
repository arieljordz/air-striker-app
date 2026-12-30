import { expect, expectScreen, openGame, skipCountdown, test } from './game';

test.beforeEach(({ page }) => openGame(page));

test('a phone gets touch help and touch buttons', async ({ page }) => {
  await expect(page.locator('.touch-help')).toBeVisible();
  await expect(page.locator('.desktop-help')).toBeHidden();
  await page.locator('#play').tap();
  await page.locator('#start-practice').tap();
  await expectScreen(page, 'flying');
  await expect(page.locator('#boost-button')).toBeVisible();
  await skipCountdown(page);
  await page.locator('#pause').tap();
  await expectScreen(page, 'paused');
  await page.locator('#leave').tap();
  await expectScreen(page, 'title');
});

test('the scores button opens and closes the board', async ({ page }) => {
  await page.locator('#play').tap();
  await page.locator('#start-practice').tap();
  await page.locator('#board-button').tap();
  await expect(page.locator('#board')).toBeVisible();
  await page.locator('#board-button').tap();
  await expect(page.locator('#board')).toBeHidden();
});

test('turning the phone upright pauses the round', async ({ page }) => {
  // Playwright cannot resize a full screen page. iPhones refuse full screen too, and the game copes.
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('refused'));
  });
  await openGame(page);
  await page.locator('#play').tap();
  await page.locator('#start-practice').tap();
  await expectScreen(page, 'flying');
  await page.setViewportSize({ width: 412, height: 839 });
  await expectScreen(page, 'paused');
  await page.locator('#play').tap();
  await expect(page.locator('#rotate')).toBeVisible();
});
