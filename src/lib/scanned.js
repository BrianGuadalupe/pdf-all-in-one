// What to do with the pages of a scan: see which ones have to be read, join their words and add them to the PDF.
import { PDFNumber, PDFOperator, StandardFonts } from '@cantoo/pdf-lib';
import { loadDoc, saveClean } from './document.js';
import { paintPicture, pageFacts } from './viewer.js';

/** Below this, what has been read is more likely a stain than a word. */
const SURE = 35;

/** Whether a page has its own text, or it has to be read from its picture. */
export async function lookAt(js, number) {
  const page = await js.getPage(number), facts = await pageFacts(page);
  return { page, facts, text: !facts.garbled && facts.letters >= (facts.pictureScale > 0.9 ? 150 : 20) ? facts.text : undefined };
}

/** Reads a page, turning it if it was scanned sideways or upside down. Everything returned is seen from the side it is read. */
export async function readUpright(reader, page, facts) {
  let best = null;
  for (const turn of [0, 90, 270, 180]) {
    const { canvas, k, scanned, viewport } = await paintPicture(page, facts, (page.rotate + turn) % 360), { width, height } = canvas;
    const picture = canvas.getContext('2d').getImageData(0, 0, width, height);
    canvas.width = canvas.height = 0;
    const words = await reader.read({ data: picture.data.slice(), width, height }, scanned), letters = sure => words.reduce((n, w) => n + (w.sure >= sure ? w.text.length : 0), 0);
    const good = letters(75);
    if (!best || good > best.good) best = { words, picture, k, viewport, good };
    if (good > 0.6 * letters(0) && good >= 12) break;
  }
  return best;
}

/** Lines of words, in paragraphs. */
export function toLines(words) {
  const lines = [];
  for (const word of words) {
    if (word.sure < SURE) continue;
    const key = `${word.block}/${word.par}`, last = lines.at(-1);
    if (last?.key === key && last.line === word.line) last.words.push(word); else lines.push({ key, line: word.line, words: [word] });
  }
  return lines;
}

export function toText(lines) {
  let text = '', key = null;
  for (const line of lines) {
    const row = line.words.map(w => w.text).join(' ');
    if (key === null) text = row;
    else if (key !== line.key) text += `\n\n${row}`;
    // A word cut at the end of the line.
    else if (/\p{Ll}-$/u.test(text) && /^\p{Ll}/u.test(row)) text = text.slice(0, -1) + row;
    else text += ` ${row}`;
    key = line.key;
  }
  return text;
}

/** Places the words where they are seen, in the coordinates of the PDF. */
export function placeWords(lines, viewport) {
  const { width, height } = viewport;
  return lines.map(({ words }) => {
    const tall = words.map(w => (w.y1 - w.y0) * height).sort((a, b) => a - b)[words.length >> 1];
    return words.map(w => {
      const y = (w.y1 - (/[gjpqy,;]/.test(w.text) ? 0.2 * (w.y1 - w.y0) : 0)) * height;
      return { text: w.text, size: tall * 1.15, from: viewport.convertToPdfPoint(w.x0 * width, y), to: viewport.convertToPdfPoint(w.x1 * width, y) };
    });
  });
}

const op = (name, ...args) => PDFOperator.of(name, args);
const num = n => PDFNumber.of(Number(n.toFixed(4)));

/** Adds the words to the PDF without painting them, so that they can be searched, selected and copied. `pages` is a Map of number → lines. */
export async function addText(bytes, password, pages) {
  const doc = await loadDoc(bytes, password), font = await doc.embedFont(StandardFonts.Helvetica), known = new Set(font.getCharacterSet());
  for (const [number, lines] of pages) {
    const page = doc.getPage(number - 1), name = page.node.newFontDictionary(font.name, font.ref), ops = [op('q'), op('BT'), op('Tr', PDFNumber.of(3))];
    for (const words of lines) {
      for (const { text, size, from, to } of words) {
        const plain = [...text.normalize('NFKC')].filter(c => known.has(c.codePointAt(0))).join('');
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]), cos = (to[0] - from[0]) / length, sin = (to[1] - from[1]) / length;
        if (!plain || !(length > 0) || !(size > 0)) continue;
        ops.push(op('Tf', name, num(size)), op('Tz', num(100 * length / font.widthOfTextAtSize(plain, size))),
          op('Tm', ...[cos, sin, -sin, cos, from[0], from[1]].map(num)), op('Tj', font.encodeText(`${plain} `)));
      }
    }
    page.pushOperators(...ops, op('ET'), op('Q'));
  }
  return saveClean(doc);
}
