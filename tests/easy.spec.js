import { cover, drag, expect, file, ink, makePdf, onPage, openInEditor, openTab, PDFDocument, readPdf, saveWith, test, textPdf, write } from './helpers.js';

const SAVE = '#ed-save';
const task = (app, name) => app.locator('#home-tasks').getByRole('button', { name });
const choose = async (app, click, files) => { const [chooser] = await Promise.all([app.waitForEvent('filechooser'), click()]); await chooser.setFiles(files); };
/** Two pages with a field each, and a third one with none. */
const form = () => makePdf(async d => {
  const f = d.getForm(), pages = [1, 2, 3].map(() => d.addPage([600, 800]));
  f.createTextField('nombre').addToPage(pages[0], { x: 50, y: 700, width: 300, height: 30 });
  f.createTextField('ciudad').addToPage(pages[1], { x: 50, y: 300, width: 300, height: 30 });
});
const sign = async app => {
  const pad = await app.locator('#sig-pad').boundingBox();
  await app.mouse.move(pad.x + 40, pad.y + 40);
  await app.mouse.down();
  for (let i = 0; i < 8; i++) await app.mouse.move(pad.x + 40 + i * 20, pad.y + 40 + (i % 2) * 60);
  await app.mouse.up();
};

test('desde el inicio, cada tarea abre el PDF con lo necesario a mano', async ({ app }) => {
  await expect(app.getByRole('heading', { name: '¿Qué quieres hacer?' })).toBeVisible();
  const pdf = file('a.pdf', await textPdf('x'));
  await choose(app, () => task(app, 'Firmar').click(), pdf);
  await expect(app.locator('#sig-dialog')).toBeVisible();
  await app.getByRole('button', { name: 'Cancelar' }).click();
  await openTab(app, 'Inicio');
  await choose(app, () => task(app, 'Tapar datos').click(), pdf);
  await expect(app.locator('[data-tool=cover].tool-btn')).toHaveAttribute('aria-pressed', 'true');
  await openTab(app, 'Inicio');
  await choose(app, () => task(app, 'Rellenar').click(), pdf);
  await expect(app.locator('.toast')).toContainText('no tiene campos');
  await expect(app.locator('[data-tool=text].tool-btn')).toHaveAttribute('aria-pressed', 'true');
});

test('un PDF soltado en el inicio espera a que se elija la tarea', async ({ app }) => {
  await app.setInputFiles('#home-inp', file('contrato.pdf', await textPdf('x', 'y')));
  await expect(app.locator('#home-held')).toContainText('contrato.pdf');
  await task(app, 'Separar páginas').click();
  await expect(app.locator('#sp-grid .page-chip')).toHaveCount(2);
  await openTab(app, 'Inicio');
  await app.setInputFiles('#home-inp', [file('1.pdf', await textPdf('x')), file('2.pdf', await textPdf('y'))]);
  await expect(task(app, 'Firmar')).toBeDisabled();
  await task(app, 'Unir varios').click();
  await expect(app.locator('#mg-list li')).toHaveCount(2);
});

test('elegir algo que no es un PDF lo explica', async ({ app }) => {
  await app.setInputFiles('#home-inp', { name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await expect(app.locator('.toast-err')).toContainText('no es un PDF');
});

test('el botón Atrás del navegador vuelve al inicio sin perder el trabajo', async ({ app }) => {
  await openTab(app, 'Editar');
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await write(app, 100, 200, 'HOLA');
  await app.goBack();
  await expect(app.locator('#tab-home')).toBeVisible();
  await app.goForward();
  await expect(app.locator('.edit-text')).toHaveText('HOLA');
});

test('después de guardar se puede seguir con el resultado en otra herramienta', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('UNO', 'DOS')));
  await write(app, 100, 200, 'HOLA');
  await saveWith(app, SAVE);
  await expect(app.locator('#saved')).toContainText('a_editado.pdf');
  await app.locator('#saved').getByRole('button', { name: 'Separar' }).click();
  await expect(app.locator('#sp-name')).toHaveText('a_editado.pdf');
  await expect(app.locator('#saved')).toBeHidden();
  await app.getByRole('button', { name: 'Página 1', exact: true }).click();
  await expect(app.locator('#sp-split')).toHaveText('Sacar 1 página');
  expect((await readPdf((await saveWith(app, '#sp-split')).bytes))[0].text).toContain('HOLA');
  // And the other tools offer the last file.
  await openTab(app, 'Páginas');
  await app.getByRole('button', { name: 'Seguir con «a_editado_extracto.pdf»' }).click();
  await expect(app.locator('#og-grid li')).toHaveCount(1);
});

test('el formulario se recorre campo a campo aunque cambie de página', async ({ app }) => {
  await app.setInputFiles('#home-inp', file('f.pdf', await form()));
  await task(app, 'Rellenar').click();
  await expect(app.getByLabel('nombre', { exact: true })).toBeFocused();
  await app.keyboard.type('ANA');
  await app.keyboard.press('Enter');
  await expect(app.getByLabel('ciudad')).toBeFocused();
  await expect(app.locator('#ed-pager')).toHaveText('Página 2 de 3');
  await app.keyboard.type('Inca');
  await app.keyboard.press('Control+s');
  await expect(app.locator('#saved')).toBeVisible();
  const { bytes } = await saveWith(app, SAVE);
  const saved = (await PDFDocument.load(bytes)).getForm();
  expect([saved.getTextField('nombre').getText(), saved.getTextField('ciudad').getText()]).toEqual(['ANA', 'Inca']);
  await app.click('#ed-prev');
  await expect(app.getByLabel('nombre', { exact: true })).toHaveValue('ANA');
});

test('pasar con el tabulador entre campos no pierde el sitio', async ({ app }) => {
  const pdf = await makePdf(async d => {
    const p = d.addPage([600, 800]), f = d.getForm();
    f.createTextField('segundo').addToPage(p, { x: 50, y: 600, width: 300, height: 30 });
    f.createTextField('primero').addToPage(p, { x: 50, y: 700, width: 300, height: 30 });
  });
  await openInEditor(app, file('f.pdf', pdf));
  await app.getByLabel('primero').click();
  await app.keyboard.type('UNO');
  await app.keyboard.press('Tab');
  await app.waitForTimeout(400); // the page has been drawn again by now
  await expect(app.getByLabel('segundo')).toBeFocused();
  await app.keyboard.type('DOS');
  const { bytes } = await saveWith(app, SAVE);
  const saved = (await PDFDocument.load(bytes)).getForm();
  expect([saved.getTextField('primero').getText(), saved.getTextField('segundo').getText()]).toEqual(['UNO', 'DOS']);
});

test('se puede tapar por encima de un campo', async ({ app }) => {
  await openInEditor(app, file('f.pdf', await form()));
  await cover(app, [60, 75], [200, 95]);
  await expect(app.locator('.edit-box.cover')).toHaveCount(1);
});

test('un clic fuera termina el texto sin empezar otro', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await app.click('[data-tool=text].tool-btn');
  await app.mouse.click(...await onPage(app, 100, 200));
  await app.keyboard.type('HOLA');
  await app.mouse.click(...await onPage(app, 300, 300));
  await expect(app.locator('.edit-box textarea')).toHaveCount(0);
  await expect(app.locator('.edit-box')).toHaveCount(1);
});

test('cambiar tamaño y color mientras se escribe no cierra el texto y se deshace junto', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await app.click('[data-tool=text].tool-btn');
  await app.mouse.click(...await onPage(app, 100, 200));
  await app.keyboard.type('HO');
  await app.click('#ed-bigger');
  await app.click('#ed-bigger');
  await app.keyboard.press('End');
  await app.keyboard.type('LA');
  await app.keyboard.press('Enter');
  await expect(app.locator('.edit-text')).toHaveText('HOLA');
  await expect(app.locator('#ed-size')).toHaveValue('14');
  await app.click('#ed-undo');
  await expect(app.locator('.edit-box')).toHaveCount(0);
});

test('eliminar desde la barra, y la lista marca las páginas cambiadas', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x', 'y')));
  await app.getByRole('button', { name: 'Ir a la página 2' }).click();
  await write(app, 100, 200, 'HOLA');
  await expect(app.locator('.ed-page.edited')).toHaveText('2');
  await app.click('#ed-delete');
  await expect(app.locator('.edit-box')).toHaveCount(0);
  await expect(app.locator('.ed-page.edited')).toHaveCount(0);
});

test('la firma se puede repetir y también sale de una foto', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await makePdf(d => d.addPage([600, 800]))));
  await app.click('#ed-sign');
  await expect(app.locator('#sig-last')).toBeHidden();
  await sign(app);
  await app.click('#sig-ok');
  await app.click('#ed-sign');
  await app.click('#sig-last');
  await expect(app.locator('.edit-box.image')).toHaveCount(2);
  await app.click('#ed-undo');
  await app.click('#ed-undo');
  // A greyish sheet with a black stroke: only the stroke must remain.
  const photo = Buffer.from((await app.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 400; c.height = 200;
    const x = c.getContext('2d'); x.fillStyle = '#c9c5bd'; x.fillRect(0, 0, 400, 200); x.fillStyle = '#111'; x.fillRect(100, 90, 200, 12);
    return c.toDataURL('image/png').split(',')[1];
  })), 'base64');
  await app.click('#ed-sign');
  await app.setInputFiles('#sig-inp', { name: 'firma.png', mimeType: 'image/png', buffer: photo });
  await expect(app.locator('.edit-box.image')).toHaveCount(1);
  const alpha = await app.locator('.edit-box.image img').evaluate(async img => {
    await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    return [x.getImageData(10, 10, 1, 1).data[3], x.getImageData(200, 96, 1, 1).data[3]];
  });
  expect(alpha).toEqual([0, 255]);
  expect(await ink((await saveWith(app, SAVE)).bytes, 1, [0, 0, 600, 800])).toBeGreaterThan(0.0005);
});

test('eliminar una página por error se puede deshacer', async ({ app }) => {
  await openTab(app, 'Páginas');
  await app.setInputFiles('#og-inp', file('a.pdf', await textPdf('A', 'B')));
  await app.getByRole('button', { name: 'Eliminar la página 1' }).click();
  await app.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  await expect(app.locator('#og-grid li')).toHaveCount(2);
  await expect(app.locator('#og-save')).toBeDisabled();
});

test('al unir se ordena por nombre y se elige el nombre final', async ({ app }) => {
  await openTab(app, 'Unir');
  await app.setInputFiles('#mg-inp', [file('10.pdf', await textPdf('DIEZ')), file('2.pdf', await textPdf('DOS')), file('1.pdf', await textPdf('UNO'))]);
  await expect(app.getByText('Leyendo…')).toHaveCount(0);
  await app.click('#mg-sort');
  await app.fill('#mg-name', 'facturas 2026');
  const { name, bytes } = await saveWith(app, '#mg-merge');
  expect(name).toBe('facturas 2026.pdf');
  expect((await readPdf(bytes)).map(p => p.text)).toEqual(['UNO', 'DOS', 'DIEZ']);
});

test('la página no se mueve al seleccionar algo', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await write(app, 100, 200, 'HOLA');
  const top = async () => (await app.locator('#ed-layer').boundingBox()).y;
  const before = await top();
  await app.click('[data-tool=cover].tool-btn');
  expect(await top()).toBe(before);
  await drag(app, [300, 200], [400, 250]);
  expect(await top()).toBe(before);
});

test('se puede pegar una imagen copiada', async ({ app }) => {
  await openInEditor(app, file('a.pdf', await textPdf('x')));
  await app.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = c.height = 20; c.getContext('2d').fillRect(0, 0, 20, 20);
    const data = new DataTransfer();
    data.items.add(new File([await new Promise(r => c.toBlob(r))], 'x.png', { type: 'image/png' }));
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: data });
    document.body.dispatchEvent(event);
  });
  await expect(app.locator('.edit-box.image')).toHaveCount(1);
});
