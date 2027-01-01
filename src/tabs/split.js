import JSZip from 'jszip';
import { $, h, onClick, progress, reportError, show, toast } from '../lib/dom.js';
import { baseName, download, fmtSize, plural, setupDropZone } from '../lib/files.js';
import { arrangePages, splitPages } from '../lib/document.js';
import { closeDoc, openFile, Thumbnails } from '../lib/viewer.js';

let doc = null, mode = 'pages', selected = new Set(), lastClicked = null;

async function load([file]) {
  try {
    const opened = await openFile(file);
    close();
    doc = { file, ...opened, total: opened.js.numPages, thumbs: new Thumbnails(opened.js) };
    $('sp-name').textContent = file.name;
    $('sp-meta').textContent = `${fmtSize(file.size)} · ${plural(doc.total, 'página', 'páginas')}`;
    $('sp-from').value = 1;
    $('sp-to').value = doc.total;
    $('sp-from').max = $('sp-to').max = doc.total;
    $('sp-grid').replaceChildren(...Array.from({ length: doc.total }, (_, i) => h('button', {
      class: 'page-chip', 'aria-pressed': 'false', 'aria-label': `Página ${i + 1}`, onclick: e => toggle(i + 1, e.shiftKey),
    }, h('span', { class: 'thumb' }, doc.thumbs.canvas(i + 1)), String(i + 1))));
    update();
    show($('sp-work'), true);
  } catch (err) { reportError('Error al abrir el PDF', err); }
}

function toggle(n, range) {
  const on = !selected.has(n);
  const [a, b] = range && lastClicked ? [Math.min(n, lastClicked), Math.max(n, lastClicked)] : [n, n];
  for (let i = a; i <= b; i++) if (on) selected.add(i); else selected.delete(i);
  lastClicked = n;
  update();
}

function update() {
  [...$('sp-grid').children].forEach((chip, i) => chip.setAttribute('aria-pressed', selected.has(i + 1)));
  $('sp-selected').textContent = plural(selected.size, 'seleccionada', 'seleccionadas');
}

function selectWhere(test) {
  selected = new Set(Array.from({ length: doc.total }, (_, i) => i + 1).filter(test));
  update();
}

function setMode(next) {
  mode = next;
  for (const b of document.querySelectorAll('.split-mode')) {
    b.classList.toggle('on', b.dataset.mode === mode);
    b.setAttribute('aria-pressed', b.dataset.mode === mode);
  }
  for (const m of ['pages', 'range', 'each']) show($(`sp-${m}-ui`), m === mode);
}

function close() {
  doc?.thumbs.close();
  closeDoc(doc?.js);
  doc = null; selected = new Set(); lastClicked = null;
  show($('sp-work'), false);
}

function chosenPages() {
  if (mode === 'pages') {
    if (!selected.size) { toast('Selecciona al menos una página', false); return null; }
    return [...selected].sort((a, b) => a - b);
  }
  const from = $('sp-from').valueAsNumber, to = $('sp-to').valueAsNumber;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from > to || to > doc.total) {
    toast(`Rango inválido: usa números entre 1 y ${doc.total}`, false);
    return null;
  }
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

async function split() {
  const { file, bytes, password, total } = doc, name = baseName(file.name), bar = progress('sp');
  try {
    if (mode === 'each') {
      const zip = new JSZip(), digits = String(total).length;
      let n = 0;
      bar.set('Preparando…', 0);
      for await (const page of splitPages(bytes, password)) {
        n++;
        bar.set(`Página ${n} / ${total}`, (n / total) * 90);
        zip.file(`${name}_pag${String(n).padStart(digits, '0')}.pdf`, page);
      }
      bar.set('Generando ZIP…', 95);
      download(await zip.generateAsync({ type: 'blob' }), `${name}_paginas.zip`);
      toast(`${plural(total, 'página', 'páginas')} en ZIP`);
    } else {
      const pages = chosenPages();
      if (!pages) return;
      bar.set(`Extrayendo ${plural(pages.length, 'página', 'páginas')}…`, 50);
      const out = await arrangePages(bytes, password, pages.map(p => ({ index: p - 1, rotate: 0 })));
      download(out, `${name}_extracto.pdf`);
      toast(`PDF dividido · ${fmtSize(out.length)}`);
    }
    bar.done();
  } catch (err) { bar.hide(); throw err; }
}

export function initSplit() {
  setupDropZone('sp', load, false);
  document.querySelectorAll('.split-mode').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('sp-all').addEventListener('click', () => selectWhere(() => true));
  $('sp-none').addEventListener('click', () => selectWhere(() => false));
  $('sp-invert').addEventListener('click', () => { const before = selected; selectWhere(n => !before.has(n)); });
  $('sp-close').addEventListener('click', close);
  onClick($('sp-split'), split, 'Error al dividir');
}
