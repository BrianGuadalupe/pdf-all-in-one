import { $, initDialogs, show } from './lib/dom.js';
import { initGlobalDrop } from './lib/files.js';
import { initEditor } from './tabs/editor.js';
import { initOrganize } from './tabs/organize.js';
import { initMerge } from './tabs/merge.js';
import { initSplit } from './tabs/split.js';
import { initRename } from './tabs/rename.js';

let current = 'ed';

function go(tab) {
  current = tab;
  for (const button of document.querySelectorAll('nav button')) {
    const on = button.dataset.tab === tab;
    button.classList.toggle('on', on);
    if (on) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    show($(`tab-${button.dataset.tab}`), on);
  }
}

document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
initDialogs();
initGlobalDrop(() => current);
initEditor(() => current === 'ed');
initOrganize();
initMerge();
initSplit();
initRename();
