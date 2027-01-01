import { readFileSync } from 'node:fs';
import fontkit from '@cantoo/fontkit';
import { degrees, PDFName } from '@cantoo/pdf-lib';
import { cover, expect, file, hex, ink, makePdf, openInEditor, PDFDocument, rawContents, readPdf, saveWith, StandardFonts, test, textPdf, write } from './helpers.js';

const SAVE = '#ed-save';
const near = (a, b, by = 1) => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThan(by);
const line = (app, text) => app.getByRole('button', { name: `Cambiar: ${text}`, exact: true });
const ready = app => expect(app.locator('.editor-canvas-wrap.busy')).toHaveCount(0);
const fix = async (app, from, to) => {
  await app.click('[data-tool=fix].tool-btn');
  await line(app, from).click();
  await app.locator('.line-input').fill(to);
  await app.keyboard.press('Enter');
  await ready(app);
};
const textOf = page => page.items.map(i => i.str).join('').replace(/\s+/g, ' ');
const find = (page, text) => page.items.find(i => i.str.includes(text));
/** A page written by hand: `content` uses the fonts /F1 (Helvetica) and /F2 (Helvetica-Bold). */
const rawPdf = (content, more = () => {}) => makePdf(async d => {
  const page = d.addPage([600, 800]);
  const fonts = { F1: (await d.embedFont(StandardFonts.Helvetica)).ref, F2: (await d.embedFont(StandardFonts.HelveticaBold)).ref };
  page.node.set(PDFName.of('Resources'), d.context.obj({ Font: fonts }));
  page.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(content)));
  await more(d, page, fonts);
});

test('cambia una palabra, recoloca lo que sigue y borra la antigua del archivo', async ({ app }) => {
  const pdf = await rawPdf('BT /F1 20 Tf 100 700 Td (Total: 100 euros) Tj 0 -40 Td (Otra linea) Tj ET');
  const before = (await readPdf(pdf))[0];
  await openInEditor(app, file('a.pdf', pdf));
  await fix(app, 'Total: 100 euros', 'Total: 25000 euros');
  const { bytes } = await saveWith(app, SAVE), [page] = await readPdf(bytes);
  expect(textOf(page)).toBe('Total: 25000 eurosOtra linea');
  near(find(page, 'Otra linea').x, 100);
  near(find(page, 'Otra linea').y, find(before, 'Otra linea').y, 0.1);
  expect(await rawContents(bytes)).not.toMatch(/Total: 100/);
});

test('usa la misma letra del documento si tiene lo necesario, y si no una parecida avisando', async ({ app }) => {
  const pdf = await makePdf(async d => {
    d.registerFontkit(fontkit);
    const font = await d.embedFont(readFileSync(new URL('../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', import.meta.url)), { subset: true });
    d.addPage([600, 800]).drawText('Año 2019', { x: 100, y: 700, size: 20, font });
    d.addPage([600, 800]).drawText('Página 345', { x: 100, y: 700, size: 20, font });
  });
  await openInEditor(app, file('a.pdf', pdf));
  // The 3 only appears on page 2.
  await fix(app, 'Año 2019', 'Año 2013');
  await expect(app.locator('.toast')).toHaveCount(0);
  let { bytes } = await saveWith(app, SAVE);
  expect(textOf((await readPdf(bytes))[0])).toBe('Año 2013');
  expect(await rawContents(bytes)).not.toContain('/BaseFont /Helvetica');
  await fix(app, 'Año 2013', 'Mes 2013');
  await expect(app.locator('.toast').last()).toContainText('letra parecida');
  ({ bytes } = await saveWith(app, SAVE));
  expect(textOf((await readPdf(bytes))[0])).toBe('Mes 2013');
});

test('no mueve nada más, se escriba como se escriba el texto', async ({ app }) => {
  // Kerning, spacing, scaling, next-line operators, two fonts in a line and a space made by position.
  const pdf = await rawPdf(`BT /F1 14 Tf 18 TL 60 700 Td 1 Tc 2 Tw 90 Tz [(Ho) 60 (la a) -40 ( todos)] TJ (segunda) ' 3 1 (tercera linea) " T* (cuarta) Tj
    0 Tc 0 Tw 100 Tz 0 -30 Td /F2 14 Tf (Nombre:) Tj /F1 14 Tf ( Ana) Tj 90 0 Td (Ruiz) Tj 200 0 Td (otra columna) Tj ET
    q 1 0 0 -1 0 800 cm BT /F1 12 Tf 1 0 0 -1 60 500 Tm (al reves) Tj ET Q`);
  const places = async bytes => (await readPdf(bytes))[0].items.map(i => [i.str.trim(), Math.round(i.x * 5) / 5, Math.round(i.y * 5) / 5]);
  const before = await places(pdf);
  await openInEditor(app, file('a.pdf', pdf));
  for (const [from, to] of [['Hola a todos', 'Hola a todas'], ['segunda', 'seguida'], ['tercera linea', 'tercera lineas'], ['Nombre: Ana Ruiz', 'Nombre: Eva Ruiz'], ['al reves', 'al derecho']]) await fix(app, from, to);
  const { bytes } = await saveWith(app, SAVE), [page] = await readPdf(bytes), after = await places(bytes);
  for (const text of ['Hola a todas', 'seguida', 'tercera lineas', 'cuarta', 'al derecho', 'otra columna']) expect(textOf(page)).toContain(text);
  for (const text of ['cuarta', 'otra columna']) expect(after.find(a => a[0] === text)).toEqual(before.find(b => b[0] === text));
  expect(textOf(page).replaceAll(' ', '')).toContain('Nombre:EvaRuiz');
  // "Nombre:" keeps its bold font.
  expect(await rawContents(bytes)).toMatch(/\/F2 14 Tf/);
});

test('una línea que crece se ajusta a su columna, y avisa si no cabe', async ({ app }) => {
  const pdf = await rawPdf('BT /F1 12 Tf 60 700 Td (Columna de la izquierda) Tj 150 0 Td (Columna derecha) Tj -150 -16 Td (Abajo) Tj ET');
  await openInEditor(app, file('a.pdf', pdf));
  await fix(app, 'Columna de la izquierda', 'Columna de la izquierda ya');
  const box = async name => (await line(app, name).boundingBox());
  let left = await box('Columna de la izquierda ya'), right = await box('Columna derecha');
  expect(left.x + left.width).toBeLessThan(right.x);
  await expect(app.locator('.toast')).toHaveCount(0);
  await fix(app, 'Columna de la izquierda ya', 'Columna de la izquierda demasiado larga para caber');
  await expect(app.locator('.toast-err')).toContainText('no cabe en su hueco');
});

test('un bloque compartido por dos páginas solo cambia en la corregida', async ({ app }) => {
  const pdf = await rawPdf('/X0 Do', async (d, page, fonts) => {
    const form = d.context.flateStream('BT /F1 16 Tf 50 50 Td (Cabecera comun) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 100], Matrix: [1, 0, 0, 1, 50, 600], Resources: { Font: fonts } });
    const resources = d.context.obj({ XObject: { X0: d.context.register(form) } }), other = d.addPage([600, 800]);
    for (const p of [page, other]) { p.node.set(PDFName.of('Resources'), resources); p.node.set(PDFName.of('Contents'), page.node.get(PDFName.of('Contents'))); }
  });
  await openInEditor(app, file('a.pdf', pdf));
  await fix(app, 'Cabecera comun', 'Cabecera nueva');
  const pages = await readPdf((await saveWith(app, SAVE)).bytes);
  expect(pages.map(textOf)).toEqual(['Cabecera nueva', 'Cabecera comun']);
});

test('quita también la copia oculta del texto', async ({ app }) => {
  const pdf = await rawPdf('/Span <</MCID 0 /ActualText (SECRETO)>> BDC BT /F1 16 Tf 100 700 Td (SECRETO) Tj ET EMC');
  await openInEditor(app, file('a.pdf', pdf));
  await fix(app, 'SECRETO', 'PUBLICO');
  const raw = await rawContents((await saveWith(app, SAVE)).bytes);
  expect(raw).not.toMatch(/SECRETO|53454352/i);
  expect(raw).toContain('/MCID 0');
});

for (const turn of [90, 180, 270]) {
  test(`página girada ${turn}°: se corrige el texto que se lee derecho`, async ({ app }) => {
    const pdf = await makePdf(async d => {
      const page = d.addPage([600, 800]), at = { 90: [300, 300], 180: [400, 400], 270: [300, 500] }[turn];
      page.setRotation(degrees(turn));
      page.drawText('HOLA', { x: at[0], y: at[1], size: 20, rotate: degrees(turn) });
    });
    const [{ items: [before] }] = await readPdf(pdf);
    await openInEditor(app, file('a.pdf', pdf));
    await fix(app, 'HOLA', 'HOLAS');
    const [{ items }] = await readPdf((await saveWith(app, SAVE)).bytes);
    expect(items.map(i => i.str).join('')).toBe('HOLAS');
    near(items[0].x, before.x); near(items[0].y, before.y);
  });
}

test('deshacer, rehacer, vaciar y volver al texto original', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('UNO')));
  const pixels = () => app.locator('#ed-cv').evaluate(c => c.toDataURL());
  const original = await pixels();
  await fix(app, 'UNO', 'DOS');
  expect(await pixels()).not.toBe(original);
  await app.click('#ed-undo');
  await ready(app);
  await expect(line(app, 'UNO')).toBeVisible();
  expect(await pixels()).toBe(original);
  await app.click('#ed-redo');
  await ready(app);
  await expect(line(app, 'DOS')).toBeVisible();
  await fix(app, 'DOS', '');
  const { bytes } = await saveWith(app, SAVE);
  expect((await readPdf(bytes))[0].text).toBe('');
  await fix(app, '(eliminado)', 'UNO');
  expect(await pixels()).toBe(original);
});

test('Escape deja el texto como estaba', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('UNO')));
  await app.click('[data-tool=fix].tool-btn');
  await line(app, 'UNO').click();
  await app.keyboard.type('OTRO');
  await app.keyboard.press('Escape');
  await expect(line(app, 'UNO')).toBeVisible();
  await expect(app.locator('#ed-undo')).toBeDisabled();
});

test('guardar sin terminar de escribir incluye el cambio', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('UNO')));
  await app.click('[data-tool=fix].tool-btn');
  await line(app, 'UNO').click();
  await app.locator('.line-input').fill('DOS');
  expect((await readPdf((await saveWith(app, SAVE)).bytes))[0].text).toBe('DOS');
});

test('se combina con tapar, escribir y rellenar formularios', async ({ app }) => {
  const pdf = await makePdf(async d => {
    const [one, two] = [d.addPage([600, 800]), d.addPage([600, 800])];
    one.drawText('SECRETO', { x: 100, y: 700, size: 20 });
    one.drawText('CORREGIBLE', { x: 100, y: 600, size: 20 });
    two.drawText('SEGUNDA', { x: 100, y: 700, size: 20 });
    d.getForm().createTextField('nombre').addToPage(two, { x: 100, y: 500, width: 200, height: 30 });
  });
  await openInEditor(app, file('a.pdf', pdf));
  await app.click('#ed-next');
  await app.getByLabel('nombre', { exact: true }).fill('Ana');
  await fix(app, 'SEGUNDA', 'TERCERA');
  await expect(app.getByLabel('nombre', { exact: true })).toHaveValue('Ana');
  await write(app, 100, 200, 'NUEVO');
  await app.click('#ed-prev');
  await fix(app, 'CORREGIBLE', 'CORREGIDO');
  await cover(app, [90, 75], [300, 115]);
  const { bytes } = await saveWith(app, SAVE), pages = await readPdf(bytes), raw = await rawContents(bytes);
  expect(pages[0].text).toBe('');
  expect(await ink(bytes, 1, [90, 75, 210, 40])).toBe(0);
  expect(await ink(bytes, 1, [95, 180, 130, 25])).toBeGreaterThan(0.05);
  expect(pages[1].text).toContain('TERCERA');
  expect(pages[1].text).toContain('NUEVO');
  for (const gone of ['SECRETO', 'CORREGIBLE', 'SEGUNDA']) expect(raw).not.toContain(hex(gone));
  expect((await PDFDocument.load(bytes)).getForm().getTextField('nombre').getText()).toBe('Ana');
});

test('una letra imposible avisa y no cambia nada', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('UNO')));
  await fix(app, 'UNO', 'UNO 😀');
  await expect(app.locator('.toast-err')).toContainText('😀');
  await expect(line(app, 'UNO')).toBeVisible();
  expect((await readPdf((await saveWith(app, SAVE)).bytes))[0].text).toBe('UNO');
});

test('un escaneo explica que no hay texto que corregir', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await makePdf(d => d.addPage([600, 800]).drawRectangle({ x: 50, y: 50, width: 100, height: 100 }))));
  await app.click('[data-tool=fix].tool-btn');
  await expect(app.locator('#ed-hint')).toContainText('abre la app desde su página web');
});

test('una línea sola aprovecha el margen antes de estrecharse', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('CORTA')));
  const pixelsPerPoint = await app.locator('#ed-cv').evaluate(c => parseFloat(c.style.width) / 600);
  await fix(app, 'CORTA', 'CORTA CORTA CORTA');
  const { width } = await line(app, 'CORTA CORTA CORTA').boundingBox();
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  near(width / pixelsPerPoint, [...'CORTA CORTA CORTA'].reduce((sum, c) => sum + font.widthOfTextAtSize(c, 20), 0), 2);
});

test('con una letra parecida, lo que sigue queda justo detrás', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await rawPdf('BT /F1 20 Tf 100 700 Td (con fin) Tj ET')));
  await fix(app, 'con fin', 'AVAVAVAVAV fin');
  const raw = await rawContents((await saveWith(app, SAVE)).bytes);
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const expected = 100 + [...'AVAVAVAVAV'].reduce((sum, c) => sum + font.widthOfTextAtSize(c, 20), 0);
  // Where the piece " fin", which was already there, starts now.
  near(Number(raw.match(/1 0 0 1 (\S+) 700 Tm \[<20><66>/)[1]), expected, 0.01);
});
