import { $, show } from '../lib/dom.js';

const SCALE = 3, INK = 2.2;
let strokes = [], current = null, last = null;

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

/** Turns the paper of a photographed signature transparent, leaving only the ink. */
async function fromPhoto(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('no es una imagen válida'); }
  const k = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * k)); canvas.height = Math.max(1, Math.round(bitmap.height * k));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height), { data } = image;
  const light = i => 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
  // The paper is whatever most of the picture is, be it white or in the shade.
  const histogram = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) histogram[Math.round(light(i))]++;
  let paper = 255;
  for (let seen = 0; paper > 0 && seen < data.length / 8; paper--) seen += histogram[paper];
  for (let i = 0; i < data.length; i += 4) data[i + 3] = Math.min(data[i + 3], Math.max(0, Math.min(1, (paper * 0.85 - light(i)) / (paper * 0.35))) * 255);
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** Opens the dialog and returns a canvas with the signature, or null. */
export async function askSignature() {
  const dialog = $('sig-dialog'), photo = $('sig-inp');
  strokes = [];
  photo.value = '';
  dialog.returnValue = '';
  show($('sig-last'), !!last);
  dialog.showModal();
  refresh();
  await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
  const drawn = strokes.length > 0, canvas = { ok: () => (drawn ? picture() : null), last: () => last, photo: () => fromPhoto(photo.files[0]) }[dialog.returnValue];
  const result = canvas ? await canvas() : null;
  strokes = [];
  if (result) last = result;
  return result;
}

export function initSignature() {
  const pad = $('sig-pad');
  const point = e => { const r = pad.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  pad.addEventListener('pointerdown', e => { pad.setPointerCapture(e.pointerId); current = [point(e)]; strokes.push(current); refresh(); });
  pad.addEventListener('pointermove', e => { if (current) { current.push(point(e)); refresh(); } });
  for (const end of ['pointerup', 'pointercancel']) pad.addEventListener(end, () => { current = null; });
  $('sig-clear').addEventListener('click', () => { strokes = []; refresh(); });
  $('sig-last').addEventListener('click', () => $('sig-dialog').close('last'));
  $('sig-upload').addEventListener('click', () => $('sig-inp').click());
  $('sig-inp').addEventListener('change', e => { if (e.target.files.length) $('sig-dialog').close('photo'); });
  $('sig-ok').addEventListener('click', () => $('sig-dialog').close('ok'));
}
