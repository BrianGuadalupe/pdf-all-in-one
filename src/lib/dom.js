import icons from 'virtual:icons';

export const $ = id => document.getElementById(id);

/**
 * Builds an element. Text always goes through text nodes and attributes through setAttribute,
 * so file names and PDF contents can never become markup.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') Object.assign(el.style, value);
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'value' || key === 'checked' || key === 'selected' || key === 'disabled') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return el;
}

/** One of the icons listed in vite.config.js. Always decorative: buttons carry their own text or label. */
export function icon(name, svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')) {
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  svg.classList.add('ic');
  svg.innerHTML = icons[name]; // fixed text from the build, never data from a file
  return svg;
}
export const initIcons = () => document.querySelectorAll('svg[data-icon]').forEach(svg => icon(svg.dataset.icon, svg));

export const show = (el, visible) => { el.hidden = !visible; };

/** `action` is an optional { label, run } button, for example to undo. */
export function toast(msg, ok = true, action = null) {
  const el = h('div', { class: `toast ${ok ? 'toast-ok' : 'toast-err'}`, role: ok ? 'status' : 'alert' }, h('span', {}, msg),
    action && h('button', { class: 'toast-action', onclick: () => { el.remove(); action.run(); } }, action.label));
  $('toasts').append(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, ok && !action ? 3500 : 7000);
}

/** Disables the button while the action runs and reports any failure: no action may fail silently. */
export function onClick(button, action, errorPrefix = 'Error') {
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try { await action(); }
    catch (err) { reportError(errorPrefix, err); }
    finally { button.disabled = false; button.removeAttribute('aria-busy'); }
  });
}

export function reportError(prefix, err) {
  if (err?.name === 'CancelledError') return;
  console.error(err);
  toast(`${prefix}: ${err?.message || err}`, false);
}

export function progress(prefix) {
  const box = $(`${prefix}-progress`), fill = $(`${prefix}-prog-fill`), label = $(`${prefix}-prog-label`);
  return {
    set(text, pct) { show(box, true); label.textContent = text; fill.style.width = `${pct}%`; },
    done() { this.set('¡Completado!', 100); setTimeout(() => show(box, false), 2000); },
    hide() { show(box, false); },
  };
}

// ── Unsaved work ──
const dirty = new Set();
export const setDirty = (who, value) => { if (value) dirty.add(who); else dirty.delete(who); };
export const isDirty = who => dirty.has(who);
export const isAnyDirty = () => dirty.size > 0;
addEventListener('beforeunload', e => { if (dirty.size) { e.preventDefault(); e.returnValue = ''; } });

// ── Dialogs ──
export function askPassword(fileName, retry) {
  const dialog = $('pw-dialog'), input = $('pw-input');
  $('pw-file').textContent = fileName;
  show($('pw-error'), retry);
  input.value = '';
  dialog.returnValue = '';
  dialog.showModal();
  input.focus();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      const value = dialog.returnValue === 'ok' ? input.value : null;
      input.value = '';
      resolve(value);
    }, { once: true });
  });
}

export function initDialogs() {
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => dialog.close('')));
    dialog.querySelector('form')?.addEventListener('submit', e => { e.preventDefault(); dialog.close('ok'); });
  }
}
