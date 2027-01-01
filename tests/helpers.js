import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

export { expect, PDFDocument, StandardFonts };

const fromRoot = p => fileURLToPath(new URL(`../${p}`, import.meta.url));
export const INDEX = new URL('../index.html', import.meta.url).href;

/** Opens the built app from disk and fails the test on any page error, CSP violation or network request. */
export const test = base.extend({
  app: async ({ page }, use) => {
    const problems = [], requests = [];
    page.on('pageerror', e => problems.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) problems.push(m.text()); });
    page.on('request', r => { if (/^(https?|wss?):/.test(r.url())) requests.push(r.url()); });
    await page.goto(INDEX);
    await use(page);
    expect(problems).toEqual([]);
    expect(requests).toEqual([]);
  },
});

export const file = (name, bytes) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
export const fixture = name => file(`${name}.pdf`, readFileSync(fromRoot(`tests/fixtures/${name}.pdf`)));

export async function makePdf(build) {
  const doc = await PDFDocument.create();
  await build(doc);
  return doc.save();
}
/** One 600×800 page per text, written at x=100, y=700 (about 85–100 pt from the top). */
export const textPdf = (...texts) => makePdf(async doc => {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const t of texts) doc.addPage([600, 800]).drawText(t, { x: 100, y: 700, size: 20, font });
});

export const openTab = (page, name) => page.getByRole('navigation').getByRole('button', { name }).click();

export async function openInEditor(page, pdf) {
  await page.setInputFiles('#ed-inp', pdf);
  await expect(page.locator('#ed-work')).toBeVisible();
  await expect(page.locator('#ed-cv')).toHaveAttribute('style', /width/);
}

export async function saveWith(page, selector) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
}

/** Points on the page (from the top left corner) to screen coordinates. */
export async function onPage(page, x, y) {
  const layer = page.locator('#ed-layer'), box = await layer.boundingBox();
  const width = Number(await page.evaluate(() => document.querySelector('#ed-cv').style.width.replace('px', '')));
  const scale = width / (await page.evaluate(() => Number(document.querySelector('#ed-layer').dataset.width)));
  return [box.x + x * scale, box.y + y * scale];
}

export async function drag(page, from, to) {
  await page.mouse.move(...await onPage(page, ...from));
  await page.mouse.down();
  await page.mouse.move(...await onPage(page, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2));
  await page.mouse.move(...await onPage(page, ...to));
  await page.mouse.up();
}

export async function cover(page, from, to, text = '') {
  await page.click('[data-tool=cover].tool-btn');
  await drag(page, from, to);
  if (!text) return;
  await page.click('#ed-edit');
  await page.locator('.edit-box textarea').fill(text);
  await page.keyboard.press('Enter');
}

export async function write(page, x, y, text) {
  await page.click('[data-tool=text].tool-btn');
  await page.mouse.click(...await onPage(page, x, y));
  await page.locator('.edit-box textarea').fill(text);
  await page.keyboard.press('Enter');
}

const open = (bytes, password) => pdfjs.getDocument({ data: new Uint8Array(bytes), password, verbosity: 0, standardFontDataUrl: fromRoot('node_modules/pdfjs-dist/standard_fonts/') }).promise;

/** Text of every page, with its position as seen on screen. */
export async function readPdf(bytes, password) {
  const doc = await open(bytes, password), pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), view = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    pages.push({
      width: view.width, height: view.height, rotate: page.rotate,
      text: items.map(i => i.str).join(' ').trim(),
      items: items.filter(i => i.str.trim()).map(i => {
        const [x, y] = view.convertToViewportPoint(i.transform[4], i.transform[5]);
        const [x2, y2] = view.convertToViewportPoint(i.transform[4] + i.transform[0], i.transform[5] + i.transform[1]);
        return { str: i.str, x, y, width: i.width, font: i.fontName, upright: x2 - x > 0 && Math.abs(y2 - y) < 0.01 };
      }),
    });
  }
  return pages;
}

/** Share of dark pixels in a rectangle of a page, in points from the top left corner. */
export async function ink(bytes, pageNumber, [x, y, w, h]) {
  const { createCanvas } = await import('@napi-rs/canvas');
  const page = await (await open(bytes)).getPage(pageNumber), viewport = page.getViewport({ scale: 2 });
  const canvas = createCanvas(viewport.width, viewport.height);
  await page.render({ canvas, viewport }).promise;
  const { data } = canvas.getContext('2d').getImageData(x * 2, y * 2, w * 2, h * 2);
  let dark = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 384) dark++;
  return dark / (data.length / 4);
}

/** Everything stored in the file, decompressed, to check that something is really gone. */
export async function rawContents(bytes) {
  const { PDFRawStream, decodePDFRawStream } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.load(bytes);
  return doc.context.enumerateIndirectObjects().map(([, o]) => {
    if (!(o instanceof PDFRawStream)) return o.toString();
    try { return Buffer.from(decodePDFRawStream(o).decode()).toString('latin1'); } catch { return o.dict.toString(); }
  }).join('\n');
}
/** pdf-lib writes text as hexadecimal. */
export const hex = s => Buffer.from(s, 'latin1').toString('hex').toUpperCase();
