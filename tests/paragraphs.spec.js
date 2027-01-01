import { PDFName } from '@cantoo/pdf-lib';
import { expect, file, makePdf, openInEditor, PDFDocument, rawContents, readPdf, saveWith, StandardFonts, test } from './helpers.js';

const SAVE = '#ed-save';
const units = app => app.locator('.line').evaluateAll(all => all.map(e => e.ariaLabel.replace('Cambiar: ', '')));
const unit = (app, text) => app.locator('.line').and(app.getByRole('button', { name: text }));
async function change(app, text, from, to) {
  await app.click('[data-tool=fix].tool-btn');
  await unit(app, text).click();
  const area = app.locator('.line-input');
  await area.fill((await area.inputValue()).replace(from, to));
  await app.keyboard.press('Enter');
  await expect(app.locator('.editor-canvas-wrap.busy')).toHaveCount(0);
}
/** The lines of a page: text, left and right ends and height. */
function rows(page) {
  const out = [];
  for (const i of page.items.filter(i => i.str.trim()).sort((a, b) => (Math.abs(a.y - b.y) > 2 ? a.y - b.y : a.x - b.x))) {
    const row = out.find(r => Math.abs(r.y - i.y) < 2);
    if (row) { row.text += ` ${i.str.trim()}`; row.end = i.x + i.width; } else out.push({ text: i.str.trim(), x: i.x, y: i.y, end: i.x + i.width });
  }
  return out.map(r => ({ ...r, text: r.text.replace(/\s+/g, ' ') }));
}
const saved = async app => { const { bytes } = await saveWith(app, SAVE); return { bytes, rows: rows((await readPdf(bytes))[0]) }; };
const raw = content => makePdf(async d => {
  const page = d.addPage([600, 800]), fonts = { F1: (await d.embedFont(StandardFonts.Helvetica)).ref, F2: (await d.embedFont(StandardFonts.HelveticaBold)).ref };
  page.node.set(PDFName.of('Resources'), d.context.obj({ Font: fonts }));
  page.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(content)));
});
const LEFT = 'BT /F1 12 Tf 15 TL 60 700 Td (El arrendador cede al arrendatario la vivienda situada en) Tj T* (la calle Mayor, por un plazo de cinco anos a contar desde) Tj T* (la fecha de la firma del presente contrato.) Tj 0 -40 Td (Otro parrafo que no se toca.) Tj ET';

test('el texto pasa a la línea siguiente y lo demás no se mueve', async ({ app }) => {
  const pdf = await raw(LEFT), before = rows((await readPdf(pdf))[0]);
  await openInEditor(app, file('a.pdf', pdf));
  await change(app, /^Cambiar: El arrendador/, 'la vivienda', 'la gran vivienda');
  const { bytes, rows: after } = await saved(app);
  expect(after.slice(0, 3).map(r => r.text).join(' ')).toBe('El arrendador cede al arrendatario la gran vivienda situada en la calle Mayor, por un plazo de cinco anos a contar desde la fecha de la firma del presente contrato.');
  expect(after.map(r => Math.round(r.y))).toEqual(before.map(r => Math.round(r.y)));
  const edge = Math.max(...before.map(r => r.end));
  for (const r of after) { expect(r.end).toBeLessThan(edge + 1); expect(Math.abs(r.x - 60)).toBeLessThan(0.1); }
  expect(after.at(-1)).toEqual(before.at(-1));
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
});

test('solo cambian las líneas necesarias', async ({ app }) => {
  const pdf = await raw(LEFT), before = rows((await readPdf(pdf))[0]);
  await openInEditor(app, file('a.pdf', pdf));
  await change(app, /^Cambiar: El arrendador/, 'presente', 'actual');
  const after = (await saved(app)).rows;
  expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
  expect(after[2].text).toBe('la fecha de la firma del actual contrato.');
});

test('añade una línea si hay sitio y quita la que sobra', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await raw(LEFT)));
  await change(app, /^Cambiar: El arrendador/, 'contrato.', 'contrato, con todos sus muebles y enseres.');
  let after = (await saved(app)).rows;
  expect(after).toHaveLength(5);
  expect(after[3].y - after[2].y).toBeCloseTo(15, 1);
  await expect(app.locator('.toast-err')).toHaveCount(0);
  await change(app, /^Cambiar: El arrendador/, /, por un plazo.*$/, '.');
  after = (await saved(app)).rows;
  expect(after.map(r => r.text)).toEqual(['El arrendador cede al arrendatario la vivienda situada en', 'la calle Mayor.', 'Otro parrafo que no se toca.']);
});

test('si no cabe se aprieta un poco, y si aun así no cabe avisa', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await raw(LEFT)));
  await change(app, /^Cambiar: El arrendador/, 'vivienda', 'vivienda amplia, luminosa, exterior y muy bien comunicada, con ascensor, garaje, piscina, jardin, trastero, terraza y vistas al mar, todo ello en perfecto estado de uso y conservacion,');
  await expect(app.locator('.toast-err')).toContainText('no cabe en su hueco');
});

test('conserva la negrita y los cambios separados no tocan lo de en medio', async ({ app }) => {
  const pdf = await raw('BT /F1 12 Tf 15 TL 60 700 Td (El precio del alquiler sera de ) Tj /F2 12 Tf (900 euros) Tj /F1 12 Tf ( al mes, que se) Tj 0 -15 Td (pagaran por adelantado los cinco primeros dias de cada) Tj T* (mes natural.) Tj ET');
  await openInEditor(app, file('a.pdf', pdf));
  await change(app, /^Cambiar: El precio/, /^(.*)precio(.*)900(.*)natural/, '$1importe mensual$2950$3siguiente');
  const { bytes, rows: after } = await saved(app), [page] = await readPdf(bytes);
  expect(after.map(r => r.text).join(' ')).toBe('El importe mensual del alquiler sera de 950 euros al mes, que se pagaran por adelantado los cinco primeros dias de cada mes siguiente.');
  const bold = page.items.filter(i => /950|euros/.test(i.str)).map(i => i.font), plain = page.items.find(i => i.str.includes('importe')).font;
  expect(new Set(bold).size).toBe(1);
  expect(bold[0]).not.toBe(plain);
});

test('un párrafo justificado sigue justificado, y los guiones de corte se recolocan', async ({ app }) => {
  const words = [['Las partes acuerdan que el plazo de', 0], ['vigencia del contrato es improrroga-', 0], ['ble, salvo pacto escrito entre ambas', 0], ['partes firmado antes de vencer.', null]];
  const pdf = await makePdf(async d => {
    const font = await d.embedFont(StandardFonts.Helvetica), page = d.addPage([600, 800]);
    page.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: font.ref } }));
    const content = words.map(([t, full], i) => `BT /F1 12 Tf ${full === null ? 0 : ((220 - font.widthOfTextAtSize(t, 12)) / (t.split(' ').length - 1)).toFixed(4)} Tw 1 0 0 1 60 ${700 - i * 15} Tm (${t}) Tj ET`).join('\n');
    page.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(content)));
  });
  await openInEditor(app, file('a.pdf', pdf));
  await app.click('[data-tool=fix].tool-btn');
  await expect.poll(() => units(app)).toEqual(['Las partes acuerdan que el plazo de vigencia del contrato es improrrogable, salvo pacto escrito entre ambas partes firmado antes de vencer.']);
  await change(app, /^Cambiar: Las partes/, 'el plazo', 'el nuevo plazo');
  const after = (await saved(app)).rows, text = after.map(r => r.text).join(' ');
  expect(text).toContain('improrrogable, salvo');
  for (const r of after.slice(0, -1)) expect(Math.abs(r.end - 280), r.text).toBeLessThan(1);
});

test('no junta celdas, listas ni párrafos distintos', async ({ app }) => {
  const pdf = await raw(`BT /F1 12 Tf 15 TL 60 760 Td (Alquiler) Tj T* (Fianza) Tj T* (Comunidad) Tj ET
    BT /F1 12 Tf 15 TL 60 690 Td (1. Una condicion que ocupa toda la linea del contrato aqui) Tj T* (2. Otra condicion que tambien ocupa toda la linea del todo) Tj ET
    BT /F1 12 Tf 15 TL 60 600 Td (Un parrafo que termina pronto en su ultima) Tj T* (linea corta.) Tj T* (Y otro que empieza justo debajo de ese mismo) Tj T* (y tambien acaba.) Tj ET`);
  await openInEditor(app, file('a.pdf', pdf));
  await app.click('[data-tool=fix].tool-btn');
  await expect.poll(() => units(app)).toEqual(['Alquiler', 'Fianza', 'Comunidad', '1. Una condicion que ocupa toda la linea del contrato aqui', '2. Otra condicion que tambien ocupa toda la linea del todo',
    'Un parrafo que termina pronto en su ultima linea corta.', 'Y otro que empieza justo debajo de ese mismo y tambien acaba.']);
});

test('dos frases sueltas, una debajo de otra, no son un párrafo', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await raw('BT /F1 12 Tf 15 TL 60 700 Td (Esta es la primera frase del documento de prueba.) Tj T* (Esta es la segunda frase del documento.) Tj ET')));
  await app.click('[data-tool=fix].tool-btn');
  await expect(app.locator('.line')).toHaveCount(2);
});

test('se puede ir línea a línea, y lo ya cambiado se mantiene', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await raw(LEFT)));
  await app.click('[data-tool=fix].tool-btn');
  await expect(app.locator('.line')).toHaveCount(2);
  await app.getByLabel('Párrafos enteros').uncheck();
  await expect(app.locator('.line')).toHaveCount(4);
  await change(app, /^Cambiar: la calle/, 'Mayor', 'Menor');
  await app.getByLabel('Párrafos enteros').check();
  await expect(app.locator('.line')).toHaveCount(4);
  await app.click('#ed-undo');
  await expect(app.locator('.line')).toHaveCount(2);
});

test('una línea sola sigue en la de abajo cuando no cabe', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await raw('BT /F1 12 Tf 60 700 Td (Una frase suelta en mitad de la hoja.) Tj ET')));
  await change(app, /^Cambiar: Una frase/, 'hoja.', 'hoja que ahora es bastante mas larga porque alguien ha querido explicar todo con mucho detalle y sin dejarse nada.');
  const after = (await saved(app)).rows;
  expect(after).toHaveLength(2);
  expect(Math.max(...after.map(r => r.end))).toBeLessThan(541);
});

test('Mayús + Intro parte el párrafo, y deshacer lo deja como estaba', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await raw(LEFT)));
  const pixels = () => app.locator('#ed-cv').evaluate(c => c.toDataURL()), original = await pixels();
  await change(app, /^Cambiar: El arrendador/, 'Mayor, ', 'Mayor,\n');
  const after = (await saved(app)).rows;
  expect(after[1].text).toBe('la calle Mayor,');
  expect(after[2].text).toMatch(/^por un plazo/);
  await app.click('#ed-undo');
  await expect(app.locator('.editor-canvas-wrap.busy')).toHaveCount(0);
  expect(await pixels()).toBe(original);
});

test('explica por qué no se puede corregir si el PDF no dice qué letras usa', async ({ app }) => {
  const pdf = await makePdf(async d => {
    const page = d.addPage([600, 800]), base = (await d.embedFont(StandardFonts.Helvetica)).ref;
    page.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: base } }));
    await d.flush();
    const names = Array.from({ length: 20 }, (_, i) => PDFName.of(`g${i + 1}`));
    d.context.lookup(base).set(PDFName.of('Encoding'), d.context.obj({ Type: 'Encoding', Differences: [1, ...names] }));
    page.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream('BT /F1 12 Tf 60 700 Td <0102030405060708090A0B0C> Tj ET')));
  });
  await openInEditor(app, file('a.pdf', pdf));
  await app.click('[data-tool=fix].tool-btn');
  await expect(app.locator('#ed-hint')).toContainText('no guarda qué letras son');
});
