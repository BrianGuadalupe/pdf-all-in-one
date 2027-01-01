// The reader of scanned pages, in files of their own: they are big, and few people need them.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { rolldown } from 'rolldown';

const CORE = resolve('node_modules/tesseract.js-core'), OUT = resolve('reader');

async function worker() {
  const bundle = await rolldown({ input: resolve('src/lib/reader-worker.js'), logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'iife', minify: true, codeSplitting: false });
  return Buffer.concat([readFileSync(join(CORE, 'tesseract-core-simd-lstm.js')), Buffer.from(`\n;${output[0].code}`)]);
}

/** Writes them in reader/ and returns { name: { path, hash, size } }. `pack` joins several files in one. */
export async function makeReader(pack) {
  const parts = { engine: pack([['worker', await worker()], ['wasm', join(CORE, 'tesseract-core-simd-lstm.wasm')]]) };
  for (const lang of ['spa', 'eng']) parts[lang] = readFileSync(resolve(`node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`));
  const files = {};
  for (const [name, body] of Object.entries(parts)) {
    const hash = createHash('sha256').update(body).digest('hex');
    files[name] = { path: `reader/${name}-${hash.slice(0, 10)}.bin`, hash, size: body.length };
  }
  mkdirSync(OUT, { recursive: true });
  const names = Object.values(files).map(f => f.path.split('/')[1]);
  for (const old of readdirSync(OUT)) if (!names.includes(old)) rmSync(join(OUT, old));
  Object.entries(files).forEach(([name, { path }]) => writeFileSync(resolve(path), parts[name]));
  return files;
}
