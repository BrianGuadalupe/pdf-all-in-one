// Changes the text a PDF already has: takes the old letters out of the page and writes the new ones
// in their place, with the font of the document whenever it has the letters needed.
import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, PDFStream, StandardFonts, decodePDFRawStream } from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { getBinary } from './assets.js';
import { instructions, splice } from './content.js';
import { loadDoc, saveClean } from './document.js';
import { findBlocks, layOut } from './paragraphs.js';
import { glyphRuns } from './viewer.js';

const N = name => PDFName.of(name);
const IDENTITY = [1, 0, 0, 1, 0, 0];
/** Applies `m` first and `n` after. */
const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
const num = n => String(Number(n.toFixed(5)));
const hex = code => Array.from(code, b => b.toString(16).padStart(2, '0')).join('');

/** In font sizes. A wider gap with no letter is a space; a much wider one, another column. */
const SPACE_GAP = 0.15, COLUMN_GAP = 1.3, NEW_SPACE = 0.25;
/** A line that grows is narrowed down to this to stay in its place. */
const NARROWEST = 0.82;
/** Against the size of the line, below this a letter is a note or an index. */
const SMALL = 0.8;
const COMPLEX = /[\u0590-\u08ff\u0900-\u0eff\ufb1d-\ufefc]/; // scripts whose letters change shape or order
const UNREADABLE = /[\u0000-\u001f\u007f-\u009f\ue000-\uf8ff\ufffd]/;
const clean = s => s.replace(/[\ufb00-\ufb06]/g, c => c.normalize('NFKC')).replace(/[\u00a0\u2000-\u200a\u202f]/g, ' ').replace(/[\u00ad\u200b]/g, '');

// ── Reading ──

function streamBytes(stream) {
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  return stream.getUnencodedContents?.() ?? stream.getContents();
}

function pageBytes(doc, node) {
  const contents = doc.context.lookup(node.get(N('Contents')));
  const streams = (contents instanceof PDFArray ? contents.asArray().map(r => doc.context.lookup(r)) : [contents]).filter(s => s instanceof PDFStream);
  return joined(streams.map(streamBytes));
}
function joined(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0)).fill(10);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length + 1; }
  return out;
}

const sub = (resources, kind, name) => {
  const dict = resources?.lookup(N(kind));
  return dict instanceof PDFDict ? dict.get(N(name)) : undefined;
};

/** Every instruction that writes text, in the order PDF.js reads them, with the state it is written in. */
function readShows(doc, node) {
  const shows = [], fonts = new Map();
  const fontOf = (resources, name) => {
    const ref = sub(resources, 'Font', name), dict = doc.context.lookup(ref);
    if (!(dict instanceof PDFDict)) return null;
    const key = ref instanceof PDFRef ? ref.toString() : dict;
    if (!fonts.has(key)) fonts.set(key, describeFont(doc, dict, ref, key));
    return fonts.get(key);
  };

  const walk = (container, inherited, marked, depth) => {
    let s = { ...inherited }, tm = IDENTITY, tlm = IDENTITY;
    const stack = [], open = [...marked];
    const nextLine = (x, y) => { tlm = mul([1, 0, 0, 1, x, y], tlm); tm = tlm; };
    for (const { op, args: a, start, end } of instructions(container.bytes)) {
      switch (op) {
        case 'q': stack.push(s); s = { ...s }; break;
        case 'Q': s = stack.pop() ?? s; break;
        case 'cm': if (a.length >= 6) s.ctm = mul(a.slice(-6), s.ctm); break;
        case 'BT': tm = tlm = IDENTITY; break;
        case 'Tc': s.tc = a[0]; break;
        case 'Tw': s.tw = a[0]; break;
        case 'Tz': s.th = a[0] / 100; break;
        case 'TL': s.leading = a[0]; break;
        case 'Ts': s.rise = a[0]; break;
        case 'Tr': s.mode = a[0]; break;
        case 'Tf': s.font = fontOf(container.resources, a[0]?.name); s.fontName = a[0]?.name; s.size = a[1]; break;
        case 'gs': {
          const font = doc.context.lookup(sub(container.resources, 'ExtGState', a[0]?.name))?.get?.(N('Font'));
          if (font) { s.font = null; s.fontName = ''; }
          break;
        }
        case 'Td': nextLine(a[0], a[1]); break;
        case 'TD': s.leading = -a[1]; nextLine(a[0], a[1]); break;
        case 'Tm': if (a.length >= 6) tm = tlm = a.slice(-6); break;
        case 'T*': nextLine(0, -s.leading); break;
        case 'BMC': open.push(null); break;
        case 'BDC': open.push(a[1]?.spans?.ActualText ? { container, span: a[1].spans.ActualText } : null); break;
        case 'EMC': open.pop(); break;
        case 'Do': {
          const form = doc.context.lookup(sub(container.resources, 'XObject', a[0]?.name));
          if (!(form instanceof PDFStream) || form.dict.get(N('Subtype')) !== N('Form') || depth > 12) break;
          const matrix = form.dict.lookup(N('Matrix'));
          const own = form.dict.lookup(N('Resources'));
          walk({ form, bytes: streamBytes(form), resources: own instanceof PDFDict ? own : container.resources, parent: container, at: { start, end }, changes: [] },
            { ...s, ctm: matrix instanceof PDFArray ? mul(matrix.asArray().map(n => doc.context.lookup(n).asNumber()), s.ctm) : s.ctm }, open, depth + 1);
          break;
        }
        case "'": case '"': case 'Tj': case 'TJ': {
          let before = '';
          if (op === '"') { [s.tw, s.tc] = a; before = `${num(s.tw)} Tw ${num(s.tc)} Tc `; }
          if (op === "'" || op === '"') { nextLine(0, -s.leading); before += 'T* '; }
          const items = op === 'TJ' ? a[0] : [a.at(-1)];
          if (s.fontName === undefined || !Array.isArray(items)) break; // PDF.js ignores these too
          const show = { index: shows.length, container, start, end, before, items, state: { ...s }, tm, tlm, actual: open.filter(Boolean) };
          shows.push(show);
          show.moved = total => { tm = mul([1, 0, 0, 1, total, 0], show.tm); };
          onShow(show);
          break;
        }
        default:
      }
    }
  };
  let onShow = () => {};
  const resources = node.getInheritableAttribute ? doc.context.lookup(node.getInheritableAttribute(N('Resources'))) : node.Resources();
  return { shows, run(handler) {
    onShow = handler;
    const root = { node, bytes: pageBytes(doc, node), resources, changes: [] };
    walk(root, { ctm: IDENTITY, tc: 0, tw: 0, th: 1, leading: 0, rise: 0, mode: 0, size: 0 }, [], 0);
    return root;
  } };
}

function describeFont(doc, dict, ref, key) {
  const name = dict.lookup(N('BaseFont'))?.decodeText?.() ?? '';
  const inner = doc.context.lookup(dict.lookup(N('DescendantFonts'))?.get?.(0)) ?? dict;
  const descriptor = inner.lookup(N('FontDescriptor')), flags = descriptor?.lookup?.(N('Flags'))?.asNumber?.() ?? 0;
  const included = ['FontFile', 'FontFile2', 'FontFile3'].some(k => descriptor?.has?.(N(k)));
  const encoding = dict.get(N('Encoding')), type = dict.get(N('Subtype'));
  const plain = name.replace(/^[A-Z]{6}\+/, '');
  const font = {
    key, ref, plain,
    // Every reader has these, so the similar font is in fact the same one.
    standard: !included && /^(helvetica|arial|times|courier)/i.test(plain),
    usable: type !== N('Type3') && !/-V$/.test(encoding instanceof PDFName ? encoding.decodeText() : ''),
    bold: /bold|black|heavy|demi/i.test(plain) || !!(flags & 0x40000),
    italic: /ital|obli/i.test(plain) || !!(flags & 64),
    mono: !!(flags & 1) || /cour|mono|consol/i.test(plain),
    serif: !!(flags & 2) || /times|roman|georgia|garamond|cambria|minion|^CMR|^SFRM/i.test(plain),
    letters: new Map(),
  };
  // A font included whole can write any Western letter; a cut down one, only those already in use.
  const widths = dict.lookup(N('Widths'));
  if (font.usable && plain === name && encoding === N('WinAnsiEncoding') && widths instanceof PDFArray) {
    const first = dict.lookup(N('FirstChar'))?.asNumber() ?? 0;
    for (let i = 0; i < widths.size(); i++) {
      const width = doc.context.lookup(widths.get(i))?.asNumber?.(), code = first + i;
      const ch = new TextDecoder('windows-1252').decode(Uint8Array.of(code));
      if (width > 0 && code >= 32 && !UNREADABLE.test(ch)) font.letters.set(ch, { code: [code], width });
    }
  }
  return font;
}

/** Text and position of every letter of a page, and the lines they make. */
function readPage(doc, node, { runs, transform, width: pageWidth, height: pageHeight }) {
  const reader = readShows(doc, node), letters = [], fonts = new Map();
  const root = reader.run(show => {
    const { state: s } = show, glyphs = runs[show.index] ?? [], font = s.font;
    const text = show.items.filter(i => i instanceof Uint8Array);
    const count = glyphs.filter(g => typeof g === 'object').length, size = text.reduce((n, t) => n + t.length, 0);
    const width = size === count ? 1 : size === count * 2 ? 2 : 0;
    const view = mul(mul(show.tm, s.ctm), transform);
    let x = 0, item = 0, at = 0;
    const codes = text.flatMap(t => (width ? Array.from({ length: t.length / width }, (_, i) => t.subarray(i * width, (i + 1) * width)) : []));
    show.view = view;
    show.glyphs = [];
    let kern = 0;
    for (const g of glyphs) {
      if (typeof g === 'number') { x -= g / 1000 * s.size * s.th; kern += g; continue; }
      if (!g) continue;
      const advance = (g.width / 1000 * s.size + s.tc + (g.isSpace ? s.tw : 0)) * s.th;
      const glyph = { show, i: at, x, advance, kern, code: codes[item++], ch: clean(g.unicode ?? ''), soft: g.unicode === '\u00ad', sx: view[0] * x + view[2] * s.rise + view[4], sw: view[0] * advance, sy: view[1] * x + view[3] * s.rise + view[5], size: Math.abs(s.size * view[3]) };
      show.glyphs[at++] = glyph;
      kern = 0;
      x += advance;
      if (width && font?.usable && glyph.ch && !font.letters.has(glyph.ch) && g.width > 0) font.letters.set(glyph.ch, { code: glyph.code, width: g.width });
    }
    show.total = x;
    show.moved(x);
    if (font) fonts.set(font.key, font);
    const upright = Math.abs(view[1]) < 0.02 * Math.abs(view[0]) && view[0] * s.size > 0 && view[3] * s.size < 0;
    show.editable = !!width && !!font?.usable && s.mode < 3 && upright;
    if (show.editable) letters.push(...show.glyphs);
  });
  const all = letters.filter(g => g.ch.trim() || UNREADABLE.test(g.ch));
  if (reader.shows.length !== runs.length) return { lines: [], fonts, root, pageWidth, pageHeight };
  return { lines: findLines(letters), garbled: all.filter(g => UNREADABLE.test(g.ch)).length > all.length / 3, fonts, root, pageWidth, pageHeight };
}

function findLines(letters) {
  const rows = [];
  for (const g of letters.filter(l => l.size > 0.5).sort((a, b) => a.sy - b.sy)) {
    const row = rows.at(-1);
    if (row && g.sy - row.y < 0.2 * Math.min(g.size, row.size)) row.letters.push(g);
    else rows.push({ y: g.sy, size: g.size, letters: [g] });
  }
  return withSmallLetters(rows.flatMap(row => toLines(row.letters, row.y)));
}

/** The lines in a row of letters, which is more than one when there are columns. */
function toLines(letters, y) {
  const lines = [];
  let line = [], last = null;
  const close = () => {
    while (line.length && !line.at(-1).ch.trim() && !line.at(-1).soft) line.pop();
    const text = line.map(g => g.ch).join('');
    if (text.trim() && !COMPLEX.test(text) && !UNREADABLE.test(text)) {
      const size = Math.max(...line.filter(g => g.show).map(g => g.size)), x = line[0].sx;
      const first = line.find(g => g.show), main = line.filter(g => g.show && g.size > SMALL * size), bold = main.filter(g => g.show.state.font.bold).length / main.length;
      const base = main.map(g => g.sy).sort((a, b) => a - b)[main.length >> 1];
      lines.push({ key: `${first.show.index}:${first.i}`, text, letters: line, size, x, w: line.at(-1).sx + line.at(-1).sw - x, y: y - size * 0.95, h: size * 1.25, base, bold });
    }
    line = []; last = null;
  };
  for (const g of [...letters].sort((a, b) => a.sx - b.sx)) {
    // Some programs make bold letters by writing them twice.
    if (last && g.ch === last.ch && g.sx - last.sx < 0.12 * g.size && g.show !== last.show) { (last.twins ??= []).push(g); continue; }
    const gap = last ? g.sx - (last.sx + last.sw) : 0;
    if (last && gap > COLUMN_GAP * g.size) close();
    if (!line.length && !g.ch.trim()) continue;
    if (last && gap > SPACE_GAP * g.size && last.ch !== ' ' && g.ch !== ' ') line.push({ ch: ' ', sx: last.sx + last.sw, sw: gap, size: g.size });
    line.push(g);
    last = g;
  }
  close();
  return lines;
}

/** Notes like ¹ or ª are written a bit higher, or lower, but belong to the line they are in. */
function withSmallLetters(lines) {
  const own = l => l.letters.filter(g => g.show), out = new Set(lines);
  for (const small of lines) {
    const host = lines.find(l => out.has(l) && l !== small && small.size < SMALL * l.size && small.base > l.base - 0.65 * l.size && small.base < l.base + 0.3 * l.size
      && small.x >= l.x && small.x <= l.x + l.w + 0.35 * l.size);
    if (!host) continue;
    const letters = own(host), end = small.x + small.w;
    if (letters.some(g => g.ch.trim() && Math.min(g.sx + g.sw, end) - Math.max(g.sx, small.x) > 0.3 * Math.min(g.sw, small.w))) continue;
    const joined = toLines([...letters, ...own(small)], host.y + host.size * 0.95);
    if (joined.length !== 1) continue;
    out.delete(small);
    Object.assign(host, joined[0]);
  }
  return [...out];
}

// ── Writing ──

const STANDARD = {
  sans: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
  serif: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
  mono: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
};

/** A font like the original one, for letters it does not have. */
async function similarFont(doc, cache, font, text) {
  const name = STANDARD[font.mono ? 'mono' : font.serif ? 'serif' : 'sans'][(font.bold ? 1 : 0) + (font.italic ? 2 : 0)];
  cache[name] ??= await doc.embedFont(StandardFonts[name]);
  const known = new Set(cache[name].getCharacterSet());
  if ([...text].every(c => known.has(c.codePointAt(0)))) return cache[name];
  const bytes = await getBinary('LiberationSans-Regular.ttf');
  cache.glyphs ??= fontkit.create(bytes);
  const missing = [...text].find(c => !cache.glyphs.hasGlyphForCodePoint(c.codePointAt(0)));
  if (missing) throw new Error(`no se puede escribir «${missing}» dentro del texto del PDF. Prueba con «Escribir»`);
  doc.registerFontkit(fontkit);
  return (cache.liberation ??= await doc.embedFont(bytes, { subset: true }));
}

/** What stays at the start and at the end of a line, and what is new in the middle. */
function compare(line, text) {
  const { letters } = line;
  let start = 0, from = 0;
  while (start < letters.length && text.startsWith(letters[start].ch, from)) from += letters[start++].ch.length;
  let end = letters.length, to = text.length;
  while (end > start && to - letters[end - 1].ch.length >= from && text.endsWith(letters[end - 1].ch, to)) to -= letters[--end].ch.length;
  return { start, end, added: text.slice(from, to) };
}

/** Width a line can take without reaching what is at its right, or the margin of the page. */
function roomFor(line, { lines, pageWidth }) {
  const beside = lines.filter(l => l !== line && l.x > line.x + line.w * 0.5 && l.y < line.y + line.h * 0.8 && l.y + l.h * 0.8 > line.y);
  const end = beside.length ? Math.min(...beside.map(l => l.x)) - line.size * 0.5 : Math.max(pageWidth - Math.min(...lines.map(l => l.x)), ...lines.map(l => l.x + l.w));
  return Math.max(end - line.x, line.w);
}

const mark = (g, change) => { for (const one of [g, ...(g.twins ?? [])]) if (one.show) { change(one); one.show.changed = true; } };

/** How far down the text of a block can go: to what is written below, or to the margin of the page. */
function bottomFor(block, { lines, pageHeight }) {
  const last = block.lines.at(-1), below = lines.filter(l => !block.lines.includes(l) && l.base > last.base + 0.3 * last.size && l.x < Math.max(block.right, block.x + block.w) && l.x + l.w > block.x);
  return Math.min(pageHeight - 2 * block.size, ...below.map(l => l.base - 0.8 * l.size));
}

export class PageText {
  #js; #bytes; #password; #pages = new Map(); #doc;
  constructor({ js, bytes, password }) { this.#js = js; this.#bytes = bytes; this.#password = password; }

  #glyphs(page) {
    if (!this.#pages.has(page)) this.#pages.set(page, glyphRuns(this.#js, page));
    return this.#pages.get(page);
  }

  /** Lines that can be changed, with their place on the page as seen on screen. */
  async #read(page) {
    this.#doc ??= loadDoc(this.#bytes, this.#password);
    const doc = await this.#doc;
    return readPage(doc, doc.getPage(page - 1).node, await this.#glyphs(page));
  }

  /**
   * What can be changed: paragraphs, or single lines if not `whole`. What is already changed (`keys`) stays as it was taken.
   * A page is `garbled` when the PDF does not say which letters are most of the ones it draws.
   */
  async units(page, whole, keys) {
    const { lines, garbled } = await this.#read(page);
    const units = findBlocks(lines).flatMap(block => {
      const together = keys.has(block.key) || (whole && !block.lines.some(l => keys.has(l.key)));
      return together ? [block] : block.lines;
    });
    return { units, garbled };
  }

  /** Returns the PDF with the lines changed. `edits` is a list of { id, page, key, text }. */
  async write(edits) {
    const doc = await loadDoc(this.#bytes, this.#password), cache = {}, read = new Map(), boxes = new Map();
    const open = async page => {
      if (!read.has(page)) read.set(page, readPage(doc, doc.getPage(page - 1).node, await this.#glyphs(page)));
      return read.get(page);
    };
    for (const page of new Set(edits.map(e => e.page))) await open(page);

    /** The document's own font, or another copy of it with more letters, if it can write `text`. */
    const ownFont = async (font, text, near) => {
      const wanted = [...new Set(text.replaceAll(' ', ''))];
      const find = () => {
        const same = [...read.values()].flatMap(p => [...p.fonts.values()]).filter(f => f.usable && f.plain === font.plain);
        return [font, ...same].find(f => wanted.every(c => f.letters.has(c)));
      };
      let found = find();
      const total = doc.getPageCount();
      for (let d = 1; !found && d < total && d <= 20; d++) {
        for (const page of [near - d, near + d]) if (page >= 1 && page <= total) await open(page);
        // The same font object is described once per page: share what each page knows.
        for (const p of read.values()) for (const f of p.fonts.values()) if (f.key === font.key) f.letters.forEach((v, k) => { if (!font.letters.has(k)) font.letters.set(k, v); });
        found = find();
      }
      return found;
    };

    /** New letters for a word, like the letter `atom`. */
    const lettersFor = near => async ({ g, line }, text) => {
      const { state, view } = g.show, scale = view[0] * state.th, font = await ownFont(state.font, text, near);
      const other = font ? null : await similarFont(doc, cache, state.font, text);
      return {
        whole: !!other, similar: !!other && (!state.font.standard || other === cache.liberation),
        letters: Array.from(text, ch => {
          const own = font?.letters.get(ch);
          return { ch, like: g, line, font: other ?? font, code: own?.code, sw: ((own ? own.width / 1000 : other.widthOfTextAtSize(ch, 1)) * state.size + state.tc) * scale };
        }),
      };
    };

    for (const edit of edits) {
      const page = read.get(edit.page);
      page.blocks ??= findBlocks(page.lines);
      const block = page.blocks.find(b => b.key === edit.key), line = block?.lines[0] ?? page.lines.find(l => l.key === edit.key);
      if (!line) throw new Error('no se encuentra el texto en la página');
      if (block?.lines.length > 1 || /\n/.test(edit.text)) { boxes.set(edit.id, await this.#paragraph(block, edit, page, lettersFor)); continue; }
      const text = clean(edit.text).replace(/\s+/g, ' ').trim(), { letters } = line, big = g => g.show && g.size > SMALL * line.size;
      let { start, end, added } = compare(line, text);
      const model = letters.slice(start, end).find(g => big(g) && g.ch !== ' ') ?? letters.slice(0, start).findLast(big) ?? letters.slice(end).find(big);
      const { state } = model.show;
      let font = added.trim() ? await ownFont(state.font, added, edit.page) : state.font, other = null, similar = false;
      if (!font) {
        // One strange letter in a word looks worse than the whole word in a similar font.
        while (start > 0 && letters[start - 1].ch !== ' ' && !/^\s/.test(added)) added = letters[--start].ch + added;
        while (end < letters.length && letters[end].ch !== ' ' && !/\s$/.test(added)) added += letters[end++].ch;
        other = await similarFont(doc, cache, state.font, added);
        similar = !state.font.standard || other === cache.liberation;
      }

      const scale = model.show.view[0], begin = start > 0 ? letters[start - 1].sx + letters[start - 1].sw : letters[0].sx;
      const extra = code => (state.tc + (code?.length === 1 && code[0] === 32 ? state.tw : 0)) * state.th;
      let width = 0, code = '';
      if (other) {
        code = `[${other.encodeText(added)}]`;
        // Letter by letter: measured together, they would include a kerning that is not written.
        width = [...added].reduce((sum, c) => sum + other.widthOfTextAtSize(c, 1), 0) * state.size * state.th + [...added].length * state.tc * state.th + (other === cache.liberation ? 0 : added.split(' ').length - 1) * state.tw * state.th;
      } else if (added) {
        for (const c of added) {
          const letter = font.letters.get(c);
          if (letter) { code += `<${hex(letter.code)}>`; width += letter.width / 1000 * state.size * state.th + extra(letter.code); }
          else { code += `${num(-NEW_SPACE * 1000)} `; width += NEW_SPACE * state.size * state.th; }
        }
        code = `[${code}]`;
      }
      const shift = end < letters.length ? begin + width * scale - letters[end].sx : 0;
      const right = end < letters.length ? letters.at(-1).sx + letters.at(-1).sw + shift : added ? begin + width * scale : begin;
      const needed = right - line.x, room = roomFor(line, page);
      // Too long for its place: it goes on in the next line, if there is room for one.
      if (block && needed * NARROWEST > room && line.base + block.pitch + 0.25 * line.size <= bottomFor(block, page)) {
        boxes.set(edit.id, await this.#paragraph({ ...block, right: line.x + room }, edit, page, lettersFor));
        continue;
      }
      const k = needed > room ? Math.max(NARROWEST, room / needed) : 1;
      // Everything in the line goes from x to a + k·x.
      const move = by => ({ k, a: line.x * (1 - k) + k * by, dy: 0 });
      if (added) (model.show.added ??= []).push({ x: move(0).a + k * begin, k, dy: 0, code, font: other ?? font });
      letters.slice(start, end).forEach(g => mark(g, one => { one.gone = true; }));
      if (k < 1) letters.slice(0, start).forEach(g => mark(g, one => { one.move = move(0); }));
      if (k < 1 || Math.abs(shift) > 0.001) { const moved = move(shift); letters.slice(end).forEach(g => mark(g, one => { one.move = moved; })); }
      model.show.changed = true;
      boxes.set(edit.id, { x: line.x, w: Math.max(needed * k, line.size), similar, tight: needed * k > room + line.size * 0.2 });
    }

    for (const page of new Set(edits.map(e => e.page))) this.#rewrite(doc, doc.getPage(page - 1).node, read.get(page));
    return { bytes: await saveClean(doc), boxes };
  }

  /** Writes the new text of a paragraph, going on in the next line wherever needed. */
  async #paragraph(block, edit, page, lettersFor) {
    const text = clean(edit.text).split('\n').map(r => r.replace(/\s+/g, ' ').trim()).join('\n').trim(), write = lettersFor(edit.page);
    let similar = false;
    const { lines, tight } = await layOut(block, text, { limit: bottomFor(block, page), write: async (...args) => { const made = await write(...args); similar ||= made.similar; return made; } });
    const kept = new Set(), moves = new Map();
    lines.forEach((line, i) => {
      if (line.same) { block.lines[i].letters.forEach(g => kept.add(g)); return; }
      let piece = null;
      for (const { atom, x, dy, k } of line.items) {
        if (atom.g) {
          const a = x - k * atom.g.sx, key = [k, a.toFixed(3), dy.toFixed(3)].join();
          if (!moves.has(key)) moves.set(key, { k, a, dy });
          kept.add(atom.g);
          if (k !== 1 || Math.abs(a) > 0.001 || Math.abs(dy) > 0.001) mark(atom.g, one => { one.move = moves.get(key); });
          piece = null;
          continue;
        }
        if (piece?.like !== atom.like || piece.font !== atom.font || Math.abs(piece.end - x) > 0.01) {
          piece = { like: atom.like, font: atom.font, x, dy, k, letters: [] };
          (atom.like.show.added ??= []).push(piece);
          atom.like.show.changed = true;
        }
        piece.letters.push(atom);
        piece.end = x + atom.sw * k;
        piece.code = `[${atom.code ? piece.letters.map(l => `<${hex(l.code)}>`).join('') : atom.font.encodeText(piece.letters.map(l => l.ch).join(''))}]`;
      }
    });
    for (const line of block.lines) for (const g of line.letters) if (g.show && !kept.has(g)) mark(g, one => { one.gone = true; });
    if (!lines.length) return { x: block.x, y: block.y, w: block.size, h: block.size * 1.25, similar, tight };
    const x = Math.min(...lines.map(l => l.x));
    return { x, y: block.y, w: Math.max(...lines.map(l => l.x + l.w)) - x, h: lines.at(-1).base + 0.3 * block.size - block.y, similar, tight };
  }

  #rewrite(doc, node, { lines }) {
    const shows = new Set(lines.flatMap(l => l.letters).flatMap(g => [g, ...(g.twins ?? [])]).map(g => g.show).filter(s => s?.changed));
    const fontName = (container, font) => {
      const resources = container.resources;
      let dict = resources.lookup(N('Font'));
      if (!(dict instanceof PDFDict)) { dict = doc.context.obj({}); resources.set(N('Font'), dict); }
      const ref = font.ref;
      const known = dict.keys().find(k => dict.get(k) === ref);
      if (known) return known.toString();
      const name = N(uniqueName(dict, 'FEdit'));
      dict.set(name, ref);
      return name.toString();
    };
    const touched = new Set(), actual = new Set();
    for (const show of shows) {
      const { state: s, tm, tlm, container } = show;
      const [unitX, , , , left] = show.view, rise = show.view[2] * s.rise;
      const STAY = { k: 1, a: 0, dy: 0 };
      /** Starts writing at the point `x` of the screen, `dy` below the line. */
      const place = (x, k, dy) => { const y = dy / show.view[3]; return `${mul([k, 0, 0, 1, (x - rise - left - y * show.view[2]) / unitX, y], tm).map(num).join(' ')} Tm `; };
      const pieces = [];
      let group = null;
      const flush = () => { if (group) { const { k, a, dy } = group.move, x = a + k * group.sx; pieces.push({ x, dy, code: `${place(x, k, dy)}[${group.code}] TJ ` }); } group = null; };
      for (const g of show.glyphs) {
        if (g.gone) { flush(); continue; }
        const move = g.move ?? STAY;
        if (group && group.move !== move) flush();
        if (!group) group = { sx: g.sx, move, code: '' };
        else if (g.kern) group.code += `${num(g.kern)} `;
        group.code += `<${hex(g.code)}>`;
      }
      flush();
      for (const a of show.added ?? []) {
        const code = `${place(a.x, a.k, a.dy)}${a.code} TJ `;
        pieces.push({ x: a.x, dy: a.dy, code: a.font === s.font ? code : `${fontName(container, a.font)} ${num(s.size)} Tf ${code}/${s.fontName} ${num(s.size)} Tf ` });
      }
      // In reading order, so that copying the text gives it in order too.
      let out = show.before + pieces.sort((a, b) => (Math.abs(a.dy - b.dy) > 0.5 ? a.dy - b.dy : a.x - b.x)).map(p => p.code).join('');
      // Leaves the pen where it was, as what follows is placed from there.
      const pen = (tm[4] - tlm[4]) * tlm[0] + (tm[5] - tlm[5]) * tlm[1], unit = tlm[0] ** 2 + tlm[1] ** 2;
      const back = -((unit ? pen / unit : 0) + show.total) * 1000 / (s.size * s.th);
      out += `${tlm.map(num).join(' ')} Tm [${num(back)}] TJ\n`;
      container.changes.push({ start: show.start, end: show.end, text: ` ${out}` });
      touched.add(container);
      // A hidden copy of the text, for screen readers, would keep the old words.
      for (const a of show.actual) if (!actual.has(a)) { actual.add(a); a.container.changes.push({ start: a.span[0], end: a.span[1], text: ' ' }); touched.add(a.container); }
    }
    this.#dropActualText(doc, node);

    // Inner forms first. Each one is copied, as other pages may use it too.
    const depth = c => (c.parent ? depth(c.parent) + 1 : 0);
    const pending = [...touched];
    for (const c of pending) if (c.parent && !pending.includes(c.parent)) pending.push(c.parent);
    for (const c of pending.sort((a, b) => depth(b) - depth(a))) {
      if (!c.changes.length) continue;
      const bytes = splice(c.bytes, c.changes);
      if (!c.parent) { node.set(N('Contents'), doc.context.register(doc.context.flateStream(bytes))); continue; }
      const copy = doc.context.flateStream(bytes);
      for (const [key, value] of c.form.dict.entries()) if (!['Length', 'Filter', 'DecodeParms'].some(k => key === N(k))) copy.dict.set(key, value);
      const objects = c.parent.resources.lookup(N('XObject'), PDFDict), name = uniqueName(objects, 'XEdit');
      objects.set(N(name), doc.context.register(copy));
      c.parent.changes.push({ ...c.at, text: ` /${name} Do ` });
    }
  }

  #dropActualText(doc, node) {
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict) || !obj.has(N('ActualText')) || !obj.has(N('S'))) continue;
      const page = obj.lookup(N('Pg'));
      if (!page || page === node) obj.delete(N('ActualText'));
    }
  }
}

function uniqueName(dict, prefix) {
  let i = 1;
  while (dict.has(N(`${prefix}${i}`))) i++;
  return `${prefix}${i}`;
}
