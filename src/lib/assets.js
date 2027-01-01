import workerPack from 'virtual:pack/worker';
import cmapPack from 'virtual:pack/cmaps';
import binaryPack from 'virtual:pack/binaries';

async function unpack(base64) {
  const gz = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  return fromPack(await new Response(stream).arrayBuffer());
}

/** Reads what pack() in vite.config.js joins. Returns a function that gives each file. */
export function fromPack(buffer) {
  const bytes = new Uint8Array(buffer);
  const headerSize = new DataView(bytes.buffer).getUint32(0, true);
  const index = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerSize)));
  return name => {
    if (!Object.hasOwn(index, name)) throw new Error(`Recurso no incluido: ${name}`);
    const [offset, size] = index[name];
    const start = 4 + headerSize + offset;
    return bytes.slice(start, start + size);
  };
}

const lazy = base64 => { let p; return async name => (await (p ??= unpack(base64)))(name); };

const worker = lazy(workerPack);
export const getWorkerCode = () => worker('worker');
export const getCMap = lazy(cmapPack);
/** Standard fonts and image decoders (wasm). */
export const getBinary = lazy(binaryPack);
