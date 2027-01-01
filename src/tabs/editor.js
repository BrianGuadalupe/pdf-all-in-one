import { $, h, onClick, reportError, setDirty, show, toast } from '../lib/dom.js';
import { baseName, fmtSize, plural, setupDropZone } from '../lib/files.js';
import { deliver, hideSaved, remember as offerFile } from '../lib/work.js';
import { loadDoc } from '../lib/document.js';
import { applyEdits, COVER_PADDING, describeField } from '../lib/edits.js';
import { PageText } from '../lib/retext.js';
import { canRead } from '../lib/reader.js';
import { ScanText, isScanKey } from '../lib/scantext.js';
import { closeDoc, openBytes, openFile, renderPage, Thumbnails, WITH_FORM_VALUES } from '../lib/viewer.js';
import { askSignature, initSignature } from './signature.js';

const TAP = matchMedia('(pointer: coarse)').matches ? 'Toca' : 'Haz clic';
const NAMES = { cover: 'Zona tapada', text: 'Texto', image: 'Imagen' };

// Positions and sizes are in points, measured from the top left corner of the page as seen on screen.
const blank = () => ({ file: null, page: 1, total: 0, zoom: 1, scale: 1, size: { w: 0, h: 0 }, edits: [], selected: null, editing: null, undo: [], redo: [], formValues: new Map(), fields: new Map(), widgets: [], lastWidget: null, view: null, text: null, textKey: '[]', building: Promise.resolve(true), lineBoxes: new Map(), fixing: null, assets: new Map() });
let doc = blank(), tool = 'select', nextId = 1, renderTask = null, styling = false;

const current = () => doc.edits.find(e => e.id === doc.selected);
const boxOf = id => $('ed-layer').querySelector(`[data-id="${id}"]`);
const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));

// ── Document ──

async function load([file], task) {
  if (doc.file && doc.dirty && !confirm('Tienes cambios sin guardar. ¿Abrir otro documento?')) return;
  try {
    const opened = await openFile(file);
    let fields = [];
    try { fields = await readFields(opened); }
    catch (err) { closeDoc(opened.js); throw new Error(`el PDF se puede ver, pero no modificar (${err.message})`); }
    close();
    Object.assign(doc, opened, { file, total: opened.js.numPages, fields: new Map(fields.map(f => [f.name, f])) });
    doc.widgets = await findWidgets();
    $('ed-filename').textContent = file.name;
    $('ed-fileinfo').textContent = `${fmtSize(file.size)} · ${plural(doc.total, 'página', 'páginas')}`;
    show($('ed-start'), false);
    show($('ed-work'), true);
    showPages();
    setTool('select');
    refresh();
    offerFile(file);
    await drawPage();
    startTask(task);
  } catch (err) { reportError('Error al abrir el PDF', err); }
}

/** What the person chose on the home screen. */
function startTask(task) {
  if (task === 'sign') $('ed-sign').click();
  else if (['text', 'cover', 'fix'].includes(task)) setTool(task);
  else if (task === 'fill') {
    if (doc.widgets.length) nextField();
    else { setTool('text'); toast('Este PDF no tiene campos para rellenar, pero puedes escribir donde quieras'); }
  }
}

function close() {
  renderTask?.cancel();
  doc.thumbs?.close();
  doc.scan?.close();
  closeDoc(doc.js);
  closeDoc(doc.view?.js);
  doc.assets.forEach(a => URL.revokeObjectURL(a.url));
  doc = blank();
  setDirty('editor', false);
  clearLayer();
  $('ed-pages').replaceChildren();
  show($('ed-work'), false);
  show($('ed-start'), true);
}

const touch = () => { doc.dirty = true; setDirty('editor', true); hideSaved(); };

async function save() {
  document.activeElement?.closest?.('.field')?.blur(); // the value is stored on leaving the field
  commitText();
  const target = doc;
  if (!await target.building) return; // it has already said why
  const { edits, assets, formValues } = target, { js, bytes, password } = target.view ?? target;
  const erase = $('ed-erase').checked, covered = edits.some(e => e.type === 'cover');
  const out = await applyEdits({ js, bytes, password, edits, assets, formValues, erase });
  deliver(out, `${baseName(target.file.name)}_editado.pdf`, { from: 'ed', note: !covered ? ''
    : erase ? 'Lo tapado se ha borrado: esas páginas son ahora una imagen' : 'Ojo: lo tapado no se ve, pero sigue dentro del archivo' });
  target.dirty = false;
  setDirty('editor', false);
}

// ── Page ──

function roomFor(el) {
  const style = getComputedStyle(el);
  return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
}

async function drawPage() {
  const target = doc;
  if (!target.js) return;
  renderTask?.cancel();
  const page = await (target.view?.js ?? target.js).getPage(target.page);
  if (target !== doc || page.pageNumber !== doc.page) return;
  const view = page.getViewport({ scale: 1 }), room = roomFor($('ed-viewport'));
  if (room <= 0) return; // hidden tab: drawn again when shown
  doc.room = room;
  doc.size = { w: view.width, h: view.height };
  $('ed-layer').dataset.width = view.width;
  doc.scale = Math.min(room / view.width, 1.4) * doc.zoom;

  const canvas = document.createElement('canvas'), old = $('ed-cv');
  const task = renderTask = renderPage(page, canvas, { scale: doc.scale * (devicePixelRatio || 1), annotationMode: WITH_FORM_VALUES });
  canvas.style.width = `${view.width * doc.scale}px`;
  canvas.style.height = `${view.height * doc.scale}px`;
  $('ed-pager').textContent = `Página ${doc.page} de ${doc.total}`;
  $('ed-prev').disabled = doc.page <= 1;
  $('ed-next').disabled = doc.page >= doc.total;
  for (const b of $('ed-pages').children) {
    if (Number(b.dataset.page) === doc.page) { b.setAttribute('aria-current', 'true'); keepInView($('ed-pages'), b); } else b.removeAttribute('aria-current');
  }
  $('ed-layer').setAttribute('aria-label', `Página ${doc.page}. Pulsa Intro para insertar texto en el centro.`);
  try { await task.promise; }
  catch (err) { if (err?.name === 'RenderingCancelledException') return; throw err; }
  if (renderTask !== task) return;
  renderTask = null;
  canvas.id = 'ed-cv';
  canvas.setAttribute('aria-hidden', 'true');
  old.replaceWith(canvas);
  $('ed-layer').style.setProperty('--s', doc.scale);
  if ($('ed-fields').dataset.page !== String(doc.page)) await drawFields(page, view);
  if (target !== doc || page.pageNumber !== doc.page) return;
  if (tool === 'fix' && !doc.fixing) await showLines();
  if (target !== doc || page.pageNumber !== doc.page) return;
  // A redraw (window resized, form filled in) must not close the text being typed.
  if (doc.editing) doc.edits.forEach(e => { const box = boxOf(e.id); if (box) placeBox(box, e); });
  else drawLayer();
}

const redraw = () => drawPage().catch(err => reportError('Error al mostrar la página', err));

function goTo(page) {
  if (page < 1 || page > doc.total || page === doc.page) return;
  commitText();
  doc.page = page;
  select(null);
  clearLayer();
  const hidden = $('ed-bar').getBoundingClientRect().bottom - $('ed-viewport').getBoundingClientRect().top;
  if (hidden > 0) scrollBy(0, -hidden);
  return redraw();
}

function setZoom(zoom) { doc.zoom = clamp(zoom, 0.5, 4); redraw(); }

// ── Edits on the page ──

const removeBoxes = () => $('ed-layer').querySelectorAll('.edit-box').forEach(b => b.remove());

function drawLayer() {
  removeBoxes();
  $('ed-layer').append(...doc.edits.filter(e => e.page === doc.page && e.type !== 'line').map(makeBox));
}

function clearLayer() {
  removeBoxes();
  $('ed-fields').replaceChildren();
  $('ed-lines').replaceChildren();
  delete $('ed-fields').dataset.page;
}

// ── List of pages ──

function showPages() {
  if (doc.total === 1) return;
  doc.thumbs = new Thumbnails(doc.js, 90);
  $('ed-pages').replaceChildren(...Array.from({ length: doc.total }, (_, i) => h('button', {
    class: 'ed-page', type: 'button', dataset: { page: i + 1 }, 'aria-label': `Ir a la página ${i + 1}`, onclick: () => goTo(i + 1),
  }, doc.thumbs.canvas(i + 1), String(i + 1))));
}

/** Like scrollIntoView, but never moves the whole window. */
function keepInView(list, item) {
  const top = item.offsetTop - list.offsetTop;
  if (top < list.scrollTop) list.scrollTop = top - 8;
  else if (top + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + item.offsetHeight - list.clientHeight + 8;
}

function makeBox(edit) {
  const box = h('div', { class: `edit-box ${edit.type}`, dataset: { id: edit.id }, tabindex: '0', role: 'group' });
  if (edit.type === 'image') box.append(h('img', { src: doc.assets.get(edit.asset).url, alt: '', draggable: 'false' }));
  else box.append(h('div', { class: 'edit-text' }, h('span', {}, edit.text)));
  if (edit.type !== 'text') box.append(h('div', { class: 'handle' }));
  placeBox(box, edit);
  return box;
}

function placeBox(box, edit) {
  const s = doc.scale;
  Object.assign(box.style, { left: `${edit.x * s}px`, top: `${edit.y * s}px` });
  if (edit.type !== 'text') Object.assign(box.style, { width: `${edit.w * s}px`, height: `${edit.h * s}px` });
  const text = box.querySelector('.edit-text');
  if (text) Object.assign(text.style, { fontSize: `${edit.size * s}px`, color: edit.color, marginLeft: edit.type === 'cover' ? `${COVER_PADDING * s}px` : '' });
  box.classList.toggle('sel', edit.id === doc.selected);
  box.setAttribute('aria-label', `${NAMES[edit.type]}${edit.text ? `: ${edit.text}` : ''}. Flechas para mover, Intro para editar, Supr para eliminar.`);
}

function select(id) {
  doc.selected = id;
  for (const box of $('ed-layer').querySelectorAll('.edit-box')) box.classList.toggle('sel', Number(box.dataset.id) === id);
  const edit = current();
  if (edit && edit.type !== 'image') { $('ed-size').value = edit.size; $('ed-color').value = edit.color; }
  showOptions();
}

// ── History ──

function remember(before = doc.edits) {
  doc.undo.push(structuredClone(before));
  doc.redo = [];
  touch();
}

function travel(from, to) {
  commitText();
  if (!from.length) return;
  to.push(structuredClone(doc.edits));
  doc.edits = from.pop();
  doc.selected = null;
  touch();
  drawLayer();
  refresh();
  applyLines();
}
const undo = () => travel(doc.undo, doc.redo);
const redo = () => travel(doc.redo, doc.undo);

function addEdit(edit) {
  remember();
  const full = { id: nextId++, page: doc.page, x: 0, y: 0, w: 0, h: 0, size: textSize(), color: $('ed-color').value, text: '', ...edit };
  doc.edits.push(full);
  $('ed-layer').append(makeBox(full));
  select(full.id);
  refresh();
  return full;
}

function removeEdit(id) {
  commitText();
  if (!doc.edits.some(e => e.id === id)) return;
  remember();
  doc.edits = doc.edits.filter(e => e.id !== id);
  if (doc.selected === id) doc.selected = null;
  drawLayer();
  refresh();
}

const textSize = () => clamp($('ed-size').valueAsNumber || 12, 4, 144);

function refresh() {
  $('ed-undo').disabled = !doc.undo.length;
  $('ed-redo').disabled = !doc.redo.length;
  for (const b of $('ed-pages').children) b.classList.toggle('edited', doc.edits.some(e => e.page === Number(b.dataset.page)));
  showOptions();
}

/** Shows only the options that make sense for the tool in use or the selected element. */
function showOptions() {
  const edit = current(), type = edit?.type ?? tool;
  const writing = !!edit && doc.editing?.edit === edit;
  const fill = !edit && tool === 'select' && doc.widgets.length > 0;
  document.querySelector('.ed-context').classList.toggle('has-selection', !!edit);
  show($('ed-next-field'), fill);
  show($('ed-erase-box'), type === 'cover' && !writing);
  show($('ed-style'), type === 'text' || (edit?.type === 'cover' && (writing || !!edit.text)));
  show($('ed-edit'), !!edit && edit.type !== 'image' && !writing);
  $('ed-edit-label').textContent = edit?.type === 'cover' && !edit.text ? 'Escribir encima' : 'Cambiar texto';
  $('ed-edit').setAttribute('aria-label', $('ed-edit-label').textContent);
  show($('ed-delete'), !!edit);
  $('ed-hint').textContent = doc.fixing ? 'Cambia lo que quieras. Con Intro terminas; si lo dejas vacío, se elimina' : writing ? 'Escribe. Con Intro terminas y con Mayús + Intro saltas de línea'
    : edit?.type === 'text' ? 'Arrástralo para colocarlo donde quieras'
      : edit ? 'Arrastra para moverlo; tira del círculo rojo para cambiar el tamaño'
        : tool === 'text' ? `${TAP} en la página donde quieras escribir`
          : tool === 'fix' ? (doc.reading ?? (doc.picture === 'no' ? 'Esta página es una imagen. Para cambiar su texto, abre la app desde su página web. Aquí puedes usar «Tapar»' : doc.noLines ? 'No encuentro texto en esta página. Puedes añadirlo con «Escribir»' : `${TAP} en el texto que quieras cambiar`))
          : tool === 'cover' ? ($('ed-erase').checked ? 'Arrastra sobre lo que quieras tapar. Se borra del archivo y la página queda como imagen' : 'Ojo: así solo se tapa a la vista; el contenido sigue dentro del archivo')
            : fill ? 'Es un formulario: escribe en los campos azules'
              : doc.edits.length ? `${TAP} en lo que hayas añadido para moverlo o cambiarlo` : 'Elige arriba qué quieres hacer';
}

// ── Typing on the page ──

/** `fresh` edits were just created: cancelling removes them without a trace. */
function editText(edit, fresh = false) {
  commitText();
  const box = boxOf(edit.id), span = box.querySelector('.edit-text > span');
  const area = h('textarea', { value: edit.text, rows: '1', spellcheck: 'false', 'aria-label': 'Texto', placeholder: 'Escribe aquí…' });
  const mirror = () => { span.textContent = `${area.value}\u200b`; };
  mirror();
  box.classList.add('editing');
  span.after(area);
  doc.editing = { edit, area, fresh, before: structuredClone(doc.edits) };
  area.addEventListener('input', mirror);
  // Changing the size or the colour does not end the typing.
  area.addEventListener('focus', () => { styling = false; });
  area.addEventListener('blur', () => { if (doc.editing?.area === area && !styling) commitText(); });
  area.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commitText(); boxOf(edit.id)?.focus(); }
    if (e.key === 'Escape') { e.preventDefault(); commitText(true); }
  });
  area.focus();
  area.select();
  showOptions();
}

function commitText(cancel = false) {
  finishLine(cancel);
  const session = doc.editing;
  if (!session) return;
  doc.editing = null;
  styling = false;
  const { edit, area, fresh, before } = session, text = area.value.replace(/\s+$/, '');
  if (fresh && (cancel || !text)) {
    doc.edits = doc.edits.filter(e => e !== edit);
    doc.undo.pop();
    doc.selected = null;
    if (!doc.undo.length && !doc.formValues.size) { doc.dirty = false; setDirty('editor', false); }
  } else {
    const was = before.find(e => e.id === edit.id);
    if (cancel) Object.assign(edit, was);
    else if (text !== edit.text || edit.size !== was.size || edit.color !== was.color) {
      if (!fresh) remember(before);
      if (!text && edit.type === 'text') { doc.edits = doc.edits.filter(e => e !== edit); doc.selected = null; }
      else edit.text = text;
    }
  }
  drawLayer();
  refresh();
}

// ── Changing the text of the PDF ──

/** Marks the lines of the page that can be changed. */
async function showLines() {
  const target = doc, page = doc.page;
  target.text ??= new PageText(target);
  const { units: written, garbled } = await target.text.units(page);
  const here = () => target === doc && page === doc.page && tool === 'fix';
  let lines = written;
  doc.picture = doc.reading = null;
  // The text may be in a picture: it is read without the person having to know.
  if (here() && await (target.scan ??= new ScanText(target.js)).needed(page, written.reduce((n, l) => n + l.text.length, 0), garbled) && here()) {
    target.picture = canRead ? 'read' : 'no';
    if (canRead) {
      const tell = text => { if (here()) { target.reading = text; showOptions(); } };
      tell('Preparando el texto de esta página…');
      try {
        await target.scan.read(page, written.flatMap(l => l.lines ?? [l]), share => tell(share < 1 ? `Preparando el texto, solo la primera vez… ${Math.round(share * 100)} %` : 'Preparando el texto de esta página…'));
        lines = [...written, ...await target.scan.units(page)];
      } catch (err) { if (here()) { target.picture = 'failed'; reportError('No se ha podido leer el texto de esta página', err); } }
      if (here()) target.reading = null;
    }
  }
  if (!here() || doc.fixing) return;
  doc.noLines = !lines.length;
  const { w, h: height } = doc.size;
  $('ed-lines').replaceChildren(...lines.map(line => {
    const edit = lineEdit(line), box = (edit && doc.lineBoxes.get(edit.id)) ?? line, text = edit?.text ?? line.text;
    return h('button', {
      class: `line ${line.lines?.length > 1 ? 'block' : ''} ${edit ? 'changed' : ''}`, type: 'button', 'aria-label': `Cambiar: ${text || '(eliminado)'}`, onclick: () => fixLine(line),
      style: { left: `${box.x / w * 100}%`, top: `${(box.y ?? line.y) / height * 100}%`, width: `${box.w / w * 100}%`, height: `${(box.h ?? line.h) / height * 100}%` },
    });
  }));
  showOptions();
}

const lineEdit = line => doc.edits.find(e => e.type === 'line' && e.page === doc.page && e.key === line.key);

function fixLine(line) {
  commitText();
  const text = lineEdit(line)?.text ?? line.text, { w, h: height } = doc.size;
  const size = Math.max(line.size * doc.scale, matchMedia('(pointer: coarse)').matches ? 16 : 13), room = w * doc.scale;
  const width = Math.min(Math.max(line.w * doc.scale + size * 4, size * (line.lines?.length > 1 ? 18 : 12)), room - 8);
  const area = h('textarea', { class: 'line-input', value: text, rows: '1', spellcheck: 'false', 'aria-label': 'Texto de la línea', style: {
    left: `${clamp(line.x * doc.scale, 6, room - width) / room * 100}%`, top: `${line.y / height * 100}%`, width: `${width}px`, fontSize: `${size}px`, lineHeight: clamp((line.pitch ?? 0) / line.size, 1.25, 1.6),
    fontFamily: '"Liberation Sans", Arial, Helvetica, sans-serif',
  } });
  // A long paragraph scrolls inside its box, which is always whole on the page and leaves room for the keyboard.
  const page = height * doc.scale, most = Math.min(page - 8, Math.max(innerHeight * 0.45, size * 8));
  const fit = () => {
    area.style.height = 'auto';
    const tall = Math.min(area.scrollHeight, most);
    area.style.height = `${tall}px`;
    area.style.overflowY = area.scrollHeight > most ? 'auto' : 'hidden';
    area.style.top = `${clamp(line.y * doc.scale, 0, Math.max(0, page - tall - 4)) / page * 100}%`;
  };
  doc.fixing = { line, area, text };
  $('ed-lines').append(area);
  fit();
  area.addEventListener('input', fit);
  area.addEventListener('blur', () => { if (doc.fixing?.area === area) finishLine(); });
  area.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing && !(e.shiftKey && line.lines)) { e.preventDefault(); finishLine(); }
    if (e.key === 'Escape') { e.preventDefault(); finishLine(true); }
  });
  area.focus();
  if (area.scrollHeight > most) { area.setSelectionRange(0, 0); area.scrollTop = 0; }
  showOptions();
}

function finishLine(cancel = false) {
  const session = doc.fixing;
  if (!session) return;
  doc.fixing = null;
  const { line, area } = session, text = area.value.split('\n').map(row => row.replace(/\s+/g, ' ').trim()).join(line.lines ? '\n' : ' ').trim();
  area.remove();
  if (!cancel && text !== session.text.trim()) {
    remember();
    const edit = lineEdit(line);
    if (text === line.text) doc.edits = doc.edits.filter(e => e !== edit);
    else if (edit) edit.text = text;
    else doc.edits.push({ id: nextId++, type: 'line', page: doc.page, key: line.key, text });
    applyLines();
  }
  refresh();
}

/** The changes in the text of the PDF, and then the ones in its pictures. */
async function writeLines(target, edits) {
  const scanned = edits.filter(e => isScanKey(e.key)), written = edits.filter(e => !isScanKey(e.key));
  const first = written.length ? await target.text.write(written) : { bytes: target.bytes, password: target.password, boxes: new Map() };
  if (!scanned.length) return first;
  const second = await target.scan.write(first.bytes, first.password ?? '', scanned);
  return { bytes: second.bytes, boxes: new Map([...first.boxes, ...second.boxes]) };
}

/** Writes the changed lines in a copy of the PDF, which is what is shown and saved from then on. */
function applyLines() {
  const target = doc, edits = structuredClone(doc.edits.filter(e => e.type === 'line'));
  const key = JSON.stringify(edits);
  if (key === target.textKey) return;
  target.textKey = key;
  const isLast = () => target === doc && target.textKey === key;
  document.querySelector('.editor-canvas-wrap').classList.add('busy');
  target.building = target.building.then(async () => {
    if (!isLast()) return true; // a later change is waiting
    let view = null, result = null;
    try {
      if (edits.length) {
        result = await writeLines(target, edits);
        view = { js: await openBytes(result.bytes), bytes: result.bytes, password: '' };
        for (const [name, value] of target.formValues) paintField(view.js, target.fields.get(name), value);
      }
      if (!isLast()) { closeDoc(view?.js); return true; }
    } catch (err) {
      reportError('No se ha podido cambiar el texto', err);
      if (isLast()) { doc.edits = doc.undo.pop() ?? []; refresh(); applyLines(); }
      return false;
    }
    const old = target.view;
    renderTask?.cancel();
    target.view = view;
    if (result) {
      const old = target.lineBoxes;
      target.lineBoxes = result.boxes;
      const isNew = what => [...result.boxes].some(([id, box]) => box[what] && !old.get(id)?.[what]);
      if (isNew('similar')) toast('El PDF no incluye todas las letras que necesitas: he usado una letra parecida');
      if (isNew('tight')) toast('El texto nuevo no cabe en su hueco y puede montarse sobre lo que tiene al lado o debajo', false);
    }
    await redraw();
    closeDoc(old?.js);
    return true;
  }).finally(() => { if (isLast()) document.querySelector('.editor-canvas-wrap').classList.remove('busy'); });
}

// ── Pointer and keyboard ──

function initLayer() {
  const layer = $('ed-layer');
  const point = e => { const r = layer.getBoundingClientRect(); return { x: clamp((e.clientX - r.left) / doc.scale, 0, doc.size.w), y: clamp((e.clientY - r.top) / doc.scale, 0, doc.size.h) }; };
  const editAt = e => { const id = Number(document.elementFromPoint(e.clientX, e.clientY)?.closest('.edit-box')?.dataset.id); return doc.edits.find(x => x.id === id); };
  let drag = null, pressedEdit = false, finishedText = false;

  layer.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('textarea')) return;
    finishedText = !!doc.editing;
    commitText();
    if (e.target.closest('.field, .line')) { select(null); return; }
    const start = point(e), id = Number(e.target.closest('.edit-box')?.dataset.id);
    const edit = doc.edits.find(x => x.id === id);
    pressedEdit = !!edit;
    if (edit) {
      e.preventDefault();
      select(edit.id);
      boxOf(edit.id).focus({ preventScroll: true });
      drag = { mode: e.target.closest('.handle') ? 'resize' : 'move', edit, start, origin: { ...edit }, before: structuredClone(doc.edits) };
    } else {
      select(null);
      if (tool !== 'cover') return;
      e.preventDefault();
      drag = { mode: 'cover', start, draft: h('div', { class: 'draft' }) };
      layer.append(drag.draft);
    }
    layer.setPointerCapture(e.pointerId);
  });

  layer.addEventListener('pointermove', e => {
    if (!drag) return;
    const p = point(e), { start, edit, origin } = drag, dx = p.x - start.x, dy = p.y - start.y;
    if (drag.mode === 'cover') {
      drag.rect = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(dx), h: Math.abs(dy) };
      const s = doc.scale, { x, y, w, h: height } = drag.rect;
      Object.assign(drag.draft.style, { left: `${x * s}px`, top: `${y * s}px`, width: `${w * s}px`, height: `${height * s}px` });
      return;
    }
    if (!drag.moved && Math.hypot(dx, dy) * doc.scale < 3) return;
    drag.moved = true;
    const box = boxOf(edit.id);
    if (drag.mode === 'move') placeWithin(edit, origin.x + dx, origin.y + dy, box);
    else if (edit.type === 'image') {
      edit.w = clamp(origin.w + dx, 10, Math.min(doc.size.w - edit.x, (doc.size.h - edit.y) * origin.w / origin.h));
      edit.h = edit.w * origin.h / origin.w;
    } else { edit.w = clamp(origin.w + dx, 4, doc.size.w - edit.x); edit.h = clamp(origin.h + dy, 4, doc.size.h - edit.y); }
    placeBox(box, edit);
  });

  const finish = e => {
    const done = drag;
    drag = null;
    if (!done) return;
    if (done.mode === 'cover') {
      done.draft.remove();
      const r = done.rect;
      if (e.type !== 'pointerup' || !r) return;
      if (r.w >= 4 && r.h >= 4) boxOf(addEdit({ type: 'cover', ...r }).id).focus({ preventScroll: true });
    } else if (done.moved) { remember(done.before); refresh(); }
  };
  layer.addEventListener('pointerup', finish);
  layer.addEventListener('pointercancel', finish);

  // On "click" and not on "pointerdown": the text box would lose the focus as soon as it opened.
  layer.addEventListener('click', e => {
    // A click outside the text being typed only finishes it.
    if (tool !== 'text' || pressedEdit || finishedText || e.target !== layer) return;
    const { x, y } = point(e);
    editText(addEdit({ type: 'text', x, y: Math.max(0, y - textSize() * 0.6) }), true);
  });

  layer.addEventListener('dblclick', e => {
    const edit = editAt(e); // not e.target: the layer captured the pointer
    if (edit && edit.type !== 'image' && !e.target.closest('textarea')) editText(edit);
  });

  layer.addEventListener('focusin', e => { const id = Number(e.target.closest('.edit-box')?.dataset.id); if (id && id !== doc.selected) select(id); });

  layer.addEventListener('keydown', e => {
    if (e.target === layer && e.key === 'Enter') {
      e.preventDefault();
      editText(addEdit({ type: 'text', x: doc.size.w / 2 - 40, y: doc.size.h / 2 }), true);
      return;
    }
    const edit = doc.edits.find(x => x.id === Number(e.target.dataset.id));
    if (!edit) return;
    const step = e.shiftKey ? 10 : 1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) {
      e.preventDefault();
      if (!e.repeat) remember();
      placeWithin(edit, edit.x + by[0], edit.y + by[1], e.target);
      placeBox(e.target, edit);
      refresh();
    } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeEdit(edit.id); layer.focus(); }
    else if (e.key === 'Enter' && edit.type !== 'image') { e.preventDefault(); editText(edit); }
    else if (e.key === 'Escape') { select(null); layer.focus(); }
    // Typing on a covered area writes on it.
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey && edit.type !== 'image') editText(edit);
  });
}

function placeWithin(edit, x, y, box) {
  edit.x = clamp(x, 0, doc.size.w - box.offsetWidth / doc.scale);
  edit.y = clamp(y, 0, doc.size.h - box.offsetHeight / doc.scale);
}

// ── Tools ──

function setTool(next) {
  commitText();
  tool = next;
  for (const b of document.querySelectorAll('[data-tool].tool-btn')) {
    b.classList.toggle('on', b.dataset.tool === tool);
    b.setAttribute('aria-pressed', b.dataset.tool === tool);
  }
  $('ed-layer').dataset.tool = tool;
  doc.noLines = false;
  if (tool === 'fix' && doc.js) showLines().catch(err => reportError('Error al leer el texto', err)); else $('ed-lines').replaceChildren();
  select(null);
}

function changeStyle(key, value) {
  const edit = current();
  if (!edit || edit.type === 'image' || edit[key] === value) return;
  if (!doc.editing) remember(); // while typing, it is all one change
  edit[key] = value;
  placeBox(boxOf(edit.id), edit);
  refresh();
}

/** Places a canvas in the middle of the visible part of the page. */
async function addPicture(canvas, label, width, type = 'image/png') {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.92));
  if (!blob) throw new Error('el navegador no pudo leer la imagen');
  const asset = `img${nextId++}`;
  doc.assets.set(asset, { type, bytes: new Uint8Array(await blob.arrayBuffer()), url: URL.createObjectURL(blob) });
  const ratio = canvas.height / canvas.width, { w: pw, h: ph } = doc.size;
  const w = Math.min(width, pw * 0.8, (ph * 0.8) / ratio), height = w * ratio;
  const view = $('ed-viewport').getBoundingClientRect(), layer = $('ed-layer').getBoundingClientRect();
  const middle = ((Math.max(view.top, $('ed-bar').getBoundingClientRect().bottom) + Math.min(view.bottom, innerHeight)) / 2 - layer.top) / doc.scale;
  setTool('select');
  const edit = addEdit({ type: 'image', asset, label, w, h: height, x: (pw - w) / 2, y: clamp(middle - height / 2, 0, ph - height) });
  boxOf(edit.id).focus({ preventScroll: true });
}

async function addImageFile(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('no es una imagen válida'); }
  const k = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * k)); canvas.height = Math.max(1, Math.round(bitmap.height * k));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  await addPicture(canvas, file.name, 200, file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png');
}

// ── Form ──

async function readFields({ bytes, password }) {
  const lib = await loadDoc(bytes, password); // also checks that the file can be modified
  try { return lib.getForm().getFields().map(describeField).filter(f => f.kind !== 'other'); }
  catch (err) { console.warn('Formulario ilegible', err); return []; }
}

/** Every box of the form that can be filled in, in reading order. */
async function findWidgets() {
  const all = await doc.js.getFieldObjects(), list = [];
  for (const [name, boxes] of all ? (all instanceof Map ? all : Object.entries(all)) : []) {
    const field = doc.fields.get(name);
    if (!field || field.readOnly) continue;
    for (const b of boxes) if (b.rect && b.page >= 0 && !b.hidden) list.push({ id: b.id, name, page: b.page + 1, rect: b.rect, on: b.exportValues });
  }
  return list.sort((a, b) => a.page - b.page || (Math.abs(a.rect[3] - b.rect[3]) > 6 ? b.rect[3] - a.rect[3] : a.rect[0] - b.rect[0]));
}

/** Puts a control over each box of the page, to write directly on it. */
async function drawFields(page, view) {
  const owner = doc, here = doc.widgets.filter(w => w.page === page.pageNumber);
  const details = here.length ? new Map((await page.getAnnotations()).map(a => [a.id, a])) : null;
  if (owner !== doc || page.pageNumber !== doc.page) return;
  $('ed-fields').dataset.page = page.pageNumber;
  $('ed-fields').replaceChildren(...here.filter(w => details.has(w.id)).map(w => fieldControl(w, details.get(w.id), view)));
}

function fieldControl(widget, details, view) {
  const field = doc.fields.get(widget.name), value = doc.formValues.get(field.name) ?? field.value;
  const [x1, y1] = view.convertToViewportPoint(widget.rect[0], widget.rect[1]), [x2, y2] = view.convertToViewportPoint(widget.rect[2], widget.rect[3]);
  const width = Math.abs(x2 - x1), height = Math.abs(y2 - y1);
  const label = details.alternativeText || field.name;
  const props = {
    class: 'field', dataset: { widget: widget.id }, 'aria-label': label, title: label,
    onfocus: () => { doc.lastWidget = widget; if (doc.selected) select(null); },
    onkeydown: e => { if (e.key === 'Enter' && !field.multiline && !e.isComposing) { e.preventDefault(); nextField(); } },
  };
  let input;
  if (field.kind === 'check') input = h('input', { ...props, type: 'checkbox', checked: value, onchange: e => setField(field, e.target.checked) });
  else if (field.kind === 'radio') input = h('input', { ...props, type: 'radio', name: `radio-${field.name}`, 'aria-label': `${label}: ${widget.on}`, checked: widget.on === value, onchange: () => setField(field, widget.on) });
  else if (field.kind === 'text') input = h(field.multiline ? 'textarea' : 'input', { ...props, autocomplete: 'off', maxlength: field.maxLength, value, onchange: e => setField(field, e.target.value) });
  else {
    const options = field.options.includes(value) || !value ? field.options : [value, ...field.options];
    input = h('select', { ...props, onchange: e => setField(field, e.target.value) }, h('option', { value: '' }, '—'), options.map(o => h('option', { value: o, selected: o === value }, o)));
  }
  Object.assign(input.style, {
    left: `${Math.min(x1, x2) / view.width * 100}%`, top: `${Math.min(y1, y2) / view.height * 100}%`,
    width: `${width / view.width * 100}%`, height: `${height / view.height * 100}%`,
  });
  input.style.setProperty('--pt', details.defaultAppearanceData?.fontSize || clamp(height * 0.65, 4, 12));
  return input;
}

/** Jumps to the next box, even if it is on another page. */
async function nextField() {
  const list = doc.widgets, last = list.indexOf(doc.lastWidget);
  const next = list.slice(last + 1).find(w => w.name !== doc.lastWidget?.name) ?? list[0];
  document.activeElement?.closest?.('.field')?.blur();
  if (tool !== 'select') setTool('select');
  doc.lastWidget = next;
  await goTo(next.page);
  const control = $('ed-fields').querySelector(`[data-widget="${CSS.escape(next.id)}"]`);
  control?.focus({ preventScroll: true });
  control?.scrollIntoView({ block: 'center', inline: 'nearest' });
}

/** Makes PDF.js show a value. */
function paintField(js, field, value) {
  for (const { id, name, on } of doc.widgets) if (name === field.name) js.annotationStorage.setValue(id, { value: field.kind === 'radio' ? on === value : value });
}

/** Keeps the value for when the file is saved, and shows it on the page. */
function setField(field, value) {
  doc.formValues.set(field.name, value);
  touch();
  paintField(doc.js, field, value);
  if (doc.view) paintField(doc.view.js, field, value);
  // The same field can appear in several places.
  for (const input of $('ed-fields').children) {
    const widget = doc.widgets.find(w => w.id === input.dataset.widget);
    if (widget.name !== field.name) continue;
    if (field.kind === 'check') input.checked = value;
    else if (field.kind === 'radio') input.checked = widget.on === value;
    else input.value = value;
  }
  redraw();
}

// ── Setup ──

export function initEditor(isVisible) {
  setupDropZone('ed', load, false);
  initLayer();
  initSignature();
  setTool('select');
  document.querySelectorAll('[data-tool].tool-btn').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('ed-prev').addEventListener('click', () => goTo(doc.page - 1));
  $('ed-next').addEventListener('click', () => goTo(doc.page + 1));
  $('ed-zoom-in').addEventListener('click', () => setZoom(doc.zoom * 1.25));
  $('ed-zoom-out').addEventListener('click', () => setZoom(doc.zoom / 1.25));
  $('ed-undo').addEventListener('click', undo);
  $('ed-redo').addEventListener('click', redo);
  const resize = by => { $('ed-size').value = clamp(textSize() + by, 4, 144); changeStyle('size', textSize()); doc.editing?.area.focus(); };
  $('ed-smaller').addEventListener('click', () => resize(-1));
  $('ed-bigger').addEventListener('click', () => resize(1));
  $('ed-style').addEventListener('pointerdown', () => { if (doc.editing) styling = true; });
  $('ed-edit').addEventListener('click', () => { const edit = current(); if (edit) editText(edit); });
  $('ed-delete').addEventListener('click', () => { if (current()) removeEdit(doc.selected); });
  $('ed-next-field').addEventListener('click', () => nextField());
  $('ed-erase').addEventListener('change', showOptions);
  $('ed-size').addEventListener('change', () => { $('ed-size').value = textSize(); changeStyle('size', textSize()); });
  $('ed-color').addEventListener('change', e => changeStyle('color', e.target.value));
  onClick($('ed-sign'), async () => { const canvas = await askSignature(); if (canvas) await addPicture(canvas, 'Firma', 160); }, 'Error al firmar');
  $('ed-image').addEventListener('click', () => $('ed-image-inp').click());
  $('ed-image-inp').addEventListener('change', async e => {
    const [file] = e.target.files;
    e.target.value = '';
    if (file) await addImageFile(file).catch(err => reportError('Error al añadir la imagen', err));
  });
  onClick($('ed-save'), save, 'Error al guardar');
  $('ed-close').addEventListener('click', () => {
    commitText();
    if (doc.dirty && !confirm('Tienes cambios sin guardar. ¿Cerrar de todas formas?')) return;
    close();
  });

  document.addEventListener('keydown', e => {
    if (!isVisible() || !doc.file || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return;
    if (e.key.toLowerCase() === 's') { e.preventDefault(); $('ed-save').click(); return; }
    if (e.target.matches('input:not([type=checkbox]):not([type=color]), textarea, select')) return;
    const key = e.key.toLowerCase();
    if (key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (key === 'y') { e.preventDefault(); redo(); }
  });

  document.addEventListener('paste', e => {
    const file = [...e.clipboardData?.files ?? []].find(f => f.type.startsWith('image/'));
    if (!file || !isVisible() || !doc.file || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    addImageFile(file).catch(err => reportError('Error al añadir la imagen', err));
  });

  let timer;
  new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (doc.js && isVisible() && roomFor($('ed-viewport')) !== doc.room) redraw(); }, 150);
  }).observe($('ed-viewport'));
}
