import { $, onClick, progress, reportError, setDirty, show, toast } from '../lib/dom.js';
import { baseName, fmtSize, plural, setupDropZone } from '../lib/files.js';
import { deliver, remember } from '../lib/work.js';
import { Reader, atOnce, canRead } from '../lib/reader.js';
import { addText, lookAt, placeWords, readUpright, toLines, toText } from '../lib/scanned.js';
import { CancelledError, closeDoc, openFile } from '../lib/viewer.js';

let doc = null;

async function load([file]) {
  try {
    const opened = await openFile(file);
    close();
    doc = { file, ...opened, total: opened.js.numPages, pages: new Map(), stop: null };
    $('le-name').textContent = file.name;
    $('le-meta').textContent = `${fmtSize(file.size)} · ${plural(doc.total, 'página', 'páginas')}`;
    show($('le-start'), false);
    show($('le-work'), true);
    show($('le-setup'), false);
    show($('le-result'), false);
    remember(file);
  } catch (err) { reportError('Error al abrir el PDF', err); return; }
  await readAll().catch(err => reportError('No se ha podido leer', err));
}

/** Something prevented it, or the person stopped it. */
function offerAgain() {
  show($('le-setup'), true);
  $('le-note').textContent = canRead ? 'El texto de este PDF está por leer.' : 'Este PDF es un escaneo. Para leerlo, abre la app desde su página web: este archivo suelto no incluye el lector.';
  show($('le-read'), canRead);
}

async function readAll() {
  const target = doc, stop = new AbortController(), bar = progress('le');
  target.stop = stop;
  show($('le-setup'), false);
  show($('le-stop'), true);
  const texts = [], count = Math.min(atOnce(), target.total), sure = { read: 0, words: 0, unsure: 0 };
  let opening = null, next = 1, done = 0;
  const say = () => bar.set(target.total > 1 ? `Leídas ${done} de ${target.total} páginas…` : 'Leyendo…', 5 + 95 * done / target.total);
  const open = () => (opening ??= Reader.open({ count, signal: stop.signal, onProgress: share => bar.set(`Descargando el lector… ${Math.round(share * 100)} %`, share * 100) }));
  const run = async () => {
    for (let n; (n = next++) <= target.total;) {
      const page = await lookAt(target.js, n);
      if (stop.signal.aborted) throw new CancelledError();
      if (page.text !== undefined) texts[n - 1] = page.text;
      else {
        if (!canRead) throw new CancelledError(); // offerAgain() says why
        const reader = await open();
        say();
        const { words, viewport } = await readUpright(reader, page.page, page.facts), lines = toLines(words);
        for (const line of lines) for (const w of line.words) { sure.words++; if (w.sure < 75) sure.unsure++; }
        if (lines.length) target.pages.set(n, placeWords(lines, viewport));
        texts[n - 1] = toText(lines);
        sure.read++;
      }
      done++;
      say();
    }
  };
  try {
    say();
    await Promise.all(Array.from({ length: count }, run));
    bar.hide();
    showResult(target, texts, sure);
  } catch (err) {
    const stopped = stop.signal.aborted;
    stop.abort(); // the other pages
    target.pages.clear();
    bar.hide();
    if (target === doc) offerAgain();
    throw stopped ? new CancelledError() : err;
  } finally { (await opening?.catch(() => null))?.close(); target.stop = null; show($('le-stop'), false); }
}

function showResult(target, texts, { read, words, unsure }) {
  if (target !== doc) return;
  const some = texts.some(t => t), found = target.pages.size > 0;
  $('le-text').value = texts.join('\n\n').trim();
  $('le-title').textContent = some ? 'Este es el texto' : 'No he encontrado texto';
  $('le-help').textContent = !some ? 'Este PDF no tiene letras que pueda reconocer.'
    : !read ? 'Puedes copiarlo entero o solo la parte que necesites.'
      : words && unsure / words > 0.25 ? 'Se lee mal y puede haber bastantes fallos: compáralo con el original.'
        : 'Puede tener algún fallo: revisa los nombres y los números.';
  show($('le-text'), some);
  show($('le-copy'), some);
  show($('le-save'), found);
  show($('le-save-note'), found);
  show($('le-result'), true);
  setDirty('read', found);
  $('le-title').focus();
}

async function copy() {
  const area = $('le-text');
  try { await navigator.clipboard.writeText(area.value); }
  catch { area.focus(); area.select(); if (!document.execCommand('copy')) throw new Error('el navegador no lo permite. Selecciona el texto y cópialo'); }
  setDirty('read', false);
  toast('Texto copiado');
}

async function save() {
  const { file, bytes, password, pages } = doc;
  deliver(await addText(bytes, password, pages), `${baseName(file.name)}_con_texto.pdf`, { note: 'Se ve igual, y ahora puedes buscar y copiar su texto' });
  setDirty('read', false);
}

function close() {
  doc?.stop?.abort();
  closeDoc(doc?.js);
  doc = null;
  $('le-text').value = '';
  setDirty('read', false);
  show($('le-work'), false);
  show($('le-start'), true);
}

export function initRead() {
  setupDropZone('le', load, false);
  $('le-stop').addEventListener('click', () => doc?.stop?.abort());
  $('le-close').addEventListener('click', close);
  onClick($('le-read'), readAll, 'No se ha podido leer');
  onClick($('le-copy'), copy, 'No se ha podido copiar');
  onClick($('le-save'), save, 'Error al guardar');
}
