import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import type { Registration } from '../web/src/services/profiles/profiles.types';

// Uses an isolated API fixture and the built frontend: never writes to a real database.
test('profile list refreshes automatically and the whole card navigates without intercepting deletion', {
  skip: process.env.PROFILES_REFRESH_BROWSER_TEST !== 'true', timeout: 60_000,
}, async context => {
  let profiles: Registration[] = [];
  const api = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/registered-profiles/perfil.novo') {
      if (request.method === 'DELETE') {
        profiles = []; response.end(JSON.stringify({ removed: true }));
      } else response.end(JSON.stringify({ registration: profiles[0], snapshot: profiles[0]?.snapshot,
        history: [], posts: [], postCount: 0, analysis: null }));
      return;
    }
    if (request.url !== '/registered-profiles') { response.end('{}'); return; }
    if (request.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const input = JSON.parse(Buffer.concat(chunks).toString()) as { username: string };
      const profile: Registration = { username: input.username, source: 'instagram', enabled: true,
        next_run_at: new Date().toISOString(), updated_at: new Date().toISOString(), snapshot: null };
      profiles = [profile];
      response.end(JSON.stringify(profile));
    } else response.end(JSON.stringify(profiles));
  });
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  context.after(() => { api.closeAllConnections(); api.close(); });
  const address = api.address();
  assert.ok(address && typeof address === 'object');
  const port = Number(process.env.PROFILES_REFRESH_WEB_PORT || 3302);
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--port', String(port),
    '--hostname', '127.0.0.1'], { cwd: resolve('web'), stdio: 'ignore',
    env: { ...process.env, API_KEY: 'browser-fixture-only', INSTAGRAM_API_URL: `http://127.0.0.1:${address.port}` } });
  context.after(async () => { if (server.exitCode === null) { server.kill('SIGTERM'); await once(server, 'exit'); } });
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    try { ready = (await fetch(base)).ok; } catch { /* Wait for isolated frontend startup. */ }
    if (ready) break;
    if (server.exitCode !== null) throw new Error('isolated_frontend_start_failed');
    await new Promise(done => setTimeout(done, 250));
  }
  assert.equal(ready, true);
  const browser = await chromium.launch({ headless: true });
  context.after(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.getByLabel('Usuário do Instagram').fill('perfil.novo');
  await page.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await page.getByText('Aguardando dados iniciais…', { exact: true }).waitFor();
  assert.equal(profiles[0].username, 'perfil.novo');
  profiles[0].snapshot = { fetchedAt: new Date().toISOString(), counts: { followers: 123, following: 10, posts: 8 } };
  await page.getByRole('link').filter({ hasText: '@perfil.novo' }).waitFor({ timeout: 10_000 });
  // The old fast timer stopped here because counts already existed.
  await page.getByLabel('Usuário do Instagram').fill('outro.perfil');
  profiles[0].snapshot = { ...profiles[0].snapshot, fullName: 'Perfil analisado', category: 'Saúde/beleza' };
  await page.getByText('Perfil analisado', { exact: true }).waitFor({ timeout: 10_000 });
  assert.equal(await page.getByLabel('Usuário do Instagram').inputValue(), 'outro.perfil');
  assert.equal(await page.getByText('Saúde/beleza', { exact: true }).count(), 1);
  await page.getByRole('button', { name: 'Excluir @perfil.novo', exact: true }).click();
  await page.getByRole('button', { name: 'Cancelar', exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/');
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  const card = page.getByRole('article');
  const bounds = await card.boundingBox();
  assert.ok(bounds);
  // Include blank space at the bottom, away from the delete button.
  const blankTarget = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('a')?.pathname,
    { x: bounds.x + 12, y: bounds.y + bounds.height - 12 });
  assert.equal(blankTarget, '/profiles/perfil.novo');
  const metricBounds = await card.getByText('123', { exact: true }).boundingBox();
  assert.ok(metricBounds);
  await page.mouse.click(metricBounds.x + metricBounds.width / 2, metricBounds.y + metricBounds.height / 2);
  await page.waitForURL(`${base}/profiles/perfil.novo`);
  await page.goBack();
  await page.getByRole('link', { name: 'Abrir perfil @perfil.novo', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(`${base}/profiles/perfil.novo`);
  await page.goBack();
  await page.getByRole('button', { name: 'Excluir @perfil.novo', exact: true }).click();
  await page.getByRole('button', { name: 'Excluir', exact: true }).click();
  await page.getByText('Adicione um perfil para começar a acompanhar sua evolução.', { exact: true }).waitFor();
  assert.equal(profiles.length, 0);
  assert.deepEqual(errors, []);
});
