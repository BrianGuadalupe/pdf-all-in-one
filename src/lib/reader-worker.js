// Reads the letters of a picture with Tesseract. Runs in its own thread, and has no access to the network.
// The build puts the code of tesseract.js-core before this one: it defines TesseractCore.
import { enlarge, removeSpecks, toGrey, whitenPaper } from './scan.js';

/** The reader does best with letters about 30 points high: an A4 page with this long side. */
const LONG_SIDE = 3500;
let api, module;

/** The Spanish one also reads English just as well. */
const LANGUAGE = 'spa';

async function start({ wasm, data }) {
  module = await TesseractCore({ wasmBinary: wasm, print() {}, printErr() {} });
  module.FS.writeFile(`./${LANGUAGE}.traineddata`, new Uint8Array(data));
  api = new module.TessBaseAPI();
  if (api.Init(null, LANGUAGE, 1)) throw new Error('no se ha podido preparar el lector');
}

/** Returns the words: { text, sure (0-100), x0, y0, x1, y1 (shares of the picture), block, par, line }. */
function read({ rgba, w, h, scanned }) {
  let grey = toGrey(new Uint8Array(rgba));
  if (scanned) grey = whitenPaper(removeSpecks(grey, w, h), w, h);
  const k = LONG_SIDE / Math.max(w, h);
  if (k > 1.05) ({ grey, w, h } = enlarge(grey, w, h, k));
  const header = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`), file = new Uint8Array(header.length + grey.length);
  file.set(header);
  file.set(grey, header.length);
  module.FS.writeFile('/input', file);
  if (api.SetImageFile(1, 0)) throw new Error('no se puede leer la imagen');
  api.SetVariable('user_defined_dpi', '300');
  api.Recognize(null);
  const words = [];
  for (const row of api.GetTSVText(0).split('\n')) {
    const [level, , block, par, line, , left, top, width, height, sure, ...text] = row.split('\t');
    if (level !== '5' || !text.join('').trim()) continue;
    words.push({ text: text.join(' ').trim(), sure: +sure, x0: left / w, y0: top / h, x1: (+left + +width) / w, y1: (+top + +height) / h, block: +block, par: +par, line: +line });
  }
  return words;
}

self.onmessage = async ({ data: { id, start: options, page } }) => {
  try { self.postMessage({ id, result: options ? await start(options) : read(page) }); }
  catch (err) { self.postMessage({ id, error: String(err?.message ?? err) }); }
};
