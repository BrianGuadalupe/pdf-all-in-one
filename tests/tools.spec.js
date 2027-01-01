import JSZip from 'jszip';
import { degrees } from '@cantoo/pdf-lib';
import { expect, file, fixture, hex, ink, makePdf, openTab, PDFDocument, rawContents, readPdf, saveWith, test, textPdf } from './helpers.js';

const toastOf = app => app.locator('.toast').last();
const texts = async bytes => (await readPdf(bytes)).map(p => p.text);
const formPdf = value => makePdf(async d => {
  const field = d.getForm().createTextField('nombre');
  field.setText(value);
  field.addToPage(d.addPage([600, 800]), { x: 50, y: 700, width: 200, height: 30 });
});
/** Page 1 links to page 2. */
const linkedPdf = () => makePdf(async d => {
  const [one, two] = [d.addPage([600, 800]), d.addPage([600, 800])];
  one.drawText('UNO', { x: 100, y: 700 });
  two.drawText('DOS', { x: 100, y: 700 });
  one.node.addAnnot(d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 100, 100], Dest: [two.ref, 'Fit'] })));
});

test.describe('organizar', () => {
  test('reordena, gira y elimina', async ({ app }) => {
    const pdf = await makePdf(d => ['A', 'B', 'C', 'D'].forEach((t, i) => {
      const p = d.addPage([600, 800]);
      p.drawText(t, { x: 100, y: 700 });
      if (i === 2) p.setRotation(degrees(270));
    }));
    await openTab(app, 'Páginas');
    await app.setInputFiles('#og-inp', file('a.pdf', pdf));
    await expect(app.locator('#og-grid li')).toHaveCount(4);
    await expect(app.locator('#og-save')).toBeDisabled();
    await app.getByRole('button', { name: 'Eliminar la página 2' }).click();
    await app.getByRole('button', { name: 'Girar la página 3' }).click();
    await app.getByRole('button', { name: 'Girar la página 1' }).click();
    await app.getByRole('button', { name: 'Adelantar la página 4' }).click();
    await app.locator('#og-grid li').nth(2).dragTo(app.locator('#og-grid li').nth(0));
    const { name, bytes } = await saveWith(app, '#og-save');
    expect(name).toBe('a_organizado.pdf');
    expect((await readPdf(bytes)).map(p => [p.text, p.rotate])).toEqual([['C', 0], ['A', 90], ['D', 0]]);
    expect(await rawContents(bytes)).not.toContain(`<${hex('B')}>`);
  });

  test('conserva los formularios de las páginas que quedan', async ({ app }) => {
    const pdf = await makePdf(async d => {
      const [a, b] = [d.addPage([600, 800]), d.addPage([600, 800])], f = d.getForm();
      for (const [n, p] of [['uno', a], ['dos', b]]) { const t = f.createTextField(n); t.setText(`valor-${n}`); t.addToPage(p, { x: 50, y: 700, width: 200, height: 30 }); }
    });
    await openTab(app, 'Páginas');
    await app.setInputFiles('#og-inp', file('a.pdf', pdf));
    await app.getByRole('button', { name: 'Eliminar la página 1' }).click();
    const { bytes } = await saveWith(app, '#og-save');
    const form = (await PDFDocument.load(bytes)).getForm();
    expect(form.getFields().map(f => f.getName())).toEqual(['dos']);
    expect(await rawContents(bytes)).not.toContain('valor-uno');
  });

  test('restablecer vuelve al principio', async ({ app }) => {
    await openTab(app, 'Páginas');
    await app.setInputFiles('#og-inp', file('a.pdf', await textPdf('A', 'B')));
    await app.getByRole('button', { name: 'Eliminar la página 1' }).click();
    await app.click('#og-reset');
    await expect(app.locator('#og-grid li')).toHaveCount(2);
    await expect(app.locator('#og-save')).toBeDisabled();
  });
});

test.describe('unir', () => {
  const add = async (app, ...files) => { await openTab(app, 'Unir'); await app.setInputFiles('#mg-inp', files); await expect(app.getByText('Leyendo…')).toHaveCount(0); };

  test('une en el orden elegido', async ({ app }) => {
    await add(app, file('a.pdf', await textPdf('A1', 'A2')), file('b.pdf', await textPdf('B1')));
    await expect(app.locator('#mg-list canvas')).toHaveCount(2);
    await app.getByRole('button', { name: 'Subir b.pdf' }).click();
    expect(await texts((await saveWith(app, '#mg-merge')).bytes)).toEqual(['B1', 'A1', 'A2']);
  });

  test('conserva a la vista lo escrito en formularios con el mismo nombre', async ({ app }) => {
    await add(app, file('a.pdf', await formPdf('ANA')), file('b.pdf', await formPdf('BEA')));
    const { bytes } = await saveWith(app, '#mg-merge');
    expect(await texts(bytes)).toEqual(['ANA', 'BEA']);
    await expect(app.locator('#saved-note')).toContainText('texto fijo');
  });

  test('los PDFs cifrados no salen en blanco', async ({ app }) => {
    await openTab(app, 'Unir');
    await app.setInputFiles('#mg-inp', [fixture('sin-clave-rc4'), fixture('clave-aes128'), fixture('sin-clave-aes256')]);
    await app.fill('#pw-input', 'abre');
    await app.keyboard.press('Enter');
    await expect(app.getByText('Leyendo…')).toHaveCount(0);
    const { bytes } = await saveWith(app, '#mg-merge');
    expect(await texts(bytes)).toEqual(['CIFRADO', 'CIFRADO', 'CIFRADO']);
    for (const n of [1, 2, 3]) expect(await ink(bytes, n, [95, 80, 110, 25])).toBeGreaterThan(0.05);
  });

  test('los enlaces entre páginas siguen funcionando y no duplican páginas', async ({ app }) => {
    await add(app, file('a.pdf', await linkedPdf()), file('b.pdf', await textPdf('B')));
    const doc = await PDFDocument.load((await saveWith(app, '#mg-merge')).bytes);
    const pages = doc.getPages(), link = doc.context.lookup(pages[0].node.Annots().get(0));
    expect([...link.entries()].find(([k]) => k.toString() === '/Dest')[1].get(0)).toBe(pages[1].ref);
    expect(doc.context.enumerateIndirectObjects().filter(([, o]) => /\/Type \/Page\b(?!s)/.test(o.toString()))).toHaveLength(3);
  });

  test('un archivo ilegible se señala y no se une', async ({ app }) => {
    await add(app, file('a.pdf', await textPdf('A')), file('roto.pdf', 'nada'));
    await expect(app.locator('.fitem.bad')).toContainText('No se puede leer');
    await app.click('#mg-merge');
    await expect(toastOf(app)).toContainText('«roto.pdf»');
  });

  test('limpiar mientras se leen los archivos no deja restos', async ({ app }) => {
    await openTab(app, 'Unir');
    const pdf = await textPdf('A');
    await app.setInputFiles('#mg-inp', Array.from({ length: 30 }, (_, i) => file(`${i}.pdf`, pdf)));
    await app.click('#mg-clear');
    await app.waitForTimeout(800);
    await expect(app.locator('#mg-list li')).toHaveCount(0);
  });
});

test.describe('dividir', () => {
  const load = async (app, pdf) => { await openTab(app, 'Separar'); await app.setInputFiles('#sp-inp', pdf); await expect(app.locator('#sp-work')).toBeVisible(); };

  test('extrae las páginas elegidas viendo sus miniaturas', async ({ app }) => {
    await load(app, file('a.pdf', await textPdf('A', 'B', 'C', 'D')));
    await expect(app.locator('#sp-grid canvas[data-ready]')).toHaveCount(4);
    await app.getByRole('button', { name: 'Página 2' }).click();
    await app.getByRole('button', { name: 'Página 4' }).click({ modifiers: ['Shift'] });
    await app.getByRole('button', { name: 'Página 3' }).click();
    const { bytes } = await saveWith(app, '#sp-split');
    expect(await texts(bytes)).toEqual(['B', 'D']);
    expect(await rawContents(bytes)).not.toContain(`<${hex('A')}>`);
  });

  test('un enlace no arrastra la página excluida', async ({ app }) => {
    await load(app, file('a.pdf', await linkedPdf()));
    await app.getByRole('button', { name: 'Página 1' }).click();
    expect(await rawContents((await saveWith(app, '#sp-split')).bytes)).not.toContain(hex('DOS'));
    await app.click('[data-mode=each]');
    const zip = await JSZip.loadAsync((await saveWith(app, '#sp-split')).bytes);
    expect(Object.keys(zip.files)).toEqual(['a_pag1.pdf', 'a_pag2.pdf']);
    const first = await zip.file('a_pag1.pdf').async('nodebuffer');
    expect(await texts(first)).toEqual(['UNO']);
    expect(await rawContents(first)).not.toContain(hex('DOS'));
  });

  test('rechaza rangos vacíos o imposibles y acepta los válidos', async ({ app }) => {
    await load(app, file('a.pdf', await textPdf('A', 'B', 'C')));
    await app.click('[data-mode=range]');
    for (const [from, to] of [['', '2'], ['3', '2'], ['1', '9'], ['1.5', '2']]) {
      await app.fill('#sp-from', from);
      await app.fill('#sp-to', to);
      await app.click('#sp-split');
      await expect(toastOf(app)).toContainText('Ese tramo no existe');
      await app.locator('.toast').evaluateAll(all => all.forEach(t => t.remove()));
    }
    await app.fill('#sp-from', '2');
    await app.fill('#sp-to', '3');
    expect(await texts((await saveWith(app, '#sp-split')).bytes)).toEqual(['B', 'C']);
  });

  test('divide un PDF cifrado', async ({ app }) => {
    await load(app, fixture('sin-clave-aes256'));
    await app.click('[data-mode=each]');
    const zip = await JSZip.loadAsync((await saveWith(app, '#sp-split')).bytes);
    expect(await texts(await zip.file('sin-clave-aes256_pag1.pdf').async('nodebuffer'))).toEqual(['CIFRADO']);
  });
});

test.describe('renombrar', () => {
  test('numera los nombres repetidos en vez de perder archivos', async ({ app }) => {
    await openTab(app, 'Renombrar');
    await app.setInputFiles('#rn-inp', [file('a.pdf', await textPdf('A')), file('b.pdf', await textPdf('B')), file('c.pdf', await textPdf('C')), file('d.pdf', await textPdf('D'))]);
    const inputs = app.locator('#rn-list input');
    await inputs.nth(0).fill('factura');
    await inputs.nth(1).fill('Factura');
    await inputs.nth(2).fill('factura (1)');
    await inputs.nth(3).fill('2024/enero: x');
    const zip = await JSZip.loadAsync((await saveWith(app, '#rn-save')).bytes);
    expect(Object.keys(zip.files)).toEqual(['factura.pdf', 'Factura (2).pdf', 'factura (1).pdf', '2024_enero_ x.pdf']);
  });

  test('un nombre de archivo no puede inyectar código', async ({ app }) => {
    await openTab(app, 'Renombrar');
    const name = 'a" autofocus onfocus="window.PWN=1" x="<img src=x onerror=window.PWN=1>';
    await app.setInputFiles('#rn-inp', file(`${name}.pdf`, await textPdf('A')));
    await expect(app.locator('#rn-list input')).toHaveValue(name);
    await app.locator('#rn-list input').focus();
    expect(await app.evaluate(() => window.PWN)).toBeUndefined();
  });
});

test('la política de seguridad bloquea cualquier conexión', async ({ page }) => {
  await page.goto(new URL('../index.html', import.meta.url).href);
  const reached = [];
  await page.route(/^https?:/, r => { reached.push(r.request().url()); return r.abort(); });
  const result = await page.evaluate(async () => {
    const tries = [fetch('https://example.com/a').catch(() => 'bloqueado')];
    new Image().src = 'https://example.com/b';
    navigator.sendBeacon('https://example.com/c');
    return Promise.all(tries);
  });
  expect(result).toEqual(['bloqueado']);
  expect(reached).toEqual([]);
});

test('soltar un archivo fuera del recuadro también lo abre', async ({ app }) => {
  const bytes = [...await textPdf('A')];
  const data = await app.evaluateHandle(b => { const t = new DataTransfer(); t.items.add(new File([new Uint8Array(b)], 'a.pdf', { type: 'application/pdf' })); return t; }, bytes);
  await openTab(app, 'Editar');
  await app.dispatchEvent('header', 'drop', { dataTransfer: data });
  await expect(app.locator('#ed-filename')).toHaveText('a.pdf');
});
