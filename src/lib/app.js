// Installing the app, using it without connection and moving to a new version when the person wants to.
import { $, isAnyDirty, reportError, show, toast } from './dom.js';

const HOUR = 3_600_000;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
/** Opened from disk, the page already works without connection, but it can neither be installed nor updated. */
const served = ['https:', 'http:'].includes(location.protocol) && 'serviceWorker' in navigator;
let prompt = null, ready = false, dismissed = false;

// ── Installing ──

/** Safari installs apps too, but only from its own menus. */
function byHand() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'Toca el botón Compartir del navegador y después «Añadir a pantalla de inicio».';
  if (/Macintosh/.test(ua) && /Version\/(1[7-9]|[2-9]\d)[\d.]* Safari/.test(ua)) return 'En el menú del navegador, elige Archivo y después «Añadir al Dock».';
  return null;
}

function showInstall() {
  const steps = byHand(), can = !installed() && (!!prompt || !!steps);
  show($('home-app'), ready && !installed());
  show($('app-install'), can);
  $('app-text').textContent = can ? 'Instálala para abrirla como una app más. También funciona sin conexión.' : 'Ya funciona sin conexión: puedes volver a esta página sin internet.';
}

async function install() {
  if (!prompt) { $('install-steps').textContent = byHand(); $('install-dialog').showModal(); return; }
  const asked = prompt;
  prompt = null;
  await asked.prompt();
  await asked.userChoice;
  showInstall();
}

// ── New versions ──

/** Asks the service worker, or tells it to change to the new version. */
function ask(worker, message) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = e => { port1.close(); resolve(e.data); };
    setTimeout(() => reject(new Error('la app no responde')), 10_000);
    worker.postMessage(message, [port2]);
  });
}

async function look() {
  const worker = navigator.serviceWorker.controller;
  if (!worker) return;
  ready = true;
  showInstall();
  const { pending, news } = await ask(worker, 'status');
  $('update-news').textContent = news;
  show($('update'), pending && !dismissed);
}

async function update() {
  // The browser would ask anyway when leaving the page, but after having changed the version.
  if (isAnyDirty() && !confirm('Tienes cambios sin guardar y se perderán al actualizar. ¿Actualizar de todas formas?')) return;
  await ask(navigator.serviceWorker.controller, 'update');
  sessionStorage.setItem('updated', '1');
  location.reload();
}

export function initApp() {
  if (!served) return;
  document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: 'manifest.webmanifest' }));
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; showInstall(); });
  addEventListener('appinstalled', () => { prompt = null; show($('home-app'), false); toast('App instalada. La tienes junto a tus otras apps'); });
  $('app-install').addEventListener('click', () => install().catch(err => reportError('No se ha podido instalar', err)));
  $('update-now').addEventListener('click', () => update().catch(err => reportError('No se ha podido actualizar', err)));
  $('update-later').addEventListener('click', () => { dismissed = true; show($('update'), false); });
  if (sessionStorage.getItem('updated')) { sessionStorage.removeItem('updated'); toast('Ya tienes la versión nueva'); }

  // Without it everything works the same, except opening the page without connection: nothing to say to the person.
  const quiet = err => console.warn('Sin copia para usar sin conexión:', err);
  navigator.serviceWorker.addEventListener('controllerchange', () => look().catch(quiet));
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(registration => {
    look().catch(quiet);
    // An installed app can stay open for days.
    let checked = Date.now();
    const check = () => { if (document.hidden || Date.now() - checked < HOUR) return; checked = Date.now(); registration.update().catch(() => {}); };
    document.addEventListener('visibilitychange', check);
    setInterval(check, HOUR / 4);
  }).catch(quiet);
}
