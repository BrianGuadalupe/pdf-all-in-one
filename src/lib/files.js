import { $, toast } from './dom.js';

export const baseName = name => name.replace(/\.pdf$/i, '');

export function fmtSize(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function download(data, name) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // some browsers read the blob after click() returns
}

/** Makes a name valid on Windows, macOS and Linux, and keeps "/" from creating folders in a ZIP. */
export function safeName(name) {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().replace(/^\.+|\.+$/g, '');
  return clean || 'sin_nombre';
}

/** Appends (1), (2)… to repeated names. Case-insensitive, like the Windows and macOS file systems. */
export function uniqueNames(names) {
  const taken = new Set(names.map(n => n.toLowerCase())), used = new Set();
  return names.map(name => {
    let out = name;
    for (let n = 1; used.has(out.toLowerCase()) || (out !== name && taken.has(out.toLowerCase())); n++) out = `${name} (${n})`;
    used.add(out.toLowerCase());
    return out;
  });
}

const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

const zones = new Map();

/** A button that opens the file picker and also accepts dropped files. */
export function setupDropZone(tab, handler, multi) {
  const zone = $(`${tab}-drop`), input = $(`${tab}-inp`);
  const accept = list => {
    const all = Array.from(list), files = all.filter(isPdf);
    if (!files.length) { if (all.length) toast('Solo archivos PDF', false); return; }
    if (!multi && files.length > 1) toast('Aquí solo se abre un PDF a la vez: se usa el primero');
    handler(multi ? files : [files[0]]);
  };
  zone.addEventListener('click', () => input.click());
  input.addEventListener('change', () => { const files = Array.from(input.files); input.value = ''; accept(files); });
  zones.set(tab, { zone, accept });
}

/** Files can be dropped anywhere; without this, missing the box makes the browser leave the app. */
export function initGlobalDrop(currentTab) {
  const hasFiles = e => e.dataTransfer?.types.includes('Files');
  const mark = on => zones.get(currentTab())?.zone.classList.toggle('drag', on);
  addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); mark(true); } });
  addEventListener('dragleave', e => { if (!e.relatedTarget) mark(false); });
  addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); mark(false);
    zones.get(currentTab())?.accept(e.dataTransfer.files);
  });
}
