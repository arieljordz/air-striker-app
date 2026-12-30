import { choose, crash, expect, expectScreen, openGame, skipCountdown, startPractice, test, ticks } from './game';

test.beforeEach(({ page }) => openGame(page));

test('choices for practice are still there after a reload', async ({ page }) => {
  await page.locator('#play').click();
  const chosen = ['input[name="place"][value="red-canyon"]', 'input[name="mode"][value="teams"]', 'input[name="skill"][value="hard"]'];
  for (const input of chosen) await choose(page.locator(input));

  await openGame(page);
  await page.locator('#play').click();
  for (const input of chosen) await expect(page.locator(input)).toBeChecked();
});

test('a round counts down, then the plane flies', async ({ page }) => {
  await startPractice(page);
  await expect(page.locator('#count')).toHaveText(/^[1-5]$/);
  await expect(page.locator('#storm-clock')).toHaveText('Round 1');
  await expect(page.locator('#left')).toHaveText('8');
  await expect(page.locator('#storm-clock')).toHaveText(/^Storm in 1:/, { timeout: 60_000 });
  await expect(page.locator('#speed')).not.toHaveText('0');
});

test('the keyboard steers and boosts', async ({ page }) => {
  await startPractice(page);
  await skipCountdown(page);
  const plane = () =>
    page.evaluate(() => {
      const { yawRate, boosting } = window.airStriker.room()!.world.fighters[0] as unknown as { yawRate: number; boosting: boolean };
      return { right: yawRate > 0.3, left: yawRate < -0.3, boosting };
    });
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyE');
  await expect.poll(plane).toEqual({ right: true, left: false, boosting: true });
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyE');
  await page.keyboard.down('KeyA');
  await expect.poll(plane).toEqual({ right: false, left: true, boosting: false });
});

test('Esc pauses the round, and it goes on afterwards', async ({ page }) => {
  await startPractice(page);
  await skipCountdown(page);
  await page.keyboard.press('Escape');
  await expectScreen(page, 'paused');
  const before = await ticks(page);
  await page.waitForTimeout(1000);
  expect(await ticks(page)).toBe(before);

  await page.getByRole('button', { name: 'Keep flying' }).click();
  await expectScreen(page, 'flying');
  await expect.poll(() => ticks(page)).toBeGreaterThan(before);
});

test('settings opened from a paused round lead back to it', async ({ page }) => {
  await startPractice(page);
  await page.keyboard.press('Escape');
  await page.locator('#open-settings').click();
  await expectScreen(page, 'settings');
  await page.locator('#settings-back').click();
  await expectScreen(page, 'paused');
  await page.getByRole('button', { name: 'Leave round' }).click();
  await expectScreen(page, 'title');
});

test('holding Tab shows the scores', async ({ page }) => {
  await startPractice(page);
  const board = page.locator('#board');
  await expect(board).toBeHidden();
  await page.keyboard.down('Tab');
  await expect(board).toBeVisible();
  await expect(board.locator('tbody tr')).toHaveCount(8);
  await expect(board.locator('tr.me')).toContainText('You');
  await page.keyboard.up('Tab');
  await expect(board).toBeHidden();
});

test('team practice shows two sides of four', async ({ page }) => {
  await page.locator('#play').click();
  await choose(page.locator('input[name="mode"][value="teams"]'));
  await page.locator('#start-practice').click();
  await expect(page.locator('#left')).toHaveText('4 v 4');
  await page.keyboard.down('Tab');
  await expect(page.locator('#board tr.team')).toHaveCount(2);
});

test('after a crash: watch, skip to the results, fly again, then the menu', async ({ page }) => {
  await startPractice(page);
  await skipCountdown(page);
  await crash(page);
  await expectScreen(page, 'watching');
  await expect(page.locator('#out-title')).toHaveText('You finished 8th');
  await expect(page.locator('#feed')).toContainText('You crashed');
  await expect(page.locator('#watched')).toContainText('Watching');

  await page.getByRole('button', { name: 'Skip to results' }).click();
  await expectScreen(page, 'results');
  await expect(page.locator('#result-title')).toHaveText('You finished 8th');
  await expect(page.locator('#result-rows tr')).toHaveCount(8);
  await expect(page.locator('#result-rows tr').first().locator('td').first()).toHaveText('1');

  await page.getByRole('button', { name: 'Next round' }).click();
  await expectScreen(page, 'flying');
  await expect(page.locator('#storm-clock')).toHaveText('Round 2');

  await skipCountdown(page);
  await crash(page);
  await expectScreen(page, 'watching');
  await page.getByRole('button', { name: 'Skip to results' }).click();
  await expectScreen(page, 'results');
  await page.locator('#to-menu').click();
  await expectScreen(page, 'title');
});
