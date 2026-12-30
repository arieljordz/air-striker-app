import { choose, expect, openGame, test } from './game';

test('the real server answers with an empty list', async ({ page }) => {
  await openGame(page);
  await page.locator('#open-scores').click();
  await expect(page.locator('#scores-status')).toContainText('No scores here today. Yours could be the first.');
  await expect(page.locator('#scores-table')).toBeHidden();
});

test('scores are listed, and the place and period ask for another list', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/scores?*', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    asked.push(`${query.get('map')} ${query.get('period')}`);
    await route.fulfill({
      json: {
        lasting: true,
        rows: [
          { name: '<b>Ace</b>', score: 900, eliminations: 5, mode: 'solo' },
          { name: 'Wing', score: 400, eliminations: 2, mode: 'teams' },
        ],
      },
    });
  });
  await openGame(page);
  await page.locator('#open-scores').click();
  const rows = page.locator('#scores-rows tr');
  await expect(rows).toHaveCount(2);
  // A name is only ever text, whatever is in it
  await expect(rows.first().locator('td')).toHaveText(['1', '<b>Ace</b>', '900', '5', 'Free for all']);
  await expect(rows.last().locator('td')).toHaveText(['2', 'Wing', '400', '2', 'Two teams']);

  await choose(page.locator('input[name="score-map"][value="neon-harbor"]'));
  await choose(page.locator('input[name="period"][value="all"]'));
  await expect.poll(() => asked).toEqual(['coral-islands today', 'neon-harbor today', 'neon-harbor all']);
});

test('a database that is down is explained', async ({ page }) => {
  await page.route('**/scores?*', (route) => route.fulfill({ status: 503, json: {} }));
  await openGame(page);
  await page.locator('#open-scores').click();
  await expect(page.locator('#scores-status')).toHaveText('High scores are not available right now. Matches still work.');
});
