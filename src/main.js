import './lib/lockdown.js'; // before anything else
import { $, initDialogs, initIcons, show } from './lib/dom.js';
import { initApp } from './lib/app.js';
import { beforeOpen, initGlobalDrop } from './lib/files.js';
import { hideSaved } from './lib/work.js';
import { holdFiles, initHome } from './tabs/home.js';
import { initEditor } from './tabs/editor.js';
import { initOrganize } from './tabs/organize.js';
import { initMerge } from './tabs/merge.js';
import { initSplit } from './tabs/split.js';
import { initRead } from './tabs/read.js';
import { initRename } from './tabs/rename.js';

// Each tool has its own address, so the browser's Back button goes back instead of leaving the app.
const ROUTES = { home: '', ed: 'editar', og: 'paginas', mg: 'unir', sp: 'separar', le: 'copiar', rn: 'renombrar' };
let current = 'home';

function display(tab) {
  current = tab;
  for (const button of document.querySelectorAll('nav button')) {
    const on = button.dataset.tab === tab;
    button.classList.toggle('on', on);
    if (on) { button.setAttribute('aria-current', 'page'); button.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    else button.removeAttribute('aria-current');
  }
  for (const name of Object.keys(ROUTES)) show($(`tab-${name}`), name === tab);
  hideSaved();
  scrollTo(0, 0);
}

function go(tab) {
  if (tab === current) { hideSaved(); return; }
  history.pushState(null, '', `#${ROUTES[tab]}`);
  display(tab);
}

const fromAddress = () => Object.keys(ROUTES).find(t => ROUTES[t] === location.hash.slice(1)) ?? 'home';

initIcons();
initDialogs();
initGlobalDrop(() => current, holdFiles);
beforeOpen(go);
initEditor(() => current === 'ed');
initOrganize();
initMerge();
initSplit();
initRead();
initRename();
initHome(go);
initApp();
document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
$('saved-close').addEventListener('click', hideSaved);
addEventListener('popstate', () => display(fromAddress()));
display(fromAddress());
