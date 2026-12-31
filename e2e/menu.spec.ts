import { devices } from '@playwright/test';
import { choose, expect, expectScreen, openGame, startPractice, test } from './game';

test.beforeEach(({ page }) => openGame(page));

test('the title screen shows the name, the game and the menu', async ({ page }) => {
  await expect(page).toHaveTitle('Air Striker');
  await expect(page.getByRole('heading', { name: 'Air Striker' })).toBeVisible();
  await expect(page.locator('#stage canvas')).toBeVisible();
  for (const name of ['Find match', 'Play with friends', 'Practice', 'High scores', 'Settings']) {
    await expect(page.locator('#menu').getByRole('button', { name })).toBeVisible();
  }
  await expect(page.locator('#leave')).toBeHidden();
});

test('every menu screen opens, and closes with its button and with Esc', async ({ page }) => {
  const screens = [
    { open: 'play', name: 'practice', back: 'practice-back' },
    { open: 'play-find', name: 'find', back: 'find-back' },
    { open: 'play-friends', name: 'friends', back: 'friends-back' },
    { open: 'open-scores', name: 'scores', back: 'scores-back' },
    { open: 'open-settings', name: 'settings', back: 'settings-back' },
  ];
  for (const { open, name, back } of screens) {
    await test.step(name, async () => {
      await page.locator(`#${open}`).click();
      await expectScreen(page, name);
      await expect(page.locator(`#${name}`)).toBeVisible();
      await page.locator(`#${back}`).click();
      await expectScreen(page, 'title');
      await page.locator(`#${open}`).click();
      await expectScreen(page, name);
      await page.keyboard.press('Escape');
      await expectScreen(page, 'title');
    });
  }
});

test('sound turns on and off with the button and with M', async ({ page }) => {
  const sound = page.locator('#sound');
  await expect(sound).toHaveText('Sound is off');
  await sound.click();
  await expect(sound).toHaveText('Sound is on');
  await expect(sound).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('m');
  await expect(sound).toHaveText('Sound is off');
});

test('settings are still there after a reload', async ({ page }) => {
  await page.locator('#open-settings').click();
  await page.getByLabel('Steering speed').fill('1.5');
  await page.getByLabel('Volume').fill('0.3');
  await choose(page.locator('#invert'));
  await choose(page.locator('input[name="quality"][value="medium"]'));
  await expect(page.locator('#sensitivity-value')).toHaveText('150%');

  await openGame(page);
  await page.locator('#open-settings').click();
  await expect(page.locator('#sensitivity-value')).toHaveText('150%');
  await expect(page.locator('#volume-value')).toHaveText('30%');
  await expect(page.locator('#invert')).toBeChecked();
  await expect(page.locator('input[name="quality"][value="medium"]')).toBeChecked();
});

test('broken saved settings do not stop the game', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('air-striker', '{not json'));
  await openGame(page);
  await page.locator('#open-settings').click();
  await expect(page.locator('#sensitivity-value')).toHaveText('100%');
});

test('the install button shows when the browser offers it, and asks once', async ({ page }) => {
  const install = page.getByRole('button', { name: 'Install app' });
  await expect(install).toBeHidden();
  // Playwright's browser never makes the real offer
  const offer = (): Promise<void> =>
    page.evaluate(() => {
      const asked = (): Promise<void> => {
        document.body.dataset.asked = String(Number(document.body.dataset.asked ?? 0) + 1);
        return Promise.resolve();
      };
      dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: asked }));
    });
  await offer();
  await install.click();
  await expect(page.locator('body')).toHaveAttribute('data-asked', '1');
  await expect(install).toBeHidden();

  await offer();
  await expect(install).toBeVisible();
  await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
  await expect(install).toBeHidden();
});

test('the install button is not in the way of a paused round', async ({ page }) => {
  await page.evaluate(() => dispatchEvent(new Event('beforeinstallprompt', { cancelable: true })));
  await expect(page.locator('#install')).toBeVisible();
  await startPractice(page);
  await page.keyboard.press('Escape');
  await expectScreen(page, 'paused');
  await expect(page.locator('#install')).toBeHidden();
});

test.describe('on an iPhone', () => {
  test.use({ userAgent: devices['iPhone 15'].userAgent });

  test('the install button explains how', async ({ page }) => {
    await page.getByRole('button', { name: 'Install app' }).click();
    await expect(page.locator('#notice')).toContainText('Add to Home Screen');
  });
});
