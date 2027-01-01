// Writes the service worker of a release: what it saves in the device, and the hash of each file.
import { createHash } from 'node:crypto';

const sha = data => createHash('sha256').update(data).digest('hex');

/** `files` is { path: contents }, where './' is the page itself. */
export function makeWorker(source, files, { version, news }) {
  const hashes = Object.fromEntries(Object.entries(files).map(([path, data]) => [path, sha(data)]));
  const release = { id: sha(JSON.stringify(hashes)).slice(0, 12), version, news, files: hashes };
  const code = source.replace('/* RELEASE */ null', () => JSON.stringify(release));
  if (code === source) throw new Error('src/sw.js has no place for the release');
  return code;
}
