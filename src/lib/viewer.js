// Everything that reads or paints PDFs (PDF.js).
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.min.mjs';
import { getWorkerCode, getCMap, getBinary } from './assets.js';
import { askPassword } from './dom.js';

class EmbeddedDataFactory {
  async fetch({ kind, filename }) {
    return kind === 'cMapUrl' ? getCMap(filename) : getBinary(filename);
  }
}

let workerPromise;
const getWorker = () => (workerPromise ??= (async () => {
  const url = URL.createObjectURL(new Blob([await getWorkerCode()], { type: 'text/javascript' }));
  const port = new Worker(url);
  workerFailed = new Promise((_, reject) => port.addEventListener('error', () => reject(new Error('el navegador ha bloqueado el lector de PDF'))));
  workerFailed.catch(() => {});
  return new pdfjs.PDFWorker({ port });
})());
/** Rejects if the worker cannot start; otherwise opening a file would wait for ever. */
let workerFailed;

/** Opens bytes with PDF.js. The bytes are copied: the worker takes ownership of what it receives. */
export async function openBytes(bytes, password, onPassword) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes).slice(),
    worker: await getWorker(),
    password,
    isEvalSupported: false,
    enableXfa: false,
    useSystemFonts: false,
    useWorkerFetch: false,
    BinaryDataFactory: EmbeddedDataFactory,
  });
  if (onPassword) task.onPassword = onPassword;
  return Promise.race([task.promise, workerFailed]);
}

export class CancelledError extends Error { name = 'CancelledError'; }

/** Reads a file, asking for its password if it has one. */
export async function openFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let password = '', cancelled = false;
  try {
    const js = await openBytes(bytes, undefined, async (update, reason) => {
      const answer = await askPassword(file.name, reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
      if (answer === null) { cancelled = true; update(new Error('cancelled')); return; }
      password = answer;
      update(answer);
    });
    return { bytes, js, password };
  } catch (err) {
    if (cancelled) throw new CancelledError();
    if (err?.name === 'InvalidPDFException') throw new Error('el archivo está dañado o no es un PDF');
    throw err;
  }
}

export const closeDoc = js => js?.loadingTask.destroy();

/** Mobile browsers refuse canvases much larger than this. */
const MAX_PIXELS = 16_000_000;

/** Paints a page on a canvas. `scale` is in real pixels per point. */
export function renderPage(page, canvas, { scale, rotation, annotationMode = pdfjs.AnnotationMode.ENABLE }) {
  const base = page.getViewport({ scale: 1, rotation });
  const viewport = page.getViewport({ scale: Math.min(scale, Math.sqrt(MAX_PIXELS / (base.width * base.height))), rotation });
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  return page.render({ canvas, viewport, annotationMode, background: '#ffffff' });
}

export const WITH_FORM_VALUES = pdfjs.AnnotationMode.ENABLE_STORAGE;

/** Paints thumbnails one by one, only when they scroll into view. */
export class Thumbnails {
  #queue = []; #busy = false; #observer; #closed = false;
  constructor(js, width = 110) {
    this.js = js; this.width = width;
    this.#observer = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        this.#observer.unobserve(e.target);
        this.#queue.push(e.target);
      }
      this.#run();
    }, { rootMargin: '200px' });
  }
  canvas(pageNumber) {
    const canvas = document.createElement('canvas');
    canvas.width = this.width; canvas.height = Math.round(this.width * 1.414);
    canvas.dataset.page = pageNumber;
    canvas.setAttribute('aria-hidden', 'true');
    this.#observer.observe(canvas);
    return canvas;
  }
  async #run() {
    if (this.#busy) return;
    this.#busy = true;
    while (this.#queue.length && !this.#closed) {
      const canvas = this.#queue.shift();
      if (!canvas.isConnected) { this.#observer.observe(canvas); continue; }
      try {
        const page = await this.js.getPage(Number(canvas.dataset.page));
        const { width, height } = page.getViewport({ scale: 1 });
        await renderPage(page, canvas, { scale: this.width * Math.min(devicePixelRatio, 2) / Math.max(width, height / 1.414) }).promise;
        canvas.dataset.ready = 'true';
      } catch (err) { if (!this.#closed) console.warn('Miniatura no disponible', err); }
    }
    this.#busy = false;
  }
  close() { this.#closed = true; this.#observer.disconnect(); this.#queue = []; }
}

/** The letters of a page, one list for each instruction that writes text, and how the page is seen. */
export async function glyphRuns(js, pageNumber) {
  const page = await js.getPage(pageNumber);
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
  const { transform, width, height } = page.getViewport({ scale: 1 });
  return { transform, width, height, runs: argsArray.filter((_, i) => fnArray[i] === pdfjs.OPS.showText).map(a => a[0]) };
}

const PAINTS = new Set(['constructPath', 'paintImageXObject', 'paintImageMaskXObject', 'paintInlineImageXObject', 'paintImageXObjectRepeat', 'paintImageMaskXObjectRepeat', 'paintImageMaskXObjectGroup', 'paintInlineImageXObjectGroup', 'showText'].map(n => pdfjs.OPS[n]));

/** What a page is made of: its text, whether its letters are known, and the sharpness of its pictures (in points of the picture for each one of the page). */
export async function pageFacts(page) {
  const { items } = await page.getTextContent(), { OPS } = pdfjs;
  const text = items.map(i => i.str + (i.hasEOL ? '\n' : '')).join('').trim();
  const letters = text.replace(/\s/g, ''), strange = letters.replace(/[^\u0000-\u001f\u007f-\u009f\ue000-\uf8ff\ufffd]/g, '').length;
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
  let points = 0;
  fnArray.forEach((fn, i) => {
    const args = argsArray[i];
    if (fn === OPS.paintImageXObject) points += args[1] * args[2];
    else if (fn === OPS.paintImageMaskXObject || fn === OPS.paintInlineImageXObject) points += args[0].width * args[0].height;
  });
  const { width, height } = page.getViewport({ scale: 1 });
  return { text, letters: letters.length, garbled: strange > letters.length / 3, painted: fnArray.some(fn => PAINTS.has(fn)), pictureScale: Math.sqrt(points / (width * height)) };
}

/** Long side of the picture of a page, in points. Enlarging what was scanned with less only wastes time. */
const SMALLEST = 1650, LARGEST = 3500;

/** A page as a picture to be read, with `k` points of the picture for each one of the page. `scanned` if it was already one. */
export async function paintPicture(page, facts, rotation = page.rotate) {
  const { pictureScale, garbled } = facts, viewport = page.getViewport({ scale: 1, rotation }), { width, height } = viewport, long = Math.max(width, height);
  const scanned = pictureScale > 0.9, side = scanned && !garbled ? Math.min(Math.max(pictureScale * long, SMALLEST), LARGEST) : LARGEST;
  const canvas = document.createElement('canvas');
  await renderPage(page, canvas, { scale: side / long, rotation, annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
  return { canvas, k: canvas.width / width, scanned, viewport };
}
