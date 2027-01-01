// Gets the text of scanned pages. The reader is big, so it is downloaded from the app's own site
// the first time it is used, and kept in the device from then on.
import files from 'virtual:reader';
import { fromPack } from './assets.js';
import { CancelledError } from './viewer.js';

const STORE = 'pdf-toolkit-reader';
export const LANGUAGES = { spa: 'Español', eng: 'Inglés' };
/** Opened from disk there is no site to download it from. */
export const canRead = ['https:', 'http:'].includes(location.protocol);

/** Some browsers have no storage in private windows. */
const store = async () => { try { return await caches.open(STORE); } catch { return null; } };

/** Bytes still to be downloaded. */
export async function toDownload(lang) {
  const saved = await store();
  let size = 0;
  for (const { path, size: bytes } of [files.engine, files[lang]]) if (!(await saved?.match(path))) size += bytes;
  return size;
}

async function get({ path, hash }, onBytes, signal) {
  const saved = await store(), known = await saved?.match(path);
  if (known) return known.arrayBuffer();
  let response;
  // Kept in the store below once checked: the browser must not keep a damaged copy.
  try { response = await fetch(path, { signal, cache: 'no-store' }); } catch (err) { if (signal.aborted) throw new CancelledError(); throw new Error('hace falta conexión la primera vez, para descargar el lector', { cause: err }); }
  if (response.status === 404) throw new Error('esta versión del lector ya no está disponible. Actualiza la app');
  if (!response.ok) throw new Error(`no se ha podido descargar el lector (${response.status})`);
  const parts = [];
  try { for (let r = response.body.getReader(), next; !(next = await r.read()).done;) { parts.push(next.value); onBytes(next.value.length); } }
  catch (err) { if (signal.aborted) throw new CancelledError(); throw new Error('se ha cortado la descarga del lector', { cause: err }); }
  const bytes = await new Blob(parts).arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  if (digest !== hash) throw new Error('la descarga del lector ha llegado incompleta. Inténtalo de nuevo');
  // If there is no room for it, it will be downloaded again next time.
  await saved?.put(path, new Response(bytes)).catch(() => {});
  return bytes;
}

async function forgetOld() {
  const saved = await store(), now = Object.values(files).map(f => new URL(f.path, location.href).href);
  for (const request of await saved?.keys() ?? []) if (!now.includes(request.url)) await saved.delete(request);
}

const gunzip = async bytes => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

/** A small program with one of the instructions the reader needs. */
const MODERN = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

/** Pages that can be read at the same time. Each one needs a lot of memory, which phones do not have. */
export const atOnce = () => (matchMedia('(pointer: coarse)').matches ? 1 : Math.min(3, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2))));

export class Reader {
  #workers = []; #waiting = new Map(); #id = 0;

  /** `count` is how many pages will be read at the same time. `onProgress(share)` goes from 0 to 1 while downloading. */
  static async open(lang, { count, onProgress, signal }) {
    if (!WebAssembly.validate(MODERN)) throw new Error('tu navegador es demasiado antiguo para leer escaneos');
    const total = await toDownload(lang);
    let done = 0;
    const onBytes = n => { done += n; onProgress(done / total); };
    const [engine, data] = await Promise.all([get(files.engine, onBytes, signal), get(files[lang], onBytes, signal)]);
    forgetOld().catch(() => {});
    const part = fromPack(await gunzip(engine)), wasm = part('wasm').buffer, model = await gunzip(data), reader = new Reader();
    if (signal.aborted) throw new CancelledError();
    signal.addEventListener('abort', () => { reader.close(); reader.#fail(new CancelledError()); });
    const url = URL.createObjectURL(new Blob([part('worker')], { type: 'text/javascript' }));
    await Promise.all(Array.from({ length: count }, () => {
      const worker = new Worker(url), entry = { worker, busy: 0 };
      worker.onmessage = ({ data: { id, result, error } }) => { const w = reader.#waiting.get(id); reader.#waiting.delete(id); entry.busy--; if (error) w?.reject(new Error(error)); else w?.resolve(result); };
      worker.onerror = () => reader.#fail(new Error('el navegador ha detenido el lector'));
      reader.#workers.push(entry);
      return reader.#ask(entry, { start: { wasm, data: model, lang } });
    }));
    URL.revokeObjectURL(url);
    return reader;
  }

  #fail(err) { for (const w of this.#waiting.values()) w.reject(err); this.#waiting.clear(); }
  #ask(entry, message, transfer = []) {
    entry.busy++;
    return new Promise((resolve, reject) => { const id = ++this.#id; this.#waiting.set(id, { resolve, reject }); entry.worker.postMessage({ id, ...message }, transfer); });
  }

  /** The words in a picture. `scanned` cleans it up first. */
  read({ data, width, height }, scanned) {
    const free = this.#workers.reduce((a, b) => (b.busy < a.busy ? b : a));
    return this.#ask(free, { page: { rgba: data.buffer, w: width, h: height, scanned } }, [data.buffer]);
  }
  close() { for (const { worker } of this.#workers) worker.terminate(); }
}
