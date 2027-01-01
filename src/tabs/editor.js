import { $, h, onClick, reportError, setDirty, show, toast } from '../lib/dom.js';
import { baseName, download, fmtSize, plural, setupDropZone } from '../lib/files.js';
import { loadDoc } from '../lib/document.js';
import { applyEdits, COVER_PADDING, describeField } from '../lib/edits.js';
import { closeDoc, openFile, renderPage, WITH_FORM_VALUES } from '../lib/viewer.js';
import { askSignature, initSignature } from './signature.js';

const HINTS = {
  select: '🖱️ Arrastra un elemento para moverlo. Doble clic para cambiar su texto',
  cover: '🔲 Arrastra un rectángulo sobre lo que quieras tapar',
  text: '📝 Haz clic donde quieras insertar texto',
};
const ICONS = { cover: '🔲 Tapar', text: '📝 Texto', image: '🖼️ Imagen' };

// Positions and sizes are in points, measured from the top left corner of the page as seen on screen.
const blank = () => ({ file: null, page: 1, total: 0, zoom: 1, scale: 1, size: { w: 0, h: 0 }, edits: [], selected: null, editing: null, undo: [], redo: [], formValues: new Map(), fieldIds: new Map(), assets: new Map() });
let doc = blank(), tool = 'cover', nextId = 1, renderTask = null;

const current = () => doc.edits.find(e => e.id === doc.selected);
const boxOf = id => $('ed-layer').querySelector(`[data-id="${id}"]`);
const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));

// ── Document ──

async function load([file]) {
  if (doc.file && doc.dirty && !confirm('Tienes cambios sin guardar. ¿Abrir otro documento?')) return;
  try {
    const opened = await openFile(file);
    let fields = [];
    try { fields = await readFields(opened); }
    catch (err) { closeDoc(opened.js); throw new Error(`el PDF se puede ver, pero no modificar (${err.message})`); }
    close();
    Object.assign(doc, opened, { file, total: opened.js.numPages });
    $('ed-filename').textContent = file.name;
    $('ed-fileinfo').textContent = `${fmtSize(file.size)} · ${plural(doc.total, 'página', 'páginas')}`;
    show($('ed-drop'), false);
    show($('ed-work'), true);
    showFields(fields);
    refreshList();
    await drawPage();
  } catch (err) { reportError('Error al abrir el PDF', err); }
}

function close() {
  renderTask?.cancel();
  closeDoc(doc.js);
  doc.assets.forEach(a => URL.revokeObjectURL(a.url));
  doc = blank();
  setDirty('editor', false);
  $('ed-layer').replaceChildren();
  show($('ed-work'), false);
  show($('ed-drop'), true);
}

const touch = () => { doc.dirty = true; setDirty('editor', true); };

async function save() {
  commitText();
  const { js, bytes, password, edits, assets, formValues } = doc;
  const target = doc;
  const out = await applyEdits({ js, bytes, password, edits, assets, formValues, erase: $('ed-erase').checked });
  download(out, `${baseName(doc.file.name)}_editado.pdf`);
  target.dirty = false;
  setDirty('editor', false);
  toast(`PDF guardado · ${fmtSize(out.length)}`);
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
  const page = await target.js.getPage(target.page);
  if (target !== doc || page.pageNumber !== doc.page) return;
  const view = page.getViewport({ scale: 1 }), room = roomFor($('ed-viewport'));
  if (room <= 0) return; // hidden tab: drawn again when shown
  doc.room = room;
  doc.size = { w: view.width, h: view.height };
  $('ed-layer').dataset.width = view.width;
  doc.scale = Math.min(room / view.width, 2.5) * doc.zoom;

  const canvas = document.createElement('canvas'), old = $('ed-cv');
  const task = renderTask = renderPage(page, canvas, { scale: doc.scale * (devicePixelRatio || 1), annotationMode: WITH_FORM_VALUES });
  canvas.style.width = `${view.width * doc.scale}px`;
  canvas.style.height = `${view.height * doc.scale}px`;
  $('ed-pager').textContent = `${doc.page} / ${doc.total}`;
  $('ed-prev').disabled = doc.page <= 1;
  $('ed-next').disabled = doc.page >= doc.total;
  $('ed-layer').setAttribute('aria-label', `Página ${doc.page}. Pulsa Intro para insertar texto en el centro.`);
  try { await task.promise; }
  catch (err) { if (err?.name === 'RenderingCancelledException') return; throw err; }
  if (renderTask !== task) return;
  renderTask = null;
  canvas.id = 'ed-cv';
  canvas.setAttribute('aria-hidden', 'true');
  old.replaceWith(canvas);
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
  $('ed-layer').replaceChildren();
  return redraw();
}

function setZoom(zoom) { doc.zoom = clamp(zoom, 0.5, 4); redraw(); }

// ── Edits on the page ──

function drawLayer() {
  $('ed-layer').replaceChildren(...doc.edits.filter(e => e.page === doc.page).map(makeBox));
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
  box.setAttribute('aria-label', `${ICONS[edit.type].replace(/^\S+ /, '')}${edit.text ? `: ${edit.text}` : ''}. Flechas para mover, Intro para editar, Supr para eliminar.`);
}

function select(id) {
  doc.selected = id;
  for (const box of $('ed-layer').querySelectorAll('.edit-box')) box.classList.toggle('sel', Number(box.dataset.id) === id);
  for (const item of $('ed-list').querySelectorAll('.edit-item')) item.classList.toggle('sel', Number(item.dataset.id) === id);
  const edit = current();
  if (edit && edit.type !== 'image') { $('ed-size').value = edit.size; $('ed-color').value = edit.color; }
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
  refreshList();
}
const undo = () => travel(doc.undo, doc.redo);
const redo = () => travel(doc.redo, doc.undo);

function addEdit(edit) {
  remember();
  const full = { id: nextId++, page: doc.page, x: 0, y: 0, w: 0, h: 0, size: textSize(), color: $('ed-color').value, text: '', ...edit };
  doc.edits.push(full);
  $('ed-layer').append(makeBox(full));
  select(full.id);
  refreshList();
  return full;
}

function removeEdit(id) {
  commitText();
  if (!doc.edits.some(e => e.id === id)) return;
  remember();
  doc.edits = doc.edits.filter(e => e.id !== id);
  if (doc.selected === id) doc.selected = null;
  drawLayer();
  refreshList();
}

const textSize = () => clamp($('ed-size').valueAsNumber || 12, 4, 144);

function refreshList() {
  $('ed-count').textContent = `(${doc.edits.length})`;
  $('ed-undo').disabled = !doc.undo.length;
  $('ed-redo').disabled = !doc.redo.length;
  $('ed-list').replaceChildren(...(doc.edits.length ? doc.edits.map(e => h('div', { class: `edit-item ${e.id === doc.selected ? 'sel' : ''}`, dataset: { id: e.id } },
    h('button', { class: 'edit-open', onclick: async () => { await goTo(e.page); select(e.id); boxOf(e.id)?.focus(); } },
      h('span', { class: 'edit-item-type' }, `${ICONS[e.type]} · pág ${e.page}`),
      h('span', { class: 'edit-item-value' }, e.text || (e.type === 'cover' ? '(solo tapado)' : e.label ?? ''))),
    h('button', { class: 'btn-icon', 'aria-label': 'Eliminar edición', onclick: () => removeEdit(e.id) }, '✕')))
    : [h('p', { class: 'empty' }, 'Aún sin ediciones')]));
}

// ── Typing on the page ──

/** `fresh` edits were just created: cancelling removes them without a trace. */
function editText(edit, fresh = false) {
  commitText();
  const box = boxOf(edit.id), span = box.querySelector('.edit-text > span');
  const area = h('textarea', { value: edit.text, rows: '1', spellcheck: 'false', 'aria-label': 'Texto', placeholder: edit.type === 'cover' ? 'Reemplazo (o vacío)…' : 'Escribe aquí…' });
  const mirror = () => { span.textContent = `${area.value}\u200b`; };
  mirror();
  box.classList.add('editing');
  span.after(area);
  doc.editing = { edit, area, fresh, before: structuredClone(doc.edits) };
  area.addEventListener('input', mirror);
  area.addEventListener('blur', () => { if (doc.editing?.area === area) commitText(); });
  area.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commitText(); boxOf(edit.id)?.focus(); }
    if (e.key === 'Escape') { e.preventDefault(); commitText(true); }
  });
  area.focus();
  area.select();
}

function commitText(cancel = false) {
  const session = doc.editing;
  if (!session) return;
  doc.editing = null;
  const { edit, area, fresh, before } = session, text = area.value.replace(/\s+$/, '');
  if (fresh && (cancel || (edit.type === 'text' && !text))) {
    doc.edits = doc.edits.filter(e => e !== edit);
    doc.undo.pop();
    doc.selected = null;
    if (!doc.undo.length && !doc.formValues.size) { doc.dirty = false; setDirty('editor', false); }
  } else if (!cancel && text !== edit.text) {
    if (!fresh) remember(before);
    if (!text && edit.type === 'text') doc.edits = doc.edits.filter(e => e !== edit);
    else edit.text = text;
  }
  drawLayer();
  refreshList();
}

// ── Pointer and keyboard ──

function initLayer() {
  const layer = $('ed-layer');
  const point = e => { const r = layer.getBoundingClientRect(); return { x: clamp((e.clientX - r.left) / doc.scale, 0, doc.size.w), y: clamp((e.clientY - r.top) / doc.scale, 0, doc.size.h) }; };
  const editAt = e => { const id = Number(document.elementFromPoint(e.clientX, e.clientY)?.closest('.edit-box')?.dataset.id); return doc.edits.find(x => x.id === id); };
  let drag = null, pressedEdit = false;

  layer.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('textarea')) return;
    commitText();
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
      if (e.type === 'pointerup' && r && r.w >= 4 && r.h >= 4) editText(addEdit({ type: 'cover', ...r }), true);
    } else if (done.moved) { remember(done.before); refreshList(); }
  };
  layer.addEventListener('pointerup', finish);
  layer.addEventListener('pointercancel', finish);

  // On "click" and not on "pointerdown": the text box would lose the focus as soon as it opened.
  layer.addEventListener('click', e => {
    if (tool !== 'text' || pressedEdit || e.target !== layer) return;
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
      refreshList();
    } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeEdit(edit.id); layer.focus(); }
    else if (e.key === 'Enter' && edit.type !== 'image') { e.preventDefault(); editText(edit); }
    else if (e.key === 'Escape') { select(null); layer.focus(); }
  });
}

function placeWithin(edit, x, y, box) {
  edit.x = clamp(x, 0, doc.size.w - box.offsetWidth / doc.scale);
  edit.y = clamp(y, 0, doc.size.h - box.offsetHeight / doc.scale);
}

// ── Tools ──

function setTool(next) {
  tool = next;
  for (const b of document.querySelectorAll('[data-tool].tool-btn')) {
    b.classList.toggle('on', b.dataset.tool === tool);
    b.setAttribute('aria-pressed', b.dataset.tool === tool);
  }
  $('ed-layer').dataset.tool = tool;
  $('ed-hint').textContent = HINTS[tool];
}

function changeStyle(key, value) {
  const edit = current();
  if (!edit || edit.type === 'image' || edit[key] === value) return;
  remember();
  edit[key] = value;
  placeBox(boxOf(edit.id), edit);
  refreshList();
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
  const middle = ((Math.max(view.top, 0) + Math.min(view.bottom, innerHeight)) / 2 - layer.top) / doc.scale;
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

function showFields(fields) {
  show($('ed-forms'), fields.length > 0);
  doc.js.getFieldObjects().then(all => { if (all) doc.fieldIds = all instanceof Map ? all : new Map(Object.entries(all)); });
  $('ed-forms-list').replaceChildren(...fields.map((f, i) => {
    const id = `field-${i}`, props = { id, class: 'inp', disabled: f.readOnly, onchange: e => setField(f, e.target.value) };
    let input;
    if (f.kind === 'check') {
      return h('div', { class: 'form-field' }, h('label', { for: id }, f.name),
        h('label', { class: 'check' }, h('input', { id, type: 'checkbox', checked: f.value, disabled: f.readOnly, onchange: e => setField(f, e.target.checked) }), 'Marcado'));
    }
    if (f.kind === 'text') input = h(f.multiline ? 'textarea' : 'input', { ...props, maxlength: f.maxLength, value: f.value });
    else {
      const options = f.options.includes(f.value) || !f.value ? f.options : [f.value, ...f.options];
      input = h('select', props, h('option', { value: '' }, '—'), options.map(o => h('option', { value: o, selected: o === f.value }, o)));
    }
    return h('div', { class: 'form-field' }, h('label', { for: id }, f.name), input);
  }));
}

/** Keeps the value for when the file is saved, and shows it on the page. */
function setField(field, value) {
  doc.formValues.set(field.name, value);
  touch();
  for (const { id, exportValues } of doc.fieldIds.get(field.name) ?? []) {
    const shown = field.kind === 'check' ? value : field.kind === 'radio' ? exportValues === value : value;
    doc.js.annotationStorage.setValue(id, { value: shown });
  }
  redraw();
}

// ── Setup ──

export function initEditor(isVisible) {
  setupDropZone('ed', load, false);
  initLayer();
  initSignature();
  setTool('cover');
  document.querySelectorAll('[data-tool].tool-btn').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('ed-prev').addEventListener('click', () => goTo(doc.page - 1));
  $('ed-next').addEventListener('click', () => goTo(doc.page + 1));
  $('ed-zoom-in').addEventListener('click', () => setZoom(doc.zoom * 1.25));
  $('ed-zoom-out').addEventListener('click', () => setZoom(doc.zoom / 1.25));
  $('ed-undo').addEventListener('click', undo);
  $('ed-redo').addEventListener('click', redo);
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
    if (e.target.matches('input:not([type=checkbox]):not([type=color]), textarea, select')) return;
    const key = e.key.toLowerCase();
    if (key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (key === 'y') { e.preventDefault(); redo(); }
  });

  let timer;
  new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (doc.js && isVisible() && roomFor($('ed-viewport')) !== doc.room) redraw(); }, 150);
  }).observe($('ed-viewport'));
}
