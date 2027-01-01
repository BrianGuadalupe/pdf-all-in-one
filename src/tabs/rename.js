import JSZip from 'jszip';
import { $, h, onClick, show, toast } from '../lib/dom.js';
import { baseName, download, fmtSize, plural, safeName, setupDropZone, uniqueNames } from '../lib/files.js';

let items = [];

function render() {
  show($('rn-list'), items.length > 0);
  show($('rn-bar'), items.length > 0);
  $('rn-count').textContent = plural(items.length, 'archivo', 'archivos');
  $('rn-list').replaceChildren(...items.map(item => h('div', { class: 'rename-item' },
    h('div', { class: 'fitem-icon', 'aria-hidden': 'true' }, '📄'),
    h('div', { class: 'rename-wrap' },
      h('div', { class: 'rename-orig' }, `${item.file.name} · ${fmtSize(item.file.size)}`),
      h('div', { class: 'rename-row' },
        h('input', { class: 'inp', value: item.name, 'aria-label': `Nuevo nombre de ${item.file.name}`, oninput: e => { item.name = e.target.value; } }),
        h('span', { class: 'rename-ext' }, '.pdf'))),
    h('button', { class: 'btn-icon', 'aria-label': `Quitar ${item.file.name}`, onclick: () => { items = items.filter(i => i !== item); render(); } }, '✕'))));
}

async function save() {
  const wanted = items.map(i => safeName(baseName(i.name.trim())));
  const names = uniqueNames(wanted);
  if (items.length === 1) {
    download(items[0].file, `${names[0]}.pdf`);
    toast('Descargado');
    return;
  }
  const zip = new JSZip();
  items.forEach((item, i) => zip.file(`${names[i]}.pdf`, item.file));
  download(await zip.generateAsync({ type: 'blob' }), 'renombrados.zip');
  const repeated = names.filter((n, i) => n !== wanted[i]).length;
  toast(`${items.length} archivos descargados como ZIP${repeated ? ` · ${plural(repeated, 'nombre repetido numerado', 'nombres repetidos numerados')}` : ''}`);
}

export function initRename() {
  setupDropZone('rn', files => { items.push(...files.map(file => ({ file, name: baseName(file.name) }))); render(); }, true);
  $('rn-clear').addEventListener('click', () => { items = []; render(); });
  onClick($('rn-save'), save, 'No se pudo descargar');
}
