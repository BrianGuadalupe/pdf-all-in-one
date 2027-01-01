import { $, h, icon, onClick, progress, reportError, show, toast } from '../lib/dom.js';
import { baseName, fmtSize, plural, safeName, setupDropZone } from '../lib/files.js';
import { deliver } from '../lib/work.js';
import { mergeDocs } from '../lib/document.js';
import { makeSortable, move } from '../lib/reorder.js';
import { CancelledError, closeDoc, openFile, renderPage } from '../lib/viewer.js';

let items = [];
let reading = Promise.resolve();

function render() {
  $('mg-drop').classList.toggle('compact', items.length > 0);
  show($('mg-sort'), items.length > 2);
  show($('mg-bar'), items.length > 0);
  const pages = items.reduce((sum, i) => sum + (i.pages ?? 0), 0);
  $('mg-count').textContent = `${plural(items.length, 'archivo', 'archivos')} · ${plural(pages, 'página', 'páginas')}`;
  $('mg-list').replaceChildren(...items.map((item, i) => h('li', { class: `fitem ${item.error ? 'bad' : ''}`, draggable: 'true' },
    h('div', { class: 'fitem-thumb' }, item.thumb ?? icon('file-text')),
    h('div', { class: 'fitem-body' },
      h('div', { class: 'fitem-name' }, item.file.name),
      h('div', { class: 'fitem-meta' }, h('span', {}, fmtSize(item.file.size)),
        h('span', {}, item.error ?? (item.pages ? `${item.pages} pág` : 'Leyendo…')))),
    h('div', { class: 'fitem-actions' },
      h('button', { class: 'btn-sq', 'aria-label': `Subir ${item.file.name}`, disabled: i === 0, onclick: () => shift(item, -1) }, icon('arrow-up')),
      h('button', { class: 'btn-sq', 'aria-label': `Bajar ${item.file.name}`, disabled: i === items.length - 1, onclick: () => shift(item, 1) }, icon('arrow-down')),
      h('button', { class: 'btn-icon', 'aria-label': `Quitar ${item.file.name}`, onclick: () => remove(item) }, icon('x'))))));
}

function shift(item, by) {
  const from = items.indexOf(item);
  move(items, from, from + by);
  render();
  const buttons = $('mg-list').children[from + by].querySelectorAll('.btn-sq');
  (buttons[by < 0 ? 0 : 1].disabled ? buttons[by < 0 ? 1 : 0] : buttons[by < 0 ? 0 : 1]).focus();
}

function remove(item) { items = items.filter(i => i !== item); render(); }

async function inspect(item) {
  if (!items.includes(item)) return;
  let js;
  try {
    const opened = await openFile(item.file);
    js = opened.js;
    item.password = opened.password;
    item.pages = js.numPages;
    const page = await js.getPage(1), canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    await renderPage(page, canvas, { scale: 80 / page.getViewport({ scale: 1 }).width }).promise
      .then(() => { item.thumb = canvas; }, err => console.warn('Miniatura no disponible', err));
  } catch (err) {
    if (err instanceof CancelledError) item.error = 'Protegido con contraseña';
    else { item.error = 'No se puede leer'; console.warn(item.file.name, err); }
  } finally { closeDoc(js); }
  render();
}

function add(files) {
  const added = files.map(file => ({ file }));
  items.push(...added);
  render();
  // One after another: two files may need to ask for a password.
  for (const item of added) reading = reading.then(() => inspect(item)).catch(err => reportError('Error', err));
}

async function merge() {
  await reading;
  if (items.length < 2) { toast('Añade al menos otro PDF para poder unirlos', false); return; }
  const bad = items.filter(i => i.error);
  if (bad.length) { toast(`Quita antes ${bad.map(i => `«${i.file.name}»`).join(', ')}: no se puede leer`, false); return; }
  const bar = progress('mg'), list = [...items];
  try {
    const { bytes, flattened } = await mergeDocs(
      list.map(i => async () => ({ bytes: new Uint8Array(await i.file.arrayBuffer()), password: i.password })),
      i => bar.set(`${list[i].file.name} (${i + 1}/${list.length})`, (i / list.length) * 95));
    bar.done();
    deliver(bytes, `${safeName(baseName($('mg-name').value.trim()) || 'documento_unido')}.pdf`, { from: 'mg', note: flattened ? 'Los formularios quedan como texto fijo' : '' });
  } catch (err) { bar.hide(); throw err; }
}

export function initMerge() {
  setupDropZone('mg', add, true);
  makeSortable($('mg-list'), (from, to) => { move(items, from, to); render(); });
  $('mg-sort').addEventListener('click', () => { items.sort((a, b) => a.file.name.localeCompare(b.file.name, 'es', { numeric: true })); render(); });
  $('mg-clear').addEventListener('click', () => { items = []; render(); });
  onClick($('mg-merge'), merge, 'Error al unir');
}
