import { createServer } from 'node:http';
import { degrees, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { expect } from '@playwright/test';
import { file, INDEX, ink, makePdf, openInEditor, PDFDocument, readPdf, saveWith, textPdf } from './helpers.js';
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
  await page.goto(`${site.url}#copiar`);
  await page.setInputFiles('#le-inp', file('escaneo.pdf', typeof pdf === 'function' ? await pdf() : pdf));
}
async function readText(page) {
  await expect(page.locator('#le-result')).toBeVisible({ timeout: 45_000 });
  return page.locator('#le-text').inputValue();
}

test('lee un escaneo y guarda el PDF con su texto, que se ve igual', async ({ page, site }) => {
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (/Content Security Policy/i.test(m.text())) problems.push(m.text()); });
  let pdf;
  await open(page, site, async () => (pdf = await scan(page)));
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
  const pdf = await scan(page), before = site.asked.length;
  page.on('dialog', d => d.accept());
  await page.goto(site.url);
  await expect(page.locator('#home-app')).toBeVisible();
  await site.close();
  await page.reload();
  await page.setInputFiles('#le-inp', file('otro.pdf', pdf));
  expect(await readText(page)).toContain('950 euros');
  expect(site.asked.slice(before).filter(p => p.startsWith('reader/'))).toEqual([]);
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
  await page.click('#le-stop');
  await expect(page.locator('#le-setup')).toBeVisible();
  await expect(page.locator('.toast-err')).toHaveCount(0);

  await page.evaluate(() => caches.delete('pdf-toolkit-reader'));
  site.files.set(engine, good.subarray(0, 5000));
  await page.click('#le-read');
  await expect(page.locator('.toast-err')).toContainText('incompleta');
  site.files.set(engine, good);
  await page.click('#le-read');
  expect(await readText(page)).toContain('950 euros');
});

test('cerrar el documento a mitad de lectura no da errores', async ({ page, site }) => {
  await open(page, site, () => scan(page));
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

test('abierta como archivo copia el texto, y explica que un escaneo necesita la página web', async ({ page }) => {
  await page.goto(INDEX);
  const pdf = await scan(page);
  await page.setInputFiles('#le-inp', file('a.pdf', await textPdf('Hola, este es un documento con su texto')));
  expect(await readText(page)).toContain('Hola');
  await page.setInputFiles('#le-inp', file('b.pdf', pdf));
  await expect(page.locator('#le-note')).toContainText('desde su página web');
  await expect(page.locator('#le-read')).toBeHidden();
  await page.setInputFiles('#ed-inp', file('b.pdf', pdf));
  await page.click('[data-tool=fix].tool-btn');
  await expect(page.locator('#ed-hint')).toContainText('desde su página web');
});

test.describe('Corregir en un escaneo', () => {
  const CUT = [60, 105, 400, 66]; // what is above the text that changes, in points
  async function change(page, site, pdf, text, from, to) {
    await page.goto(site.url);
    await openInEditor(page, file('escaneo.pdf', typeof pdf === 'function' ? await pdf() : pdf));
    await page.click('[data-tool=fix].tool-btn');
    await fixText(page, text, from, to);
  }
  async function fixText(page, text, from, to) {
    await page.locator('.line').and(page.getByRole('button', { name: text })).click({ timeout: 45_000 });
    const area = page.locator('.line-input');
    await area.fill((await area.inputValue()).replace(from, to));
    await page.keyboard.press('Enter');
    await expect(page.locator('.editor-canvas-wrap.busy')).toHaveCount(0);
  }
  /** What can be read in the saved file, as a picture. */
  async function readBack(page, site, bytes) {
    await page.goto('about:blank');
    await open(page, site, bytes);
    return (await readText(page)).replace(/\s+/g, ' ');
  }
  test.beforeEach(({ page }) => { page.on('dialog', d => d.accept()); });

  test('cambia el importe sin tocar lo demás', async ({ page, site }) => {
    const problems = [];
    page.on('pageerror', e => problems.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) problems.push(m.text()); });
    let pdf;
    await change(page, site, async () => (pdf = await scan(page)), /^Cambiar: El precio/, '950', '1.275');
    const { bytes } = await saveWith(page, '#ed-save'), [out] = await readPdf(bytes);
    expect(out.text).toBe('1.275');
    expect(await ink(bytes, 1, CUT)).toBe(await ink(pdf, 1, CUT));
    const text = await readBack(page, site, bytes);
    expect(text).toContain('El precio es de 1.275 euros al mes');
    expect(text).not.toContain('950');
    expect(problems).toEqual([]);
  });

  test('el texto pasa a la línea siguiente y las palabras que se mueven siguen siendo las de la imagen', async ({ page, site }) => {
    await change(page, site, () => scan(page), /^Cambiar: El arrendador/, 'la vivienda', 'la vivienda y el garaje');
    const { bytes } = await saveWith(page, '#ed-save'), [out] = await readPdf(bytes);
    expect(out.text.replace(/\s+/g, ' ')).toBe('y el garaje');
    expect(await readBack(page, site, bytes)).toContain('El arrendador cede la vivienda y el garaje de la calle Mayor por un plazo de cinco años.');
  });

  test('en una página girada', async ({ page, site }) => {
    await change(page, site, () => scan(page, { turn: true }), /^Cambiar: El precio/, '950', '800');
    const { bytes } = await saveWith(page, '#ed-save'), [out] = await readPdf(bytes);
    expect(out.items[0].upright).toBe(true);
    expect(await readBack(page, site, bytes)).toContain('El precio es de 800 euros al mes');
  });

  test('un escaneo de lado se lee y se corrige sin tener que girarlo', async ({ page, site }) => {
    const sideways = async () => {
      const doc = await PDFDocument.load(await scan(page, { turn: true }));
      doc.getPage(0).setRotation(degrees(0));
      return doc.save();
    };
    await change(page, site, sideways, /^Cambiar: El precio/, '950', '640');
    const { bytes } = await saveWith(page, '#ed-save');
    expect(await readBack(page, site, bytes)).toContain('El precio es de 640 euros al mes');
  });

  test('deshacer lo deja como estaba, y dos cambios se guardan juntos', async ({ page, site }) => {
    await change(page, site, () => scan(page), /^Cambiar: CONTRATO/, 'ALQUILER', 'VENTA');
    const pixels = () => page.locator('#ed-cv').evaluate(c => c.toDataURL()), changed = await pixels();
    await page.click('#ed-undo');
    await expect(page.locator('.editor-canvas-wrap.busy')).toHaveCount(0);
    expect(await pixels()).not.toBe(changed);
    await page.click('#ed-redo');
    await expect(page.locator('.editor-canvas-wrap.busy')).toHaveCount(0);
    expect(await pixels()).toBe(changed);
    await fixText(page, /^Cambiar: El precio/, '950', '700');
    const { bytes } = await saveWith(page, '#ed-save'), [out] = await readPdf(bytes);
    expect(out.text).toContain('VENTA');
    expect(out.text).toContain('700');
  });

  test('un PDF que no dice qué letras usa se corrige igual', async ({ page, site }) => {
    const pdf = await makePdf(async doc => {
      const sheet = doc.addPage([595, 842]), font = await doc.embedFont(StandardFonts.Helvetica);
      LINES.forEach((l, i) => sheet.drawText(l, { x: 72, y: 722 - i * 24, size: 14, font }));
      await doc.flush();
      doc.context.lookup(font.ref).set(PDFName.of('ToUnicode'), doc.context.register(doc.context.flateStream(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def 1 begincodespacerange <00> <ff> endcodespacerange 1 beginbfrange <20> <ff> <e020> endbfrange endcmap end end`)));
    });
    await change(page, site, pdf, /^Cambiar: El precio/, '950', '825');
    const { bytes } = await saveWith(page, '#ed-save');
    expect(await readBack(page, site, bytes)).toContain('El precio es de 825 euros al mes');
  });
});
