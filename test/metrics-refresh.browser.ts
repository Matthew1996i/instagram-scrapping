import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.METRICS_WEB_TEST_URL;
test('calendar and settings retain SSR styles and hydrate cleanly after hard refresh', { skip: !base }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    // Verify styles are delivered with HTML, rather than fixed only after client JavaScript runs.
    const serverPage = await browser.newPage({ javaScriptEnabled: false });
    await serverPage.goto(`${base}/profiles/ipr.blefaroplastia`);
    assert.equal(await serverPage.locator('.ant-picker').evaluate(el => getComputedStyle(el).display), 'flex');
    assert.ok(await serverPage.locator('style#antd-cssinjs').count());
    await serverPage.close();
    const page = await browser.newPage({ timezoneId: 'America/Sao_Paulo' });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/profiles/ipr.blefaroplastia`);
    for (let i = 0; i < 3; i++) {
      await page.reload();
      await page.getByRole('button', { name: 'Configurações', exact: true }).click();
      await page.getByRole('dialog').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.ant-picker-input input').first().click();
      await page.locator('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)').waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.ant-picker').evaluate(el => getComputedStyle(el).display), 'flex');
      assert.equal(await page.getByText('As métricas estão atrasadas.', { exact: false }).count(), 0);
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
