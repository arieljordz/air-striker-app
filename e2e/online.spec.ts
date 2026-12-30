import type { Page } from '@playwright/test';
import { choose, expect, expectScreen, openGame, test } from './game';

/** Creates a room and returns its code. */
async function createRoom(page: Page, name: string): Promise<string> {
  await openGame(page);
  await page.locator('#play-friends').click();
  await page.locator('#friends .pilot-name').fill(name);
  await page.locator('#create-room').click();
  await expectScreen(page, 'lobby');
  const code = page.locator('#lobby-code');
  await expect(code).toHaveText(/^[B-Z]{4}$/);
  return code.innerText();
}

/** Joins the way an invited friend does, through the link. */
async function joinByLink(page: Page, code: string, name: string): Promise<void> {
  await openGame(page, `/?room=${code}`);
  await expectScreen(page, 'friends');
  await expect(page.locator('#room-code')).toHaveValue(code);
  await page.locator('#friends .pilot-name').fill(name);
  await page.locator('#join-room').click();
  await expectScreen(page, 'lobby');
}

async function expectBothOnBoard(page: Page): Promise<void> {
  await page.keyboard.down('Tab');
  const board = page.locator('#board-rows');
  // Find match may pick teams, which adds a line above each side
  await expect(board.locator('tr:not(.team)')).toHaveCount(8);
  await expect(board).toContainText('Ana');
  await expect(board).toContainText('Ben');
  await page.keyboard.up('Tab');
}

test('friends meet in a room, the host decides, and they fly together', async ({ pilots: [host, guest] }) => {
  const code = await createRoom(host, 'Ana');
  await joinByLink(guest, code, 'Ben');
  for (const page of [host, guest]) await expect(page.locator('#lobby-players li')).toHaveCount(2);
  await expect(host.locator('#lobby-players')).toContainText('Ben');
  await expect(guest.locator('#lobby-players')).toContainText('Ana host');

  await expect(guest.locator('#start-room')).toBeHidden();
  await expect(guest.locator('input[name="room-pace"][value="fast"]')).toBeDisabled();
  await choose(host.locator('input[name="room-pace"][value="fast"]'));
  await expect(guest.locator('input[name="room-pace"][value="fast"]')).toBeChecked();

  await host.locator('#start-room').click();
  for (const page of [host, guest]) await expectScreen(page, 'flying');
  for (const page of [host, guest]) await expectBothOnBoard(page);
});

test('a guest who leaves disappears from the room', async ({ pilots: [host, guest] }) => {
  const code = await createRoom(host, 'Ana');
  await joinByLink(guest, code, 'Ben');
  await expect(host.locator('#lobby-players li')).toHaveCount(2);
  await guest.locator('#leave-room').click();
  await expectScreen(guest, 'title');
  await expect(host.locator('#lobby-players li')).toHaveCount(1);
});

test('players in a team room can change sides', async ({ pilots: [host, guest] }) => {
  const code = await createRoom(host, 'Ana');
  await joinByLink(guest, code, 'Ben');
  await choose(host.locator('input[name="room-mode"][value="teams"]'));
  const sides = guest.locator('#lobby-players section');
  await expect(sides).toHaveCount(2);
  await expect(sides.locator('li')).toHaveCount(2);
  const mine = sides.filter({ hasText: 'Ben' });
  await expect(mine).not.toContainText('Ana');
  await guest.getByRole('button', { name: /^Join / }).click();
  await expect(mine).toContainText('Ana');
});

test('a reload in the room keeps the seat', async ({ pilots: [host, guest] }) => {
  const code = await createRoom(host, 'Ana');
  await joinByLink(guest, code, 'Ben');
  await openGame(guest);
  await expectScreen(guest, 'lobby');
  await expect(guest.locator('#lobby-code')).toHaveText(code);
  await expect(host.locator('#lobby-players li')).toHaveCount(2);
});

test('wrong room codes are explained', async ({ page }) => {
  await openGame(page);
  await page.locator('#play-friends').click();
  const status = page.locator('#friends .online-status');
  await page.locator('#room-code').fill('ab');
  await page.locator('#join-room').click();
  await expect(status).toHaveText("Type the 4 letters of your friend's room code.");
  await page.locator('#room-code').fill('zzzz');
  await expect(page.locator('#room-code')).toHaveValue('ZZZZ');
  await page.locator('#join-room').click();
  await expect(status).toHaveText('No room has that code. Check it with your friend.');
});

test('Find match brings two players into the same round', async ({ pilots }) => {
  for (const [i, page] of pilots.entries()) {
    await openGame(page);
    await page.locator('#play-find').click();
    await page.locator('#find .pilot-name').fill(['Ana', 'Ben'][i]!);
  }
  // The search is over in 15 seconds, so what it says is kept in case this test looks too late
  const said: string[][] = [[], []];
  for (const [i, page] of pilots.entries()) {
    await page.exposeFunction('keep', (text: string) => said[i]!.push(text));
    await page.evaluate(() => {
      const status = document.querySelector('#find .online-status')!;
      const { keep } = window as unknown as { keep(text: string): void };
      new MutationObserver(() => keep(status.textContent ?? '')).observe(status, { childList: true });
    });
  }
  await Promise.all(pilots.map((page) => page.locator('#start-find').click()));
  for (const texts of said) await expect.poll(() => texts.join('\n')).toContain('2 of 8 players found');
  // The server looks for more players for 15 seconds
  for (const page of pilots) {
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'flying', { timeout: 40_000 });
    await expect(page.locator('body')).toHaveClass(/open-match/);
  }
  for (const page of pilots) await expectBothOnBoard(page);
});
