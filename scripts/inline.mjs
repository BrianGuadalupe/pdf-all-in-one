// Folds the Vite output into a single index.html at the repo root (what GitHub Pages serves)
// and adds a CSP that forbids every connection except with its own site (for the reader of scans). Then writes sw.js, which keeps it in the device.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { makeWorker } from './worker.mjs';

const read = href => readFileSync(new URL(`../dist/${href}`, import.meta.url), 'utf8');
let html = read('index.html');
const hashes = [];

html = html.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, href) => `<style>${read(href)}</style>`);

let script = '';
html = html.replace(/\s*<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, src) => {
  // "</script" and "<!--" would end or confuse the inline script; both only occur inside string literals.
  const code = read(src).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
  hashes.push(`'sha256-${createHash('sha256').update(code).digest('base64')}'`);
  script += `<script type="module">${code}</script>\n`;
  return '';
});
if (!hashes.length) throw new Error('No script found in dist/index.html');
html = html.replace('</body>', () => `${script}</body>`);

const csp = [
  "default-src 'none'",
  `script-src ${hashes.join(' ')} 'wasm-unsafe-eval'`,
  "worker-src blob: 'self'",
  "manifest-src 'self'",
  "style-src 'unsafe-inline'",
  'font-src data:',
  'img-src blob: data:',
  "connect-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');
html = html.replace('<meta charset="UTF-8">', m => `${m}\n<!-- Generado con "npm run build" a partir de src/. No editar a mano. -->\n<meta http-equiv="Content-Security-Policy" content="${csp}">`);

if (/<(?:script|link|img)[^>]+(?:src|href)="(?!data:)[^"]/.test(html.replace(/<script type="module">[\s\S]*<\/script>/, ''))) {
  throw new Error('index.html still references external files');
}
const root = new URL('../', import.meta.url), fromRoot = path => readFileSync(new URL(path, root));
writeFileSync(new URL('index.html', root), html);
const files = { './': html };
for (const path of ['manifest.webmanifest', ...JSON.parse(fromRoot('manifest.webmanifest')).icons.map(i => i.src)]) files[path] = fromRoot(path);
writeFileSync(new URL('sw.js', root), makeWorker(fromRoot('src/sw.js').toString(), files, JSON.parse(fromRoot('src/news.json'))));
console.log(`index.html: ${(html.length / 1048576).toFixed(2)} MB`);
