import { $, h, onClick, reportError, setDirty, show, toast } from '../lib/dom.js';
import { baseName, download, fmtSize, plural, setupDropZone } from '../lib/files.js';
import { arrangePages } from '../lib/document.js';
import { makeSortable, move } from '../lib/reorder.js';
import { closeDoc, openFile, Thumbnails } from '../lib/viewer.js';

let doc = null, pages = [], unsaved = false;

const changed = () => pages.length !== doc.total || pages.some((p, i) => p.index !== i || p.rotate);

async function load([file]) {
  try {
    const opened = await openFile(file);
    close();
    doc = { file, ...opened, total: opened.js.numPages, thumbs: new Thumbnails(opened.js) };
    doc.canvases = Array.from({ length: doc.total }, (_, i) => doc.thumbs.canvas(i + 1));
    reset();
    show($('og-drop'), false);
    show($('og-work'), true);
  } catch (err) { reportError('Error al abrir el PDF', err); }
}

function reset() {
  pages = Array.from({ length: doc.total }, (_, index) => ({ index, rotate: 0 }));
  render();
}

function markUnsaved(value) { unsaved = value; setDirty('organize', value); }

function render() {
  markUnsaved(changed());
  $('og-info').replaceChildren(h('strong', {}, doc.file.name), ` · ${plural(pages.length, 'página', 'páginas')}${pages.length < doc.total ? ` de ${doc.total}` : ''}`);
  $('og-reset').disabled = !changed();
  $('og-save').disabled = !changed();
  $('og-grid').replaceChildren(...pages.map((page, i) => {
    const canvas = doc.canvases[page.index], n = page.index + 1;
    canvas.style.transform = page.rotate ? `rotate(${page.rotate}deg) scale(${page.rotate % 180 ? 0.7 : 1})` : '';
    const button = (action, label, text, disabled, run) => h('button', { class: 'btn-sq', 'data-action': action, 'aria-label': `${label} la página ${n}`, title: label, disabled, onclick: () => act(page, action, run) }, text);
    return h('li', { class: 'page-chip', draggable: 'true' },
      h('span', { class: 'thumb' }, canvas), `Página ${n}`,
      h('div', { class: 'page-actions' },
        button('left', 'Adelantar', '◀', i === 0, () => move(pages, i, i - 1)),
        button('rotate', 'Girar', '⟳', false, () => { page.rotate = (page.rotate + 90) % 360; }),
        button('delete', 'Eliminar', '✕', pages.length === 1, () => { pages = pages.filter(p => p !== page); }),
        button('right', 'Retrasar', '▶', i === pages.length - 1, () => move(pages, i, i + 1))));
  }));
}

/** Runs a button and puts the keyboard focus back where it was, as the list is drawn again. */
function act(page, action, run) {
  const before = pages.indexOf(page);
  run();
  render();
  const at = pages.indexOf(page);
  const item = $('og-grid').children[at >= 0 ? at : Math.min(before, pages.length - 1)];
  (item.querySelector(`[data-action=${action}]:not(:disabled)`) ?? item.querySelector('button:not(:disabled)'))?.focus();
}

function close() {
  doc?.thumbs.close();
  closeDoc(doc?.js);
  doc = null; pages = [];
  markUnsaved(false);
  $('og-grid').replaceChildren();
  show($('og-work'), false);
  show($('og-drop'), true);
}

async function save() {
  const out = await arrangePages(doc.bytes, doc.password, pages);
  download(out, `${baseName(doc.file.name)}_organizado.pdf`);
  markUnsaved(false);
  toast(`PDF guardado · ${fmtSize(out.length)}`);
}

export function initOrganize() {
  setupDropZone('og', files => {
    if (unsaved && !confirm('Tienes cambios sin guardar. ¿Abrir otro documento?')) return;
    load(files);
  }, false);
  makeSortable($('og-grid'), (from, to) => { move(pages, from, to); render(); });
  $('og-reset').addEventListener('click', reset);
  $('og-close').addEventListener('click', () => {
    if (unsaved && !confirm('Tienes cambios sin guardar. ¿Cerrar de todas formas?')) return;
    close();
  });
  onClick($('og-save'), save, 'Error al guardar');
}
