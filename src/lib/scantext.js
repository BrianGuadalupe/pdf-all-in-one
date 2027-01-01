// Changes the text of pages that are a picture. They are read, and then only what changes is touched:
// the words that stay are still the ones of the picture, moved if needed, and the new ones go in a similar font.
// Positions are in points, as seen on screen.
import { PDFDocument, PDFNumber, PDFOperator, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { loadDoc, saveClean } from './document.js';
import { findBlocks, layOut } from './paragraphs.js';
import { Reader } from './reader.js';
import { readUpright } from './scanned.js';
import { bottomFor, roomFor, similarFont } from './retext.js';
import { paintPicture, pageFacts } from './viewer.js';

const COLUMN_GAP = 1.3, SURE = 35;
/** In font sizes: small letters, tall ones, what hangs below the line. */
const SHAPES = { sans: { low: 0.53, tall: 0.72, hang: 0.21 }, serif: { low: 0.46, tall: 0.675, hang: 0.215 }, mono: { low: 0.44, tall: 0.6, hang: 0.17 } };
const FONTS = { sans: StandardFonts.Helvetica, serif: StandardFonts.TimesRoman, mono: StandardFonts.Courier };
const LOW = /^[acegmnopqrsuvwxyzçñ.,:;·-]+$/, HANGS = /[gjpqyçQ()[\]{}¿¡]/, MARKED = /[ÁÉÍÓÚÀÈÒÜÑ]/;
/** Margin around a word, in font sizes, so that none of its ink is left behind. */
const MARGIN = 0.07;

const median = list => [...list].sort((a, b) => a - b)[list.length >> 1];
const light = (d, i) => d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;

/** A rectangle as seen from one side of the page, seen from another one. */
function move({ x, y, w, h }, from, to) {
  const [ax, ay] = to.convertToViewportPoint(...from.convertToPdfPoint(x, y)), [bx, by] = to.convertToViewportPoint(...from.convertToPdfPoint(x + w, y + h));
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx), h: Math.abs(ay - by) };
}

export const isScanKey = key => /^(p:)?s/.test(key);

// ── Reading the page ──

let metrics;
/** Width of a text in each kind of font, in font sizes. */
const getMetrics = () => (metrics ??= (async () => {
  const doc = await PDFDocument.create(), out = {};
  for (const [kind, name] of Object.entries(FONTS)) {
    const font = await doc.embedFont(name), known = new Set(font.getCharacterSet());
    out[kind] = text => [...text].reduce((n, c) => n + font.widthOfTextAtSize(known.has(c.codePointAt(0)) ? c : 'n', 1), 0);
  }
  return out;
})());

/** How much of a word is below its line. */
const below = (text, { hang }) => (HANGS.test(text) ? hang : /[,;]/.test(text) ? hang * 0.67 : 0);

function sizeOf(word, shape) {
  const { low, tall } = shape;
  const up = MARKED.test(word.text) ? tall * 1.3 : LOW.test(word.text) ? low : tall;
  return word.h / (up + below(word.text, shape));
}

/** The kind of font whose letters have widths most like these. */
function kindOf(words, widths) {
  const long = words.filter(w => /^[\p{L}\d]{3,}/u.test(w.text));
  let best = { kind: 'sans', spread: Infinity };
  if (long.length < 4) return best.kind;
  for (const kind of Object.keys(FONTS)) {
    const ratios = long.map(w => Math.log(w.w / widths[kind](w.text))), middle = median(ratios), spread = median(ratios.map(r => Math.abs(r - middle)));
    if (spread < best.spread) best = { kind, spread };
  }
  return best.kind;
}

/** The ink of a word: its colour, and how thick its strokes are (in points). */
function inkOf(word, { data, width }, k) {
  const x0 = Math.max(0, Math.floor(word.x * k)), x1 = Math.min(width, Math.ceil((word.x + word.w) * k)), y0 = Math.max(0, Math.floor(word.y * k)), y1 = Math.min(data.length / 4 / width, Math.ceil((word.y + word.h) * k));
  let dark = 255, bright = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = light(data, (y * width + x) * 4); if (v < dark) dark = v; if (v > bright) bright = v; }
  const middle = (dark + bright) / 2, deep = dark + (bright - dark) * 0.25, sum = [0, 0, 0], runs = [];
  let n = 0;
  for (let y = y0; y < y1; y++) {
    let run = 0;
    for (let x = x0; x <= x1; x++) {
      const i = (y * width + x) * 4, v = x < x1 ? light(data, i) : 255;
      if (v < middle) run++; else if (run) { runs.push(run); run = 0; }
      if (v <= deep) { sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; n++; }
    }
  }
  return { color: sum.map(s => s / (n || 1) / 255), stroke: runs.length ? median(runs) / k : 0 };
}

/** Lines of letters, like the ones of a page with text. Each letter knows its word, in `show`. */
async function toLines(found, picture, k, { width, height }) {
  const widths = await getMetrics(), groups = new Map();
  for (const f of found) {
    const word = { text: f.text.normalize('NFC'), sure: f.sure, x: f.x0 * width, y: f.y0 * height, w: (f.x1 - f.x0) * width, h: (f.y1 - f.y0) * height, line: `${f.block}/${f.par}/${f.line}`, par: `${f.block}/${f.par}` };
    if (!(word.w > 0 && word.h > 0)) continue;
    if (!groups.has(word.par)) groups.set(word.par, []);
    groups.get(word.par).push(word);
  }
  const all = [...groups.values()].flat(), common = kindOf(all, widths);
  for (const words of groups.values()) {
    const kind = words.length >= 12 ? kindOf(words, widths) : common, letters = words.filter(w => /[\p{L}\d]/u.test(w.text)), size = median((letters.length ? letters : words).map(w => sizeOf(w, SHAPES[kind])));
    const stretch = Math.min(1.4, Math.max(0.7, median(words.map(w => w.w / (widths[kind](w.text) * size)))));
    for (const w of words) Object.assign(w, { kind, size, stretch, base: w.y + w.h - below(w.text, SHAPES[kind]) * size }, inkOf(w, picture, k));
  }
  const usual = median(all.filter(w => w.stroke).map(w => w.stroke / w.size)) || 0;
  for (const w of all) w.bold = w.stroke / w.size > 1.3 * usual;

  const rows = new Map();
  for (const w of all) { if (!rows.has(w.line)) rows.set(w.line, []); rows.get(w.line).push(w); }
  // How much the page leans, the same for all its lines: every pair of words of a line that are far enough has a say.
  const leans = [];
  for (const row of rows.values()) for (const a of row) for (const b of row) {
    const far = b.x + b.w / 2 - a.x - a.w / 2;
    if (far > 6 * a.size && a.sure >= SURE && b.sure >= SURE) leans.push((b.base - a.base) / far);
  }
  const lean = leans.length > 5 ? median(leans) : 0, slope = Math.abs(lean) < 0.0035 ? 0 : lean;
  // The box of a word that leans goes down to its lowest end: what matters is its middle.
  for (const w of all) w.base -= Math.abs(slope) * w.w / 2;
  const lines = [];
  let index = 0;
  for (const row of rows.values()) {
    if (median(row.map(w => w.sure)) < SURE) continue;
    let part = [];
    const close = () => {
      // Specks of the paper look like loose signs next to the words, or alone.
      const isSpeck = w => w.sure < 60 && !/[\p{L}\d]/u.test(w.text);
      while (part.length && isSpeck(part[0])) part.shift();
      while (part.length && isSpeck(part.at(-1))) part.pop();
      if (!part.some(w => w.sure >= 60 && /[\p{L}\d]/u.test(w.text))) { part = []; return; }
      const base = median(part.map(w => w.base + slope * (width / 2 - w.x - w.w / 2)));
      const letters = part.flatMap((w, n) => {
        const before = part[n - 1], total = widths[w.kind](w.text);
        let x = w.x;
        const own = Array.from(w.text, ch => { const sw = widths[w.kind](ch) / total * w.w, g = { show: w, ch, sx: x, sw, size: w.size, sy: base + slope * (x - width / 2) }; x += sw; return g; });
        return before ? [{ ch: ' ', sx: before.x + before.w, sw: w.x - before.x - before.w, size: w.size }, ...own] : own;
      });
      const { size } = part[0], x = part[0].x;
      const y = median(part.map(w => w.base)) - size * 0.95;
      lines.push({ key: `s${index++}`, text: letters.map(g => g.ch).join(''), letters, size, x, w: part.at(-1).x + part.at(-1).w - x, y, h: size * 1.25, base, bold: part.filter(w => w.bold).length / part.length });
      part = [];
    };
    for (const w of row) { if (part.length && w.x - part.at(-1).x - part.at(-1).w > COLUMN_GAP * w.size) close(); part.push(w); }
    close();
  }
  return { lines, slope };
}

// ── Changing it ──

/** Paints the paper over a part of the picture, with the colours around it. */
function paintPaper(ctx, { x, y, w, h }, cell) {
  const X = Math.max(0, Math.floor(x - cell)), Y = Math.max(0, Math.floor(y - cell)), W = Math.min(ctx.canvas.width, Math.ceil(x + w + cell)) - X, H = Math.min(ctx.canvas.height, Math.ceil(y + h + cell)) - Y;
  const image = ctx.getImageData(X, Y, W, H), { data } = image, cols = Math.max(1, Math.round(W / cell)), rows = Math.max(1, Math.round(H / cell)), cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const points = [];
    for (let py = Math.floor(r * H / rows); py < Math.floor((r + 1) * H / rows); py += 2) for (let px = Math.floor(c * W / cols); px < Math.floor((c + 1) * W / cols); px += 2) points.push((py * W + px) * 4);
    points.sort((a, b) => light(data, b) - light(data, a));
    // The lightest points are paper, without the very lightest, which are noise.
    const paper = points.slice(Math.floor(points.length * 0.1), Math.max(1, Math.ceil(points.length * 0.5)));
    cells.push([0, 1, 2].map(n => paper.reduce((s, i) => s + data[i + n], 0) / (paper.length || 1)));
  }
  const value = c => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11, usual = cells.reduce((a, c) => (value(c) > value(a) ? c : a));
  const paper = cells.map(c => (value(c) < 0.8 * value(usual) ? usual : c));
  for (let py = Math.max(0, Math.floor(y - Y)); py < Math.min(H, Math.ceil(y + h - Y)); py++) for (let px = Math.max(0, Math.floor(x - X)); px < Math.min(W, Math.ceil(x + w - X)); px++) {
    const fx = Math.min(Math.max((px + 0.5) * cols / W - 0.5, 0), cols - 1), fy = Math.min(Math.max((py + 0.5) * rows / H - 0.5, 0), rows - 1);
    const c = Math.floor(fx), r = Math.floor(fy), tx = fx - c, ty = fy - r, c2 = Math.min(c + 1, cols - 1), r2 = Math.min(r + 1, rows - 1), i = (py * W + px) * 4;
    for (let n = 0; n < 3; n++) data[i + n] = (paper[r * cols + c][n] * (1 - tx) + paper[r * cols + c2][n] * tx) * (1 - ty) + (paper[r2 * cols + c][n] * (1 - tx) + paper[r2 * cols + c2][n] * tx) * ty;
  }
  ctx.putImageData(image, X, Y);
}

/** Copies the ink of a word of the picture to another place, and takes the light of its new paper. */
function paintInk(ctx, picture, from, to) {
  const piece = document.createElement('canvas'), X = Math.round(to.x), Y = Math.round(to.y), W = Math.min(ctx.canvas.width - X, Math.ceil(to.w)), H = Math.min(ctx.canvas.height - Y, Math.ceil(to.h));
  if (W < 1 || H < 1 || X < 0 || Y < 0) return;
  piece.width = W; piece.height = H;
  const c = piece.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff';
  c.fillRect(0, 0, W, H);
  c.drawImage(picture, from.x, from.y, from.w, from.h, to.x - X, to.y - Y, to.w, to.h);
  const ink = c.getImageData(0, 0, W, H).data, under = ctx.getImageData(X, Y, W, H), { data } = under;
  const paper = [0, 1, 2].map(n => { const all = new Uint8Array(ink.length / 4); for (let i = 0; i < all.length; i++) all[i] = ink[i * 4 + n]; return Math.max(1, all.sort()[Math.floor(all.length * 0.75)]); });
  for (let i = 0; i < data.length; i += 4) for (let n = 0; n < 3; n++) data[i + n] *= Math.min(1, ink[i + n] / paper[n] / 0.9);
  ctx.putImageData(under, X, Y);
}

const op = (name, ...args) => PDFOperator.of(name, args);
const num = n => PDFNumber.of(Number(n.toFixed(4)));

export class ScanText {
  #js; #pages = new Map(); #facts = new Map(); #reader; #stop = new AbortController();
  constructor(js) { this.#js = js; }

  async #factsOf(number) {
    if (!this.#facts.has(number)) this.#facts.set(number, await pageFacts(await this.#js.getPage(number)));
    return this.#facts.get(number);
  }

  /** Whether the text of a page is in a picture. `letters` is how many can be changed without reading it. */
  async needed(number, letters, garbled) {
    if (garbled) return true;
    if (letters >= 150) return false;
    const facts = await this.#factsOf(number);
    return letters ? facts.pictureScale > 0.9 : facts.painted;
  }

  /** Reads a page, once. `known` are the lines that are not in the picture. `onProgress` is told the share downloaded. */
  read(number, known, onProgress) {
    if (!this.#pages.has(number)) {
      const reading = this.#read(number, known, onProgress);
      this.#pages.set(number, reading);
      reading.catch(() => this.#pages.delete(number));
    }
    return this.#pages.get(number);
  }

  async #read(number, known, onProgress) {
    const page = await this.#js.getPage(number), facts = await this.#factsOf(number), screen = page.getViewport({ scale: 1 });
    this.#reader ??= Reader.open({ count: 1, signal: this.#stop.signal, onProgress });
    let reader;
    try { reader = await this.#reader; } catch (err) { this.#reader = null; throw err; }
    const { words, picture, k, viewport } = await readUpright(reader, page, facts), turned = viewport.rotation !== screen.rotation;
    const { lines, slope } = await toLines(words, picture, k, viewport);
    const inKnown = l => { const r = move(l, viewport, screen), x = r.x + r.w / 2, y = r.y + r.h / 2; return known.some(o => x > o.x && x < o.x + o.w && y > o.y && y < o.y + o.h); };
    const own = lines.filter(l => !inKnown(l));
    return { slope, blocks: findBlocks(own), all: turned ? own : [...own, ...known], viewport, screen };
  }

  /** The paragraphs of a page already read, where they are seen. */
  async units(number) {
    const { blocks, viewport, screen } = await this.#pages.get(number);
    return blocks.map(b => ({ ...b, ...move(b, viewport, screen) }));
  }

  /** Returns the PDF with the changes of { id, page, key, text }, and where each one is. */
  async write(bytes, password, edits) {
    const doc = await loadDoc(bytes, password), boxes = new Map(), cache = {};
    for (const number of new Set(edits.map(e => e.page))) {
      const info = await this.#pages.get(number), { canvas, k } = await paintPicture(await this.#js.getPage(number), await this.#factsOf(number), info.viewport.rotation);
      for (const edit of edits) if (edit.page === number) { const box = await this.#change(doc, doc.getPage(number - 1), edit, info, canvas, k, cache); boxes.set(edit.id, { ...box, ...move(box, info.viewport, info.screen) }); }
      canvas.width = canvas.height = 0;
    }
    return { bytes: await saveClean(doc), boxes };
  }

  async #change(doc, page, edit, info, picture, k, cache) {
    const { all, slope, viewport } = info, near = { lines: all, pageWidth: viewport.width, pageHeight: viewport.height };
    let block = info.blocks.find(b => b.key === edit.key);
    if (block.lines.length === 1) block = { ...block, right: block.x + roomFor(block.lines[0], near) };
    const write = async ({ g, line }, text) => {
      const { kind, bold, size, stretch } = g.show, font = await similarFont(doc, cache, { mono: kind === 'mono', serif: kind === 'serif', bold, italic: false }, text);
      return { whole: true, letters: Array.from(text, ch => ({ ch, like: g, line, font, sw: font.widthOfTextAtSize(ch, size) * stretch })) };
    };
    const text = edit.text.normalize('NFC').split('\n').map(r => r.replace(/\s+/g, ' ').trim()).join('\n').trim();
    const placed = await layOut(block, text, { write, limit: bottomFor(block, near) });

    const words = new Set(block.lines.flatMap(l => l.letters).filter(g => g.show).map(g => g.show)), still = new Set(), moved = [], runs = [];
    placed.lines.forEach((line, i) => {
      if (line.same) { block.lines[i].letters.forEach(g => g.show && still.add(g.show)); return; }
      let crop = null, run = null;
      for (const { atom, x, dy, k: narrow } of line.items) {
        if (atom.g) {
          run = null;
          if (!atom.g.show) continue;
          const { sx, sw, show: word } = atom.g;
          if (crop?.word === word) { crop.to = sx + sw; continue; }
          crop = { word, from: sx, to: sx + sw, x, dy: dy + slope * (x - sx), narrow };
          moved.push(crop);
          continue;
        }
        crop = null;
        if (run?.like !== atom.like || run.font !== atom.font || Math.abs(run.end - x) > 0.01) runs.push(run = { like: atom.like, font: atom.font, x, y: atom.like.sy + dy + slope * (x - atom.like.sx), narrow, text: '' });
        run.text += atom.ch;
        run.end = x + atom.sw * narrow;
      }
    });
    const changed = [];
    for (const m of moved) if (Math.abs(m.x - m.from) < 0.05 && Math.abs(m.dy) < 0.05 && m.narrow === 1 && m.to > m.word.x + m.word.w - 0.1) still.add(m.word); else changed.push(m);

    // The picture of this part of the page, without the words that go and with the ones that move.
    const around = ({ x, y, w, h }, size) => ({ x: x - MARGIN * size, y: y - MARGIN * size, w: w + 2 * MARGIN * size, h: h + 2 * MARGIN * size });
    const gone = [...words].filter(w => !still.has(w)).map(w => ({ ...around(w, w.size), size: w.size }));
    const crops = changed.map(m => {
      const from = around({ x: m.from, y: m.word.y, w: m.to - m.from, h: m.word.h }, m.word.size);
      return { from, to: { x: m.x - MARGIN * m.word.size * m.narrow, y: from.y + m.dy, w: from.w * m.narrow, h: from.h } };
    });
    if (gone.length) {
      const parts = [...gone, ...crops.map(c => c.to)], x0 = Math.max(0, Math.floor(Math.min(...parts.map(p => p.x)) * k)), y0 = Math.max(0, Math.floor(Math.min(...parts.map(p => p.y)) * k));
      const x1 = Math.min(picture.width, Math.ceil(Math.max(...parts.map(p => p.x + p.w)) * k)), y1 = Math.min(picture.height, Math.ceil(Math.max(...parts.map(p => p.y + p.h)) * k));
      const canvas = document.createElement('canvas');
      canvas.width = x1 - x0; canvas.height = y1 - y0;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(picture, -x0, -y0);
      for (const g of gone) paintPaper(ctx, { x: g.x * k - x0, y: g.y * k - y0, w: g.w * k, h: g.h * k }, Math.max(6, g.size * k * 0.6));
      const inPoints = ({ x, y, w, h }, dx, dy) => ({ x: x * k - dx, y: y * k - dy, w: w * k, h: h * k });
      for (const { from, to } of crops) paintInk(ctx, picture, inPoints(from, 0, 0), inPoints(to, x0, y0));
      const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.93));
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error('el navegador no ha podido preparar la imagen');
      const [ox, oy] = viewport.convertToPdfPoint(x0 / k, y1 / k), [ux, uy] = viewport.convertToPdfPoint(x1 / k, y1 / k), [vx, vy] = viewport.convertToPdfPoint(x0 / k, y0 / k);
      page.drawImage(await doc.embedJpg(await blob.arrayBuffer()), { x: ox, y: oy, width: Math.hypot(ux - ox, uy - oy), height: Math.hypot(vx - ox, vy - oy), rotate: degrees(Math.atan2(uy - oy, ux - ox) * 180 / Math.PI) });
    }

    const ops = [];
    for (const { like, font, x, y, narrow, text: letters } of runs) {
      const { size, stretch, color } = like.show, [px, py] = viewport.convertToPdfPoint(x, y), [qx, qy] = viewport.convertToPdfPoint(x + 1, y + slope), unit = Math.hypot(qx - px, qy - py), cos = (qx - px) / unit, sin = (qy - py) / unit;
      ops.push(op('rg', ...color.map(num)), op('Tf', page.node.newFontDictionary(font.name, font.ref), num(size * unit)), op('Tz', num(100 * stretch * narrow)),
        op('Tm', ...[cos, sin, -sin, cos, px, py].map(num)), op('Tj', font.encodeText(letters)));
    }
    if (ops.length) page.pushOperators(op('q'), op('BT'), op('Tr', PDFNumber.of(0)), op('Tc', PDFNumber.of(0)), op('Tw', PDFNumber.of(0)), ...ops, op('ET'), op('Q'));

    const { tight } = placed, rows = placed.lines;
    if (!rows.length) return { x: block.x, y: block.y, w: block.size, h: block.size * 1.25, tight };
    const x = Math.min(...rows.map(l => l.x));
    return { x, y: block.y, w: Math.max(...rows.map(l => l.x + l.w)) - x, h: rows.at(-1).base + 0.3 * block.size - block.y, tight };
  }

  close() { this.#stop.abort(); }
}
