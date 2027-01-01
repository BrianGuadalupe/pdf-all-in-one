import { $, h, icon, isDirty, show } from '../lib/dom.js';
import { onlyPdfs, openIn, pick, plural, takesMany } from '../lib/files.js';

const TASKS = [
  { tab: 'ed', task: 'sign', pic: 'signature', title: 'Firmar', text: 'Dibuja tu firma y colócala donde quieras' },
  { tab: 'ed', task: 'fill', pic: 'text-cursor-input', title: 'Rellenar un formulario', text: 'Escribe directamente sobre los campos' },
  { tab: 'ed', task: 'fix', pic: 'text-cursor', title: 'Corregir el texto', text: 'Cambia palabras o números que ya están en el PDF' },
  { tab: 'ed', task: 'text', pic: 'type', title: 'Añadir texto o imágenes', text: 'Escribe donde quieras o pon una foto o un sello' },
  { tab: 'ed', task: 'cover', pic: 'eraser', title: 'Tapar datos', text: 'Borra para siempre un DNI, un importe…' },
  { tab: 'mg', pic: 'files', title: 'Unir varios PDF', text: 'Júntalos en uno, en el orden que elijas' },
  { tab: 'sp', pic: 'scissors', title: 'Separar páginas', text: 'Saca las páginas que necesites' },
  { tab: 'og', pic: 'layout-grid', title: 'Ordenar o girar páginas', text: 'Cambia el orden, gira o elimina' },
  { tab: 'le', pic: 'scan-text', title: 'Leer un escaneo', text: 'Saca el texto para copiarlo o buscar en él' },
  { tab: 'rn', pic: 'pencil-line', title: 'Cambiar el nombre', text: 'De uno o de muchos archivos a la vez' },
];
const STATE_OF = { ed: 'editor', og: 'organize', le: 'read' };

let files = [], go;

/** Files dropped or chosen here wait until the person says what to do with them. */
export function holdFiles(list) {
  files = list;
  render();
  if (files.length) $('home-tasks').querySelector('button:not(:disabled)').focus({ preventScroll: true });
}

function start({ tab, task }) {
  if (files.length) { const held = files; holdFiles([]); openIn(tab, held, task); }
  // With work in progress in that tool, take the person back to it.
  else if (isDirty(STATE_OF[tab])) go(tab);
  else pick(tab, task);
}

function render() {
  const one = files.length === 1;
  $('home-title').textContent = files.length ? `¿Qué quieres hacer con ${one ? 'este PDF' : 'estos PDF'}?` : '¿Qué quieres hacer?';
  show($('home-drop'), !files.length);
  show($('home-held'), files.length > 0);
  $('home-held-name').textContent = one ? files[0].name : plural(files.length, 'archivo', 'archivos');
  $('home-tasks').replaceChildren(...TASKS.map(t => h('button', {
    class: 'task', type: 'button', disabled: files.length > 1 && !takesMany(t.tab), onclick: () => start(t),
  }, h('span', { class: 'task-pic' }, icon(t.pic)), h('span', {}, h('strong', {}, t.title), h('small', {}, t.text)))));
}

export function initHome(navigate) {
  go = navigate;
  $('home-drop').addEventListener('click', () => $('home-inp').click());
  $('home-inp').addEventListener('change', e => { const list = onlyPdfs(e.target.files); e.target.value = ''; holdFiles(list); });
  $('home-clear').addEventListener('click', () => holdFiles([]));
  render();
}
