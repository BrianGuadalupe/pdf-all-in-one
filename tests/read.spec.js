import { createServer } from 'node:http';
import { degrees } from '@cantoo/pdf-lib';
import { expect } from '@playwright/test';
import { file, INDEX, ink, makePdf, readPdf, saveWith, textPdf } from './helpers.js';
import { test } from './site.js';

test.setTimeout(60_000);
const LINES = ['CONTRATO DE ALQUILER', 'El arrendador cede la vivienda de la calle', 'Mayor por un plazo de cinco años.', 'El precio es de 950 euros al mes.'];

/** A PDF with the picture of a page of text, without the text. `turn` scans the page sideways. */
async function scan(page, { turn = false, lines = LINES } = {}) {
  const jpeg = await page.evaluate(([lines, turn]) => {
    const canvas = document.createElement('canvas'), W = 1240, H = 1754;
    [canvas.width, canvas.height] = turn ? [H, W] : [W, H];
    const c = canvas.getContext('2d');
    c.fillStyle = '#f4f1ea'; c.fillRect(0, 0, canvas.width, canvas.height);
    if (turn) { c.translate(0, W); c.rotate(-Math.PI / 2); }
    c.fillStyle = '#222'; c.font = '30px Arial, "Liberation Sans", sans-serif';
    lines.forEach((l, i) => c.fillText(l, 150, 250 + i * 50));
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
  }, [lines, turn]);
  return makePdf(async doc => {
    const sheet = doc.addPage(turn ? [842, 595] : [595, 842]), { width, height } = sheet.getSize();
    sheet.drawImage(await doc.embedJpg(Buffer.from(jpeg, 'base64')), { x: 0, y: 0, width, height });
    if (turn) sheet.setRotation(degrees(90));
  });
}
async function open(page, site, pdf) {
  await page.goto(`${site.url}#leer`);
  await page.setInputFiles('#le-inp', file('escaneo.pdf', typeof pdf === 'function' ? await pdf() : pdf));
  await expect(page.locator('#le-setup')).toBeVisible();
}
async function readText(page) {
  await page.click('#le-read');
  await expect(page.locator('#le-result')).toBeVisible({ timeout: 45_000 });
  return page.locator('#le-text').inputValue();
}

test('lee un escaneo y guarda el PDF con su texto, que se ve igual', async ({ page, site }) => {
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (/Content Security Policy/i.test(m.text())) problems.push(m.text()); });
  let pdf;
  await open(page, site, async () => (pdf = await scan(page)));
  await expect(page.locator('#le-note')).toContainText('La primera vez se descarga');
  const text = await readText(page);
  expect(text).toContain('CONTRATO DE ALQUILER');
  expect(text).toContain('la calle Mayor por un plazo de cinco años.');
  expect(text).toContain('950 euros');

  const { bytes } = await saveWith(page, '#le-save'), [out] = await readPdf(bytes);
  expect(out.text.replace(/\s+/g, ' ')).toContain('vivienda de la calle');
  const word = out.items.find(i => i.str.startsWith('CONTRATO'));
  expect(Math.abs(word.x - 150 * 595 / 1240)).toBeLessThan(3);
  expect(Math.abs(word.y - 250 * 842 / 1754)).toBeLessThan(4);
  const area = [60, 100, 400, 100];
  expect(await ink(bytes, 1, area)).toBe(await ink(pdf, 1, area));
  expect(problems).toEqual([]);
});

test('en una página girada el texto queda sobre sus letras', async ({ page, site }) => {
  await open(page, site, () => scan(page, { turn: true }));
  expect(await readText(page)).toContain('cinco años');
  const { bytes } = await saveWith(page, '#le-save'), [out] = await readPdf(bytes), word = out.items.find(i => i.str.startsWith('CONTRATO'));
  expect(word.upright).toBe(true);
  expect(Math.abs(word.x - 150 * 595 / 1240)).toBeLessThan(3);
  expect(Math.abs(word.y - 250 * 842 / 1754)).toBeLessThan(4);
});

test('después de la primera vez lee sin conexión', async ({ page, site }) => {
  await open(page, site, () => scan(page));
  await readText(page);
  const pdf = await scan(page);
  page.on('dialog', d => d.accept());
  await page.goto(site.url);
  await expect(page.locator('#home-app')).toBeVisible();
  await site.close();
  await page.reload();
  await page.setInputFiles('#le-inp', file('otro.pdf', pdf));
  await expect(page.locator('#le-note')).not.toContainText('descarga');
  expect(await readText(page)).toContain('950 euros');
});

test('si el PDF ya tiene texto lo da sin descargar nada', async ({ page, site }) => {
  await open(page, site, await textPdf('Este documento ya tiene su propio texto', 'Y esta es la segunda pagina del documento'));
  const text = await readText(page);
  expect(text).toContain('su propio texto');
  expect(text).toContain('segunda pagina');
  await expect(page.locator('#le-save')).toBeHidden();
  expect(site.asked.filter(p => p.startsWith('reader/'))).toEqual([]);
});

test('se puede parar, y una descarga estropeada se dice y no se guarda', async ({ page, site }) => {
  const engine = [...site.files.keys()].find(p => p.includes('engine')), good = site.files.get(engine);
  await open(page, site, () => scan(page));
  await page.click('#le-read');
  await page.click('#le-stop');
  await expect(page.locator('#le-setup')).toBeVisible();
  await expect(page.locator('.toast-err')).toHaveCount(0);

  await page.evaluate(() => caches.delete('pdf-toolkit-reader'));
  site.files.set(engine, good.subarray(0, 5000));
  await page.click('#le-read');
  await expect(page.locator('.toast-err')).toContainText('incompleta');
  site.files.set(engine, good);
  expect(await readText(page)).toContain('950 euros');
});

test('cerrar el documento a mitad de lectura no da errores', async ({ page, site }) => {
  await open(page, site, () => scan(page));
  await page.click('#le-read');
  await page.waitForTimeout(150);
  await page.click('#le-close');
  await expect(page.locator('#le-start')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.locator('.toast-err')).toHaveCount(0);
  await expect(page.locator('#le-work')).toBeHidden();
  await page.setInputFiles('#le-inp', file('otro.pdf', await scan(page)));
  expect(await readText(page)).toContain('950 euros');
});

test('una página sin texto lo dice', async ({ page, site }) => {
  await open(page, site, () => scan(page, { lines: [] }));
  await page.click('#le-read');
  await expect(page.locator('#le-title')).toHaveText('No he encontrado texto', { timeout: 45_000 });
  await expect(page.locator('#le-save')).toBeHidden();
});

test('desde la página web tampoco puede conectar con otros sitios', async ({ page, site }) => {
  const reached = [], other = createServer((req, res) => { reached.push(req.url); res.end(); });
  await new Promise(done => other.listen(0, 'localhost', done));
  await page.goto(site.url);
  const result = await page.evaluate(async url => {
    new Image().src = `${url}/b`;
    navigator.sendBeacon(`${url}/c`);
    return fetch(`${url}/a`, { mode: 'no-cors' }).then(() => 'conectado', () => 'bloqueado');
  }, `http://localhost:${other.address().port}`);
  await page.waitForTimeout(500);
  other.close();
  expect(result).toBe('bloqueado');
  expect(reached).toEqual([]);
});

test('abierta como archivo explica que hace falta la página web', async ({ page }) => {
  await page.goto(INDEX);
  await page.setInputFiles('#le-inp', file('a.pdf', await textPdf('Hola')));
  await expect(page.locator('#le-note')).toContainText('desde su página web');
  await expect(page.locator('#le-read')).toBeDisabled();
});
