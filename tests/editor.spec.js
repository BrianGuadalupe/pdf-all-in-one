import { degrees } from '@cantoo/pdf-lib';
import { cover, drag, expect, file, fixture, hex, ink, makePdf, onPage, openInEditor, openTab, PDFDocument, rawContents, readPdf, saveWith, StandardFonts, test, textPdf, write } from './helpers.js';

const SAVE = '#ed-save';
/** Some browsers round the mouse to whole pixels. */
const near = (value, expected) => expect(Math.abs(value - expected), `${value} ≈ ${expected}`).toBeLessThan(1.2);

test('tapar borra el texto del archivo y deja intactas las demás páginas', async ({ app }) => {
  await openInEditor(app, file('a & b.pdf', await textPdf('SECRETO', 'PUBLICO')));
  await expect(app.locator('#ed-filename')).toHaveText('a & b.pdf');
  await cover(app, [90, 75], [300, 115], 'NUEVO');
  const out = await saveWith(app, SAVE);
  expect(out.name).toBe('a & b_editado.pdf');
  const [first, second] = await readPdf(out.bytes);
  expect(first.text).toBe('NUEVO');
  expect(second.text).toBe('PUBLICO');
  const raw = await rawContents(out.bytes);
  expect(raw).toContain(hex('PUBLICO'));
  expect(raw).not.toContain(hex('SECRETO'));
});

test('tapar conserva el resto de la página a la vista', async ({ app }) => {
  const pdf = await makePdf(async d => {
    const p = d.addPage([600, 800]);
    p.drawText('SECRETO', { x: 100, y: 700, size: 20 });
    p.drawText('VISIBLE', { x: 100, y: 400, size: 20 });
  });
  await openInEditor(app, file('a.pdf', pdf));
  await cover(app, [90, 75], [300, 115]);
  const { bytes } = await saveWith(app, SAVE);
  expect(await ink(bytes, 1, [90, 75, 210, 40])).toBe(0);
  expect(await ink(bytes, 1, [95, 380, 100, 25])).toBeGreaterThan(0.05);
});

test('tapar también borra campos de formulario, notas e imágenes compartidas entre páginas', async ({ app }) => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const pdf = await makePdf(async d => {
    const [one, two] = [d.addPage([600, 800]), d.addPage([600, 800])];
    const field = d.getForm().createTextField('dni');
    field.setText('12345678Z');
    field.addToPage(one, { x: 100, y: 690, width: 200, height: 25 });
    const other = d.getForm().createTextField('ciudad');
    other.setText('Inca');
    other.addToPage(two, { x: 100, y: 690, width: 200, height: 25 });
    one.drawImage(await d.embedPng(png), { x: 100, y: 690, width: 50, height: 25 });
    two.node.set(one.node.get(one.node.keys()[0]) && [...one.node.keys()].find(k => k.toString() === '/Resources'), one.node.Resources());
  });
  await openInEditor(app, file('a.pdf', pdf));
  await cover(app, [90, 75], [320, 120]);
  const { bytes } = await saveWith(app, SAVE);
  expect(await rawContents(bytes)).not.toMatch(/12345678Z|3132333435363738/);
  const out = await PDFDocument.load(bytes);
  expect(out.getForm().getFields().map(f => f.getName())).toEqual(['ciudad']);
  const images = out.context.enumerateIndirectObjects().filter(([, o]) => /\/Subtype\s*\/Image/.test(o.dict?.toString() ?? ''));
  expect(images).toHaveLength(1); // only the picture of page 1
});

test('un texto propio que se tapa después también desaparece', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await write(app, 100, 300, 'ERROR');
  await cover(app, [300, 250], [90, 330]);
  const { bytes } = await saveWith(app, SAVE);
  expect((await readPdf(bytes))[0].text).toBe('');
  expect(await rawContents(bytes)).not.toContain(hex('ERROR'));
});

test('sin el borrado, tapar conserva el texto de debajo', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('SECRETO')));
  await cover(app, [90, 75], [300, 115]);
  await app.uncheck('#ed-erase');
  const { bytes } = await saveWith(app, SAVE);
  expect((await readPdf(bytes))[0].text).toBe('SECRETO');
  expect(await ink(bytes, 1, [90, 75, 210, 40])).toBe(0);
});

for (const text of ['Precio 10 €, año', 'Łódź Привет', 'línea uno\nlínea dos']) {
  test(`escribe «${text.replace('\n', '⏎')}» como texto`, async ({ app }) => {
    await openInEditor(app, file('a.pdf', await textPdf('x')));
    await write(app, 100, 300, text);
    const { bytes } = await saveWith(app, SAVE);
    expect((await readPdf(bytes))[0].text.replace(/\s+/g, ' ')).toContain(text.replace('\n', ' '));
  });
}

test('escribe emojis, chino y árabe como imagen', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await write(app, 100, 300, '✓ 😀 مرحبا');
  const { bytes } = await saveWith(app, SAVE);
  expect(await ink(bytes, 1, [95, 285, 120, 30])).toBeGreaterThan(0.01);
});

for (const [name, setup] of [
  ['normal', () => {}],
  ['girada 90°', p => p.setRotation(degrees(90))],
  ['girada 180°', p => p.setRotation(degrees(180))],
  ['girada 270°', p => p.setRotation(degrees(270))],
  ['recortada', p => p.setCropBox(100, 100, 400, 600)],
]) {
  test(`página ${name}: el texto queda donde se ve en pantalla`, async ({ app }) => {
    await openInEditor(app, file('a.pdf', await makePdf(d => setup(d.addPage([600, 800])))));
    await write(app, 150, 200, 'HOLA');
    const shown = await app.locator('.edit-text > span').boundingBox();
    const [left, top] = await onPage(app, 0, 0), [right] = await onPage(app, 100, 0), scale = (right - left) / 100;
    const check = async bytes => {
      const [{ items: [item] }] = await readPdf(bytes);
      expect(item).toMatchObject({ str: 'HOLA', upright: true });
      expect(item.x).toBeCloseTo((shown.x - left) / scale, 0);
      // The baseline is at about 79% of a 1.2 line.
      expect(Math.abs(item.y - ((shown.y - top) / scale + 0.9465 * 12))).toBeLessThan(1);
    };
    await check((await saveWith(app, SAVE)).bytes);
    // And the same once the page has been turned into a picture.
    await cover(app, [20, 40], [80, 80]);
    await check((await saveWith(app, SAVE)).bytes);
  });
}

test('rellena todos los tipos de campo y lo muestra en la página', async ({ app }) => {
  const pdf = await makePdf(async d => {
    const p = d.addPage([600, 800]), f = d.getForm();
    const text = f.createTextField('nombre'); text.setText('"><img src=x onerror=alert(1)>');
    text.addToPage(p, { x: 50, y: 700, width: 300, height: 30 });
    f.createCheckBox('acepto').addToPage(p, { x: 50, y: 600, width: 20, height: 20 });
    const drop = f.createDropdown('isla'); drop.setOptions(['Mallorca', 'Menorca']); drop.addToPage(p, { x: 50, y: 500, width: 200, height: 30 });
    const radio = f.createRadioGroup('talla');
    radio.addOptionToPage('S', p, { x: 50, y: 400, width: 20, height: 20 });
    radio.addOptionToPage('L', p, { x: 90, y: 400, width: 20, height: 20 });
  });
  await openInEditor(app, file('f.pdf', pdf));
  await expect(app.getByLabel('nombre', { exact: true })).toHaveValue('"><img src=x onerror=alert(1)>');
  const pixels = () => app.locator('#ed-cv').evaluate(c => c.toDataURL());
  const before = await pixels();
  await app.getByLabel('nombre', { exact: true }).fill('Łukasz');
  await app.getByLabel('acepto').check();
  await app.getByLabel('isla').selectOption('Menorca');
  await app.getByLabel('talla: L').check();
  await app.waitForTimeout(400);
  expect(await pixels()).not.toBe(before);
  const { bytes } = await saveWith(app, SAVE);
  const form = (await PDFDocument.load(bytes)).getForm();
  expect(form.getTextField('nombre').getText()).toBe('Łukasz');
  expect(form.getCheckBox('acepto').isChecked()).toBe(true);
  expect(form.getDropdown('isla').getSelected()).toEqual(['Menorca']);
  expect(form.getRadioGroup('talla').getSelected()).toBe('L');
  expect(await ink(bytes, 1, [50, 72, 60, 26])).toBeGreaterThan(0.01);
});

test('un emoji en un formulario avisa en vez de fallar en silencio', async ({ app }) => {
  const pdf = await makePdf(async d => d.getForm().createTextField('nombre').addToPage(d.addPage([600, 800]), { x: 50, y: 700, width: 300, height: 30 }));
  await openInEditor(app, file('f.pdf', pdf));
  await app.getByLabel('nombre', { exact: true }).fill('😀');
  await app.click(SAVE);
  await expect(app.getByRole('alert')).toContainText('«nombre»');
  await expect(app.locator(SAVE)).toBeEnabled();
});

test('mover, editar, cambiar color, deshacer y rehacer', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await write(app, 100, 300, 'UNO');
  await app.click('[data-tool=select].tool-btn');
  await drag(app, [110, 302], [310, 402]);
  await app.fill('#ed-color', '#ff0000');
  await app.locator('#ed-color').dispatchEvent('change');
  await app.locator('.edit-box').dblclick();
  await app.locator('.edit-box textarea').fill('DOS');
  await app.keyboard.press('Enter');
  let [item] = (await readPdf((await saveWith(app, SAVE)).bytes))[0].items.filter(i => i.str !== 'x');
  expect(item.str).toBe('DOS');
  near(item.x, 300);
  near(item.y, 404.2);

  await app.click('#ed-undo'); // text
  await expect(app.locator('.edit-text')).toHaveText('UNO');
  await app.click('#ed-undo'); // colour
  await app.click('#ed-undo'); // move
  [item] = (await readPdf((await saveWith(app, SAVE)).bytes))[0].items.filter(i => i.str === 'UNO');
  near(item.x, 100);
  await app.click('#ed-undo'); // creation
  await expect(app.locator('.edit-box')).toHaveCount(0);
  for (let i = 0; i < 4; i++) await app.click('#ed-redo');
  await expect(app.locator('.edit-text')).toHaveText('DOS');
});

test('se puede usar solo con el teclado', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await app.locator('#ed-layer').focus();
  await app.keyboard.press('Enter');
  await app.keyboard.type('TECLADO');
  await app.keyboard.press('Enter');
  await expect(app.locator('.edit-box')).toBeFocused();
  await app.keyboard.press('Shift+ArrowDown');
  await app.keyboard.press('ArrowRight');
  const [item] = (await readPdf((await saveWith(app, SAVE)).bytes))[0].items.filter(i => i.str === 'TECLADO');
  expect(item.x).toBeCloseTo(261, 0);
  await app.locator('.edit-box').focus();
  await app.keyboard.press('Delete');
  await expect(app.locator('.edit-box')).toHaveCount(0);
});

test('firma y añade una imagen', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await makePdf(d => d.addPage([600, 800]))));
  await app.click('#ed-sign');
  await expect(app.locator('#sig-ok')).toBeDisabled();
  const pad = await app.locator('#sig-pad').boundingBox();
  await app.mouse.move(pad.x + 40, pad.y + 40);
  await app.mouse.down();
  for (let i = 0; i < 10; i++) await app.mouse.move(pad.x + 40 + i * 20, pad.y + 40 + (i % 2) * 60);
  await app.mouse.up();
  await app.click('#sig-ok');
  await expect(app.locator('.edit-box.image')).toHaveCount(1);
  const shot = await app.screenshot();
  await app.setInputFiles('#ed-image-inp', { name: 'foto.png', mimeType: 'image/png', buffer: shot });
  await expect(app.locator('.edit-box.image')).toHaveCount(2);
  await app.click('#ed-undo');
  const { bytes } = await saveWith(app, SAVE);
  expect(await ink(bytes, 1, [0, 0, 600, 800])).toBeGreaterThan(0.0005);
});

test('avisa antes de perder cambios', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  let asked = 0;
  app.on('dialog', d => { asked++; return d.dismiss(); });
  await write(app, 100, 300, 'UNO');
  await app.click('#ed-close');
  expect(asked).toBe(1);
  await expect(app.locator('#ed-work')).toBeVisible();
  await saveWith(app, SAVE);
  await app.click('#ed-close');
  expect(asked).toBe(1);
  await expect(app.locator('#ed-drop')).toBeVisible();
});

test.describe('pantalla retina', () => {
  test.use({ deviceScaleFactor: 2 });
  test('la página se dibuja con todos los píxeles', async ({ app }) => {
    await openInEditor(app, file('a.pdf', await textPdf('x')));
    const ratio = await app.locator('#ed-cv').evaluate(c => c.width / c.getBoundingClientRect().width);
    expect(ratio).toBeCloseTo(2, 1);
  });
});

test.describe('móvil', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'usa el protocolo de Chrome para simular el dedo');
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('se puede tapar con el dedo', async ({ app }) => {
    await openInEditor(app, file('a.pdf', await textPdf('SECRETO')));
    await app.click('[data-tool=cover].tool-btn');
    const cdp = await app.context().newCDPSession(app);
    const [x1, y1] = await onPage(app, 90, 70), [x2, y2] = await onPage(app, 320, 120);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1 }] });
    for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + (x2 - x1) * i / 5, y: y1 + (y2 - y1) * i / 5 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(app.locator('.edit-box.cover')).toHaveCount(1);
    expect((await readPdf((await saveWith(app, SAVE)).bytes))[0].text).toBe('');
  });

  test('nada se sale de la pantalla en ninguna pestaña', async ({ app }) => {
    const pdf = file('un nombre de archivo bastante largo para que no quepa.pdf', await textPdf('A', 'B', 'C'));
    const outsideHome = await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    expect(outsideHome).toBe(true);
    for (const [tab, name] of [['ed', 'Editar'], ['og', 'Páginas'], ['mg', 'Unir'], ['sp', 'Separar'], ['rn', 'Renombrar']]) {
      await openTab(app, name);
      await app.setInputFiles(`#${tab}-inp`, pdf);
      await app.waitForTimeout(300);
      const outside = await app.evaluate(t => [...document.querySelectorAll(`#tab-${t} button, #tab-${t} .card, #tab-${t} .bottom-bar`)]
        .filter(el => el.getBoundingClientRect().right > document.documentElement.clientWidth).map(el => el.textContent), tab);
      expect(outside, name).toEqual([]);
      expect(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
    }
  });
});

for (const name of ['sin-clave-rc4', 'sin-clave-aes256']) {
  test(`abre y guarda un PDF cifrado (${name})`, async ({ app }) => {
    await openInEditor(app, fixture(name));
    await write(app, 100, 300, 'HOLA');
    const [{ text }] = await readPdf((await saveWith(app, SAVE)).bytes);
    expect(text).toContain('CIFRADO');
    expect(text).toContain('HOLA');
  });
}

test('pide la contraseña, avisa si es incorrecta y se puede cancelar', async ({ app }) => {
  await app.setInputFiles('#ed-inp', fixture('clave-aes128'));
  await app.fill('#pw-input', 'mal');
  await app.keyboard.press('Enter');
  await expect(app.locator('#pw-error')).toBeVisible();
  await app.fill('#pw-input', 'abre');
  await app.keyboard.press('Enter');
  await expect(app.locator('#ed-work')).toBeVisible();
  await write(app, 100, 300, 'HOLA');
  expect((await readPdf((await saveWith(app, SAVE)).bytes))[0].text).toContain('CIFRADO');
  await app.click('#ed-close');
  await app.setInputFiles('#ed-inp', fixture('clave-aes128'));
  await app.getByRole('button', { name: 'Cancelar' }).click();
  await expect(app.locator('#ed-drop')).toBeVisible();
  await expect(app.getByRole('alert')).toHaveCount(0);
});

test('un archivo dañado muestra un error claro', async ({ app }) => {
  await app.setInputFiles('#ed-inp', file('roto.pdf', 'esto no es un PDF'));
  await expect(app.locator('.toast-err')).toContainText('dañado');
  await expect(app.locator('#ed-drop')).toBeVisible();
});

test('cambiar el tamaño de la ventana no cierra el texto que se está escribiendo', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await app.click('[data-tool=text].tool-btn');
  await app.mouse.click(...await onPage(app, 100, 200));
  await app.keyboard.type('HO');
  const before = await app.locator('#ed-cv').evaluate(c => c.style.width);
  await app.setViewportSize({ width: 820, height: 700 });
  await expect.poll(() => app.locator('#ed-cv').evaluate(c => c.style.width)).not.toBe(before);
  await app.keyboard.type('LA');
  await app.keyboard.press('Enter');
  await expect(app.locator('.edit-text')).toHaveText('HOLA');
});

test('cambiar de pestaña conserva el trabajo', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await write(app, 100, 200, 'HOLA');
  await openTab(app, 'Unir');
  await openTab(app, 'Editar');
  await expect(app.locator('.edit-text')).toBeVisible();
});

test('al abrir, la página se dibuja una sola vez', async ({ app }) => {
  await app.evaluate(() => {
    window.draws = 0;
    new MutationObserver(all => { window.draws += all.flatMap(m => [...m.addedNodes]).filter(n => n.id === 'ed-cv').length; })
      .observe(document.querySelector('.editor-canvas-wrap'), { childList: true });
  });
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await app.waitForTimeout(600);
  expect(await app.evaluate(() => window.draws)).toBe(1);
});
