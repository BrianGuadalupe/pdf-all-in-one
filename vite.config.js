import { defineConfig } from 'vite';
import { rolldown } from 'rolldown';
import { gzipSync } from 'node:zlib';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { makeReader } from './scripts/reader.mjs';

const PDFJS = resolve('node_modules/pdfjs-dist');

/** Packs binary files as one gzip: [u32 header length][JSON index][bytes]. */
function pack(files) {
  const index = {};
  let offset = 0;
  const bodies = files.map(([name, source]) => {
    const body = typeof source === 'string' ? readFileSync(source) : source;
    index[name] = [offset, body.length];
    offset += body.length;
    return body;
  });
  const header = Buffer.from(JSON.stringify(index));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(header.length);
  return gzipSync(Buffer.concat([size, header, ...bodies]), { level: 9 });
}

const ICONS = 'house signature text-cursor-input text-cursor type eraser layout-grid files scissors pencil-line image mouse-pointer-2 undo-2 redo-2 chevron-left chevron-right arrow-up arrow-down arrow-left arrow-right rotate-cw trash-2 zoom-in zoom-out download x file-up check share-2 refresh-cw scan-text copy plus minus file-text shield-check arrow-down-a-z'.split(' ');

function iconSet() {
  const body = name => readFileSync(resolve('node_modules/lucide-static/icons', `${name}.svg`), 'utf8').match(/<svg[^>]*>([\s\S]*)<\/svg>/)[1].replace(/\s+/g, ' ').trim();
  return `export default ${JSON.stringify(Object.fromEntries(ICONS.map(n => [n, body(n)])))}`;
}

const dir = (name, filter) =>
  readdirSync(join(PDFJS, name)).filter(filter).sort().map(f => [f, join(PDFJS, name, f)]);

/** As a classic script: opened from disk (file://), Chrome refuses module workers. */
async function classicWorker() {
  const bundle = await rolldown({ input: join(PDFJS, 'legacy/build/pdf.worker.min.mjs'), logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'iife', name: 'pdfjsWorker', minify: true, codeSplitting: false });
  return Buffer.from(output[0].code);
}

/** Everything PDF.js would normally download at runtime, embedded so the app never needs the network. */
const PACKS = {
  'virtual:pack/worker': async () => [['worker', await classicWorker()]],
  'virtual:pack/cmaps': () => dir('cmaps', f => f.endsWith('.bcmap')),
  'virtual:pack/binaries': () => [
    ...dir('standard_fonts', f => /\.(pfb|ttf)$/.test(f)),
    ...dir('wasm', f => /^(jbig2|openjpeg|qcms_bg)\.wasm$/.test(f)),
  ],
};

export default defineConfig({
  root: 'src',
  base: './',
  plugins: [{
    name: 'asset-packs',
    resolveId: id => (id in PACKS || id === 'virtual:icons' || id === 'virtual:reader' ? '\0' + id : null),
    load: async id => (id === '\0virtual:icons' ? iconSet() : id === '\0virtual:reader' ? `export default ${JSON.stringify(await makeReader(pack))}` : id.slice(1) in PACKS ? `export default ${JSON.stringify(pack(await PACKS[id.slice(1)]()).toString('base64'))}` : null),
  }],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: 10_000_000,
    chunkSizeWarningLimit: 20_000,
  },
});
