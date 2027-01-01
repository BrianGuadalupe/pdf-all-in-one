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

/** Keeps the PDFs of a list, and says so when there are none. */
export function onlyPdfs(list) {
  const all = Array.from(list), files = all.filter(isPdf);
  if (all.length && !files.length) toast('Eso no es un PDF. Prueba con un archivo que termine en .pdf', false);
  return files;
}

const zones = new Map();
let onOpen = () => {};
/** `fn(tab)` runs just before a tool receives files, to bring it to the front. */
export const beforeOpen = fn => { onOpen = fn; };

/** A button that opens the file picker and also accepts dropped files. */
export function setupDropZone(tab, handler, multi) {
  const zone = $(`${tab}-drop`), input = $(`${tab}-inp`);
  const tool = { zone, multi, task: null, accept(list, task = null) {
    const files = onlyPdfs(list);
    if (!files.length) return;
    if (!multi && files.length > 1) toast('Aquí se abre un PDF cada vez: uso el primero');
    onOpen(tab);
    handler(multi ? files : [files[0]], task);
  } };
  zone.addEventListener('click', () => pick(tab));
  input.addEventListener('change', () => { const files = Array.from(input.files); input.value = ''; tool.accept(files, tool.task); });
  zones.set(tab, tool);
}

/** Lets the person choose a file for a tool. `task` is what they want to do with it. */
export function pick(tab, task = null) { zones.get(tab).task = task; $(`${tab}-inp`).click(); }
export const openIn = (tab, files, task) => zones.get(tab).accept(files, task);
export const takesMany = tab => zones.get(tab).multi;

/** Files can be dropped anywhere; without this, missing the box makes the browser leave the app. */
export function initGlobalDrop(currentTab, onHomeDrop) {
  const hasFiles = e => e.dataTransfer?.types.includes('Files');
  const mark = on => ($(`${currentTab()}-drop`))?.classList.toggle('drag', on);
  addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); mark(true); } });
  addEventListener('dragleave', e => { if (!e.relatedTarget) mark(false); });
  addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); mark(false);
    const tool = zones.get(currentTab());
    if (tool) tool.accept(e.dataTransfer.files); else onHomeDrop(onlyPdfs(e.dataTransfer.files));
  });
}
