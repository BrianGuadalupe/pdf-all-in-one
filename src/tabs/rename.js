import JSZip from 'jszip';
import { $, h, icon, onClick, show } from '../lib/dom.js';
import { deliver } from '../lib/work.js';
import { baseName, fmtSize, plural, safeName, setupDropZone, uniqueNames } from '../lib/files.js';

let items = [];

function nextOnEnter(e) {
  if (e.key !== 'Enter') return;
  const all = [...$('rn-list').querySelectorAll('input')];
  (all[all.indexOf(e.target) + 1] ?? $('rn-save')).focus();
}

function render() {
  $('rn-drop').classList.toggle('compact', items.length > 0);
  show($('rn-list'), items.length > 0);
  show($('rn-bar'), items.length > 0);
  $('rn-count').textContent = plural(items.length, 'archivo', 'archivos');
  $('rn-list').replaceChildren(...items.map(item => h('div', { class: 'rename-item' },
    h('div', { class: 'fitem-icon', 'aria-hidden': 'true' }, icon('file-text')),
    h('div', { class: 'rename-wrap' },
      h('div', { class: 'rename-orig' }, `${item.file.name} · ${fmtSize(item.file.size)}`),
      h('div', { class: 'rename-row' },
        h('input', { class: 'inp', value: item.name, 'aria-label': `Nuevo nombre de ${item.file.name}`, oninput: e => { item.name = e.target.value; }, onfocus: e => e.target.select(), onkeydown: nextOnEnter }),
        h('span', { class: 'rename-ext' }, '.pdf'))),
    h('button', { class: 'btn-icon', 'aria-label': `Quitar ${item.file.name}`, onclick: () => { items = items.filter(i => i !== item); render(); } }, icon('x')))));
}

async function save() {
  const wanted = items.map(i => safeName(baseName(i.name.trim())));
  const names = uniqueNames(wanted);
  if (items.length === 1) {
    deliver(items[0].file, `${names[0]}.pdf`, { from: 'rn' });
    return;
  }
  const zip = new JSZip();
  items.forEach((item, i) => zip.file(`${names[i]}.pdf`, item.file));
  const repeated = names.filter((n, i) => n !== wanted[i]).length;
  deliver(await zip.generateAsync({ type: 'blob' }), 'renombrados.zip', { note: `Contiene tus ${items.length} archivos${repeated ? '. Los nombres repetidos llevan un número para no perder ninguno' : ''}` });
}

export function initRename() {
  setupDropZone('rn', files => { items.push(...files.map(file => ({ file, name: baseName(file.name) }))); render(); }, true);
  $('rn-clear').addEventListener('click', () => { items = []; render(); });
  onClick($('rn-save'), save, 'No se pudo descargar');
}
