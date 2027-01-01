import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { test as base } from '@playwright/test';
import { makeWorker } from '../scripts/worker.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url));
const ICONS = ['icon-192', 'icon-512', 'icon-maskable-512'].map(n => `icons/${n}.png`);
const READER = readdirSync(new URL('../reader', import.meta.url)).map(n => `reader/${n}`);
const TYPES = { html: 'text/html', js: 'text/javascript', webmanifest: 'application/manifest+json', png: 'image/png' };

/** Serves the app under a folder, like GitHub Pages. */
export const test = base.extend({
  site: async ({}, use) => {
    const files = new Map(['index.html', 'sw.js', 'manifest.webmanifest', ...ICONS, ...READER].map(p => [p, read(p)])), asked = [];
    const server = createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname.replace(/^\/app\//, '') || 'index.html', body = files.get(path);
      asked.push(path);
      res.writeHead(body ? 200 : 404, { 'Content-Type': TYPES[path.split('.').pop()] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600' });
      res.end(body);
    });
    await new Promise(done => server.listen(0, 'localhost', done));
    let open = true;
    const close = async () => { if (!open) return; open = false; server.closeAllConnections(); await new Promise(done => server.close(done)); };
    await use({
      url: `http://localhost:${server.address().port}/app/`, close, files, asked,
      /** A new version, whose page has another title. `broken` leaves the old page with the new worker. */
      publish(version, { broken = false } = {}) {
        const html = Buffer.from(read('index.html').toString().replace('<title>PDF Toolkit</title>', `<title>Versión ${version}</title>`));
        const saved = Object.fromEntries([['./', html], ...['manifest.webmanifest', ...ICONS].map(p => [p, read(p)])]);
        files.set('sw.js', Buffer.from(makeWorker(read('src/sw.js').toString(), saved, { version, news: `Novedades de la ${version}` })));
        if (!broken) files.set('index.html', html);
      },
    });
    await close();
  },
});
