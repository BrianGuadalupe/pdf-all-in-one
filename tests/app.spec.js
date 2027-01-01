import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { test as base, expect } from '@playwright/test';
import { makeWorker } from '../scripts/worker.mjs';
import { file, INDEX, openInEditor, textPdf, write } from './helpers.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url));
const ICONS = ['icon-192', 'icon-512', 'icon-maskable-512'].map(n => `icons/${n}.png`);
const TYPES = { html: 'text/html', js: 'text/javascript', webmanifest: 'application/manifest+json', png: 'image/png' };

/** Serves the app under a folder, like GitHub Pages. */
const test = base.extend({
  site: async ({}, use) => {
    const files = new Map(['index.html', 'sw.js', 'manifest.webmanifest', ...ICONS].map(p => [p, read(p)]));
    const server = createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname.replace(/^\/app\//, '') || 'index.html', body = files.get(path);
      res.writeHead(body ? 200 : 404, { 'Content-Type': TYPES[path.split('.').pop()] ?? 'text/plain', 'Cache-Control': 'max-age=600' });
      res.end(body);
    });
    await new Promise(done => server.listen(0, 'localhost', done));
    let open = true;
    const close = async () => { if (!open) return; open = false; server.closeAllConnections(); await new Promise(done => server.close(done)); };
    await use({
      url: `http://localhost:${server.address().port}/app/`, close, files,
      /** A new version, whose page has another title. `broken` leaves the old page with the new worker. */
      publish(version, { broken = false } = {}) {
        const html = Buffer.from(read('index.html').toString().replace('<title>PDF Toolkit</title>', `<title>Versión ${version}</title>`));
        const saved = Object.fromEntries([['./', html], ...['manifest.webmanifest', ...ICONS].map(p => [p, read(p)])]);
        files.set('sw.js', Buffer.from(makeWorker(read('src/sw.js').toString(), saved, { version, news: `Novedades de la ${version}` })));
        if (!broken) files.set('index.html', html);
      },
    });
    await close();
  },
});
const ready = page => expect(page.locator('#home-app')).toBeVisible();
/** Opens the page, which looks for a new version. */
async function open(page, site) { await page.goto(site.url); await ready(page); }

test('se abre sin conexión después de la primera visita', async ({ page, site }) => {
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (/Content Security Policy/i.test(m.text())) problems.push(m.text()); });
  await open(page, site);
  await expect(page.locator('#update')).toBeHidden();
  await site.close();
  await page.reload();
  await expect(page.getByRole('heading', { name: '¿Qué quieres hacer?' })).toBeVisible();
  await page.setInputFiles('#ed-inp', file('a.pdf', await textPdf('Hola sin internet')));
  await expect(page.locator('#ed-cv[style]')).toBeVisible();
  expect(problems).toEqual([]);
});

test('avisa de una versión nueva y solo cambia si la persona quiere', async ({ page, site }) => {
  await open(page, site);
  site.publish('10');
  await page.reload();
  await expect(page.locator('#update')).toContainText('Hay una versión nueva');
  await expect(page.locator('#update')).toContainText('Novedades de la 10');
  await expect(page).toHaveTitle('PDF Toolkit');

  // Saying no keeps the version, even after opening the app again, and it asks again.
  await page.click('#update-later');
  await expect(page.locator('#update')).toBeHidden();
  await page.goto('about:blank');
  await open(page, site);
  await expect(page).toHaveTitle('PDF Toolkit');
  await expect(page.locator('#update')).toBeVisible();

  await page.click('#update-now');
  await expect(page).toHaveTitle('Versión 10');
  await expect(page.locator('.toast')).toContainText('Ya tienes la versión nueva');
  await expect(page.locator('#update')).toBeHidden();
  await site.close();
  await page.reload();
  await expect(page).toHaveTitle('Versión 10');
});

test('si se dejan pasar versiones, se va directamente a la última', async ({ page, site }) => {
  await open(page, site);
  for (const version of ['10', '11']) {
    site.publish(version);
    await page.reload();
    await expect(page.locator('#update')).toContainText(`Novedades de la ${version}`);
  }
  await expect.poll(() => page.evaluate(() => caches.keys())).toHaveLength(3);
  await page.click('#update-now');
  await expect(page).toHaveTitle('Versión 11');
  await expect.poll(() => page.evaluate(() => caches.keys())).toHaveLength(2);
});

test('una publicación a medias no se ofrece', async ({ page, site }) => {
  await open(page, site);
  site.publish('10', { broken: true });
  await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; await r.update().catch(() => {}); });
  await page.waitForTimeout(700);
  await expect(page.locator('#update')).toBeHidden();
  site.publish('10');
  await page.reload();
  await expect(page.locator('#update')).toBeVisible();
});

test('antes de actualizar pregunta si hay trabajo sin guardar', async ({ page, site }) => {
  await open(page, site);
  site.publish('10');
  await page.reload();
  await expect(page.locator('#update')).toBeVisible();
  await openInEditor(page, file('a.pdf', await textPdf('Hola')));
  await write(page, 200, 200, 'Un cambio');
  let asked = '';
  page.once('dialog', d => { asked = d.message(); d.dismiss(); });
  await page.click('#update-now');
  expect(asked).toContain('cambios sin guardar');
  await expect(page).toHaveTitle('PDF Toolkit');
  await expect(page.locator('#update')).toBeVisible();
});

test('ofrece instalar la app cuando el navegador lo permite', async ({ browser, site }) => {
  const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });
  const page = await context.newPage();
  await open(page, site);
  await expect(page.locator('#home-app')).toContainText('Ya funciona sin conexión');
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, { prompt: async () => { window.prompted = true; }, userChoice: Promise.resolve({ outcome: 'accepted' }) });
    dispatchEvent(event);
  });
  await page.click('#app-install');
  expect(await page.evaluate(() => window.prompted)).toBe(true);
  await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
  await expect(page.locator('#home-app')).toBeHidden();
  await context.close();
});

test('en iPhone explica cómo instalarla', async ({ browser, site }) => {
  const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const page = await context.newPage();
  await open(page, site);
  await page.click('#app-install');
  await expect(page.locator('#install-steps')).toContainText('Añadir a pantalla de inicio');
  await context.close();
});

test('abierta como archivo no habla de instalar ni de versiones', async ({ page }) => {
  await page.goto(INDEX);
  await page.waitForTimeout(300);
  await expect(page.locator('#home-app')).toBeHidden();
  await expect(page.locator('#update')).toBeHidden();
});
