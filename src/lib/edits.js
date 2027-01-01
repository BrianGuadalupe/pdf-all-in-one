// Writes the editor's changes into a PDF.
import { PDFTextField, PDFCheckBox, PDFDropdown, PDFRadioGroup, PDFOptionList, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { getBinary } from './assets.js';
import { loadDoc, replaceWithImages, saveClean } from './document.js';
import { openBytes, closeDoc, renderPage } from './viewer.js';

export const LINE_HEIGHT = 1.2;
/** Same shapes and widths as the Helvetica written to the PDF, so the screen matches the result. */
export const SCREEN_FONT = '"Liberation Sans", Arial, Helvetica, sans-serif';
/** Distance from the top of a line to its baseline, in font sizes (Liberation Sans: ascent .905, descent .212). */
const BASELINE = (LINE_HEIGHT - 1.117) / 2 + 0.905;
export const COVER_PADDING = 2;

/** Right-to-left and joined scripts need the browser's text layout. */
const NEEDS_LAYOUT = /[\u0300-\u036f\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u200d\ufb1d-\ufefc]/;

class Writer {
  #fonts = {}; #images = new Map();
  constructor(doc) { this.doc = doc; doc.registerFontkit(fontkit); }

  /** Helvetica if it has the letters, Liberation Sans if not, and null if neither does (emoji, Chinese…). */
  async fontFor(text) {
    const helvetica = (this.#fonts.helvetica ??= await this.doc.embedFont(StandardFonts.Helvetica));
    const line = text.replace(/\s/g, ' ');
    // Checked here because pdf-lib writes "?" in place of the letters a font does not have.
    const known = (this.#fonts.known ??= new Set(helvetica.getCharacterSet()));
    if ([...line].every(c => known.has(c.codePointAt(0)))) return helvetica;
    if (NEEDS_LAYOUT.test(line)) return null;
    const bytes = await getBinary('LiberationSans-Regular.ttf');
    this.#fonts.glyphs ??= fontkit.create(bytes);
    if (![...line].every(c => this.#fonts.glyphs.hasGlyphForCodePoint(c.codePointAt(0)))) return null;
    return (this.#fonts.liberation ??= await this.doc.embedFont(bytes, { subset: true }));
  }

  async image({ type, bytes }) {
    if (!this.#images.has(bytes)) this.#images.set(bytes, await (type === 'image/jpeg' ? this.doc.embedJpg(bytes) : this.doc.embedPng(bytes)));
    return this.#images.get(bytes);
  }

  /** `viewport` is the page at scale 1 as seen on screen: it knows about rotated and cropped pages. */
  async paint(edit, viewport, assets, { cover = true, content = true } = {}) {
    const page = this.doc.getPage(edit.page - 1);
    const at = (x, y) => viewport.convertToPdfPoint(x, y);
    const [ox, oy] = at(0, 0), [ux, uy] = at(1, 0);
    const k = Math.hypot(ux - ox, uy - oy), rotate = degrees(Math.atan2(uy - oy, ux - ox) * 180 / Math.PI);
    const box = (x, y, w, hh) => { const [px, py] = at(x, y + hh); return { x: px, y: py, width: w * k, height: hh * k, rotate }; };

    if (edit.type === 'cover' && cover) page.drawRectangle({ ...box(edit.x, edit.y, edit.w, edit.h), color: rgb(1, 1, 1), borderWidth: 0 });
    if (!content) return;
    if (edit.type === 'image') page.drawImage(await this.image(assets.get(edit.asset)), box(edit.x, edit.y, edit.w, edit.h));
    if (!edit.text) return;

    const { x, y } = textOrigin(edit);
    const font = await this.fontFor(edit.text);
    const color = rgb(...[1, 3, 5].map(i => parseInt(edit.color.slice(i, i + 2), 16) / 255));
    for (const [i, line] of edit.text.split('\n').entries()) {
      if (!line.trim()) continue;
      const top = y + i * edit.size * LINE_HEIGHT;
      if (font) {
        const [px, py] = at(x, top + BASELINE * edit.size);
        page.drawText(line, { x: px, y: py, size: edit.size * k, font, color, rotate });
      } else {
        const pic = await textPicture(line, edit);
        page.drawImage(await this.doc.embedPng(pic.png), box(x, top, pic.w, pic.h));
      }
    }
  }
}

function textOrigin(edit) {
  if (edit.type === 'text') return { x: edit.x, y: edit.y };
  const height = edit.text.split('\n').length * edit.size * LINE_HEIGHT;
  return { x: edit.x + COVER_PADDING, y: edit.y + (edit.h - height) / 2 };
}

const measure = document.createElement('canvas').getContext('2d');
function textWidth(text, size) {
  measure.font = `${size}px ${SCREEN_FONT}`;
  return Math.max(...text.split('\n').map(l => measure.measureText(l).width));
}

const toBytes = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob(
  async b => (b ? resolve(new Uint8Array(await b.arrayBuffer())) : reject(new Error('el navegador no pudo crear la imagen'))), type, quality));

/** Last resort for characters no embedded font has: the browser draws them. */
async function textPicture(line, { size, color }) {
  const scale = 4, w = textWidth(line, size) + 2, h = size * LINE_HEIGHT;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale); canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.font = `${size}px ${SCREEN_FONT}`; ctx.fillStyle = color;
  ctx.fillText(line, 0, BASELINE * size);
  return { png: await toBytes(canvas, 'image/png'), w: canvas.width / scale, h: canvas.height / scale };
}

function bounds(e) {
  const own = { x0: e.x, y0: e.y, x1: e.x + (e.w || 0), y1: e.y + (e.h || 0) };
  if (!e.text) return own;
  const { x, y } = textOrigin(e);
  return {
    x0: Math.min(own.x0, x), y0: Math.min(own.y0, y),
    x1: Math.max(own.x1, x + textWidth(e.text, e.size)),
    y1: Math.max(own.y1, y + e.text.split('\n').length * e.size * LINE_HEIGHT),
  };
}
const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// ── Form fields ──

export function describeField(field) {
  const base = { name: field.getName(), readOnly: field.isReadOnly() };
  if (field instanceof PDFTextField) {
    let value = '';
    try { value = field.getText() ?? ''; } catch { /* rich text: shown empty */ }
    return { ...base, kind: 'text', value, multiline: field.isMultiline(), maxLength: field.getMaxLength() };
  }
  if (field instanceof PDFCheckBox) return { ...base, kind: 'check', value: field.isChecked() };
  if (field instanceof PDFDropdown) return { ...base, kind: 'select', value: field.getSelected()[0] ?? '', options: field.getOptions() };
  if (field instanceof PDFRadioGroup) return { ...base, kind: 'radio', value: field.getSelected() ?? '', options: field.getOptions() };
  if (field instanceof PDFOptionList) return { ...base, kind: 'list', value: field.getSelected()[0] ?? '', options: field.getOptions() };
  return { ...base, kind: 'other' };
}

async function fillForm(doc, writer, values) {
  const form = doc.getForm();
  for (const [name, value] of values) {
    const field = form.getField(name);
    if (field instanceof PDFCheckBox) { if (value) field.check(); else field.uncheck(); continue; }
    if (field instanceof PDFTextField) {
      if (field.isRichFormatted()) field.disableRichFormatting();
      field.setText(value || undefined);
    } else if (value) field.select(value);
    else field.clear();
    if (field instanceof PDFRadioGroup) continue;
    const font = await writer.fontFor(value);
    if (!font) throw new Error(`el campo «${name}» tiene caracteres que no se pueden guardar en un formulario (por ejemplo, emojis)`);
    field.updateAppearances(font);
  }
}

// ── Save ──

const REDACTION_DPI = 200;

async function pagePicture(js, index) {
  const page = await js.getPage(index + 1), canvas = document.createElement('canvas');
  await renderPage(page, canvas, { scale: REDACTION_DPI / 72, rotation: 0 }).promise;
  return { jpeg: await toBytes(canvas, 'image/jpeg', 0.92), view: page.view };
}

/**
 * With `erase`, pages with covers become pictures, so that what is under a cover no longer exists
 * in the file. Without it, covers are only painted on top.
 */
export async function applyEdits({ bytes, password, js, edits: all, assets, formValues, erase }) {
  const edits = all.filter(e => e.type !== 'line'); // those are already in `bytes`
  const viewports = new Map();
  for (const { page } of edits) if (!viewports.has(page)) viewports.set(page, (await js.getPage(page)).getViewport({ scale: 1 }));
  const paint = (writer, edit, parts) => writer.paint(edit, viewports.get(edit.page), assets, parts);

  let doc = await loadDoc(bytes, password), writer = new Writer(doc);
  if (formValues.size) await fillForm(doc, writer, formValues);

  const covered = erase ? [...new Set(edits.filter(e => e.type === 'cover').map(e => e.page))].sort((a, b) => a - b) : [];
  if (!covered.length) {
    for (const edit of edits) await paint(writer, edit);
    return saveClean(doc);
  }

  // Text or images placed under a later cover must disappear too, so they go into the picture.
  const buried = new Set(edits.filter((e, i) => edits.some((c, j) =>
    j > i && c.type === 'cover' && c.page === e.page && overlap(bounds(e), { x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }))));
  const inPicture = e => covered.includes(e.page);
  for (const edit of edits.filter(inPicture)) await paint(writer, edit, { cover: true, content: buried.has(edit) });
  const draft = await saveClean(doc);

  const draftJs = await openBytes(draft);
  try {
    doc = await loadDoc(draft);
    await replaceWithImages(doc, covered.map(p => p - 1), i => pagePicture(draftJs, i));
  } finally { closeDoc(draftJs); }
  writer = new Writer(doc);
  for (const edit of edits) {
    if (!inPicture(edit)) await paint(writer, edit);
    else if (!buried.has(edit)) await paint(writer, edit, { cover: false });
  }
  return saveClean(doc);
}
