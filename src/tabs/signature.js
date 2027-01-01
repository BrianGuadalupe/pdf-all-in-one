import { $ } from '../lib/dom.js';

const SCALE = 3, INK = 2.2;
let strokes = [], current = null;

function draw(ctx) {
  ctx.lineWidth = INK; ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = '#14213d';
  for (const s of strokes) {
    ctx.beginPath();
    ctx.moveTo(s[0].x, s[0].y);
    for (let i = 1; i < s.length - 1; i++) ctx.quadraticCurveTo(s[i].x, s[i].y, (s[i].x + s[i + 1].x) / 2, (s[i].y + s[i + 1].y) / 2);
    ctx.lineTo(s.at(-1).x, s.at(-1).y);
    ctx.stroke();
  }
}

function refresh() {
  const pad = $('sig-pad'), { width, height } = pad.getBoundingClientRect();
  pad.width = width * SCALE; pad.height = height * SCALE;
  const ctx = pad.getContext('2d');
  ctx.scale(SCALE, SCALE);
  draw(ctx);
  $('sig-ok').disabled = !strokes.length;
}

/** The drawing alone, cropped, on a transparent background. */
function picture() {
  const points = strokes.flat(), pad = INK * 2;
  const x = Math.min(...points.map(p => p.x)) - pad, y = Math.min(...points.map(p => p.y)) - pad;
  const canvas = document.createElement('canvas');
  canvas.width = (Math.max(...points.map(p => p.x)) + pad - x) * SCALE;
  canvas.height = (Math.max(...points.map(p => p.y)) + pad - y) * SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE); ctx.translate(-x, -y);
  draw(ctx);
  return canvas;
}

/** Opens the dialog and returns a canvas with the signature, or null. */
export function askSignature() {
  const dialog = $('sig-dialog');
  strokes = [];
  dialog.returnValue = '';
  dialog.showModal();
  refresh();
  return new Promise(resolve => dialog.addEventListener('close', () => {
    resolve(dialog.returnValue === 'ok' && strokes.length ? picture() : null);
    strokes = [];
  }, { once: true }));
}

export function initSignature() {
  const pad = $('sig-pad');
  const point = e => { const r = pad.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  pad.addEventListener('pointerdown', e => { pad.setPointerCapture(e.pointerId); current = [point(e)]; strokes.push(current); refresh(); });
  pad.addEventListener('pointermove', e => { if (current) { current.push(point(e)); refresh(); } });
  for (const end of ['pointerup', 'pointercancel']) pad.addEventListener(end, () => { current = null; });
  $('sig-clear').addEventListener('click', () => { strokes = []; refresh(); });
  $('sig-ok').addEventListener('click', () => $('sig-dialog').close('ok'));
}
