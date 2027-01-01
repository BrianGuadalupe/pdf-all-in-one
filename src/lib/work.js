// The PDF the person is working with, so they never have to look for it again to use another tool.
import { $, h, icon, show } from './dom.js';
import { download, fmtSize, openIn } from './files.js';

const NEXT = [
  ['ed', 'Editar', 'type'], ['og', 'Ordenar', 'layout-grid'], ['mg', 'Unir', 'files'], ['sp', 'Separar', 'scissors'],
];
let last = null;

/** Call when a file is opened or saved: the other tools will offer it. */
export function remember(file) {
  last = file;
  for (const box of document.querySelectorAll('[data-reuse]')) {
    box.replaceChildren(h('button', { class: 'btn btn-out', type: 'button', onclick: () => openIn(box.dataset.reuse, [last]) },
      icon('file-text'), h('span', { class: 'clip' }, `Seguir con «${file.name}»`)));
  }
}

export function hideSaved() {
  show($('saved'), false);
  document.documentElement.style.removeProperty('--saved');
}

/** Downloads the result and says where it is and what can be done next. */
export function deliver(data, name, { from, note = '' } = {}) {
  download(data, name);
  const isPdf = /\.pdf$/i.test(name), size = data.size ?? data.length;
  const file = new File([data], name, { type: isPdf ? 'application/pdf' : data.type || 'application/zip' });
  if (isPdf) remember(file);
  $('saved-name').textContent = name;
  $('saved-note').textContent = `${fmtSize(size)} · Lo tienes en tu carpeta de descargas${note ? `. ${note}` : ''}`;
  const actions = isPdf ? NEXT.filter(([tab]) => tab !== from).map(([tab, label, pic]) =>
    h('button', { class: 'btn btn-out btn-s', onclick: () => openIn(tab, [file]) }, icon(pic), label)) : [];
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    actions.unshift(h('button', { class: 'btn btn-red btn-s', onclick: () => navigator.share({ files: [file] }).catch(() => {}) }, icon('share-2'), 'Compartir'));
  }
  show($('saved-next'), actions.length > 0);
  $('saved-next').replaceChildren(h('span', {}, 'Seguir con él:'), ...actions);
  show($('saved'), true);
  // Whatever sits at the bottom of the screen moves up to stay within reach.
  document.documentElement.style.setProperty('--saved', `${$('saved').offsetHeight + 12}px`);
}
