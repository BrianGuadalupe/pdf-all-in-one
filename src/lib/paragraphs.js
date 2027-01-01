// Finds the paragraphs of a page from the position of its lines, and lays their words out again when the text changes.
// Sizes and positions are in points, as seen on screen: y grows downwards.

/** In font sizes. */
const MAX_PITCH = 1.75, MAX_INDENT = 4, SHORT_LINE = 10, SHORT_ALONE = 16, WIDEST_SPACE = 1.2;
/** Lines are narrowed little by little down to this, and then brought closer, before running into what is below. */
const NARROWER = [1, 0.97, 0.94, 0.91, 0.88], CLOSEST = 0.88;
const LIST_ITEM = /^([•·▪●○◦‣■–—*-]|\(?(\d{1,3}|[a-zA-Z]|[ivxIVX]{1,4})[.)])\s/;

const median = list => [...list].sort((a, b) => a - b)[list.length >> 1];
const right = line => line.x + line.w;

// ── Finding them ──

/** Groups the lines of a page in paragraphs: { key, text, lines, x, y, w, h, size, … }. */
export function findBlocks(lines) {
  const runs = [];
  for (const line of [...lines].sort((a, b) => a.base - b.base)) {
    let best = null;
    for (const run of runs) {
      const last = run.at(-1), pitch = line.base - last.base, shared = Math.min(right(last), right(line)) - Math.max(last.x, line.x);
      if (pitch < 0.8 * line.size || pitch > MAX_PITCH * line.size || Math.abs(line.size / last.size - 1) > 0.08 || shared < 0.5 * Math.min(last.w, line.w)) continue;
      if (!best || pitch < line.base - best.at(-1).base) best = run;
    }
    if (best) best.push(line); else runs.push([line]);
  }
  return runs.flatMap(splitRun).sort((a, b) => a.y - b.y || a.x - b.x);
}

function splitRun(run) {
  const blocks = [], edge = Math.max(...run.map(right)), widest = Math.max(...run.map(l => l.w));
  // Several lines that end at the same place show where the margin is.
  const proven = run.filter(l => edge - right(l) < l.size).length > 1;
  let block = [run[0]];
  const close = () => { blocks.push(makeBlock(block, edge)); };
  for (const line of run.slice(1)) {
    if (continues(block, line, { edge, widest, proven })) block.push(line);
    else { close(); block = [line]; }
  }
  close();
  return blocks;
}

/** Whether `line` goes on with the paragraph: same look, and its first word did not fit in the line before. */
function continues(block, line, { edge, widest, proven }) {
  const last = block.at(-1), { size } = line, pitch = line.base - last.base;
  if (block.length > 1 && Math.abs(pitch - (last.base - block.at(-2).base)) > 0.15 * size) return false;
  if (last.w < (proven ? SHORT_LINE : SHORT_ALONE) * size || (!proven && /[.:;!?]$/.test(last.text) && /^[^\p{Ll}]/u.test(line.text)) || LIST_ITEM.test(line.text) || (last.bold === 1 && line.bold === 0) || (last.bold === 0 && line.bold === 1)) return false;
  const left = line.x - last.x, end = right(line) - right(last);
  const centred = Math.abs(left) > 0.3 * size && Math.abs(left + end) < 0.6 * size;
  const aligned = Math.abs(left) < 0.5 * size || centred || (Math.abs(end) < 0.3 * size && Math.abs(left) > MAX_INDENT * size)
    || (block.length === 1 && (left < 0 || LIST_ITEM.test(last.text)) && Math.abs(left) < MAX_INDENT * size);
  if (!aligned) return false;
  const cut = line.letters.findIndex(g => g.ch === ' '), word = cut < 0 ? line.w : line.letters[cut].sx - line.x;
  return (centred ? widest - last.w : edge - right(last)) < word + 0.35 * size;
}

function makeBlock(lines, edge) {
  const first = lines[0], { size } = first, rest = lines.length > 1 ? lines.slice(1) : lines;
  const x = Math.min(...lines.map(l => l.x)), y = Math.min(...lines.map(l => l.y)), until = Math.max(...lines.map(right));
  const lefts = Math.max(...rest.map(l => l.x)) - Math.min(...rest.map(l => l.x)), full = lines.slice(0, -1);
  const atEdge = full.every(l => until - right(l) < 0.15 * size);
  let align = 'left';
  if (lines.length > 1 && Math.abs(lines[1].x - first.x) > 0.3 * size && lines.slice(1).every((l, i) => Math.abs(l.x + right(l) - lines[i].x - right(lines[i])) < 1.2 * size)) align = 'center';
  else if (lefts > 0.5 * size || (lines.length === 2 && Math.abs(lines[1].x - first.x) > MAX_INDENT * size)) align = 'right';
  const atoms = joinLines(lines);
  const pitches = lines.slice(1).map((l, i) => l.base - lines[i].base);
  return {
    key: `p:${first.key}`, text: atoms.map(a => a.ch).join('').replace(/ +/g, ' '), lines, atoms, size, align,
    x, y, w: until - x, h: lines.at(-1).y + lines.at(-1).h - y,
    first: first.x, left: median(rest.map(l => l.x)), right: align === 'left' && !(atEdge && full.length > 1) ? edge : until,
    justified: align === 'left' && full.length > 1 && atEdge, pitch: pitches.length ? median(pitches) : size * 1.2,
  };
}

/** The letters of a paragraph in a row. The hyphen of a word cut at the end of a line has no text of its own. */
function joinLines(lines) {
  const atoms = [];
  lines.forEach((line, i) => {
    line.letters.forEach(g => atoms.push({ g, ch: g.ch, sw: g.sw, line: i }));
    const last = atoms.at(-1), before = atoms.at(-2), next = lines[i + 1]?.text;
    if (!next) return;
    const cut = (last.g.soft || last.ch === '-') && /\p{L}/u.test(before?.ch ?? '');
    if (cut && (last.g.soft || /^\p{Ll}/u.test(next))) Object.assign(last, { ch: '', soft: true });
    else if (cut) last.open = true;
    else atoms.push({ ch: ' ', sw: 0, line: i });
  });
  return atoms;
}

// ── Laying them out ──

/** Words, each one in the pieces a line can end after. */
function toWords(atoms) {
  const words = [];
  let word = null;
  for (const atom of atoms) {
    if (atom.ch === ' ') {
      if (word) { word.spaces.push(...(atom.g?.show ? [atom] : [])); word.closed = true; }
      continue;
    }
    if (!word || word.closed) words.push(word = { atoms: [], spaces: [], closed: false });
    word.atoms.push(atom);
  }
  return words.map(w => ({ ...w, text: w.atoms.map(a => a.ch).join(''), pieces: toPieces(w.atoms) }));
}

function toPieces(atoms) {
  const pieces = [];
  let piece = { atoms: [] };
  for (const atom of atoms) {
    if (atom.soft) piece.hyphen = atom; else piece.atoms.push(atom);
    if (atom.soft || atom.open) { pieces.push(piece); piece = { atoms: [] }; }
  }
  if (piece.atoms.length) pieces.push(piece);
  for (const p of pieces) {
    let x = 0;
    p.at = p.atoms.map((a, i) => { const at = x, next = p.atoms[i + 1]; x += a.g && next?.g && next.line === a.line ? next.g.sx - a.g.sx : a.sw; return at; });
    p.width = x;
  }
  return pieces;
}

/** Pairs the words that stay: a list of [old, new] positions. */
function sameWords(a, b) {
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const pairs = Array.from({ length: start }, (_, i) => [i, i]), n = a.length - start - end, m = b.length - start - end;
  if (n * m && n * m < 4e6) {
    const best = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = a[start + i] === b[start + j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++]);
      else if (best[i + 1][j] >= best[i][j + 1]) i++; else j++;
    }
  }
  for (let i = end; i > 0; i--) pairs.push([a.length - i, b.length - i]);
  return pairs;
}

/**
 * Puts a new text in a paragraph. `write(model, text)` gives the new letters of a word, written like the letter `model`,
 * and { letters, whole: true } when they had to be in another font. Returns the lines, with every letter in its place:
 * { lines: [{ x, w, items: [{ atom, x, dy, k }], same }], height, tight }.
 */
export async function layOut(block, text, { write, limit }) {
  const old = toWords(block.atoms), rows = text.split('\n').map(r => r.split(' ').filter(Boolean)), fresh = rows.flat();
  const forced = new Set();
  rows.reduce((n, row) => { if (n) forced.add(n - 1); return n + row.length; }, 0);

  const words = new Array(fresh.length), pairs = sameWords(old.map(w => w.text), fresh);
  let from = [0, 0];
  for (const [i, j] of [...pairs, [old.length, fresh.length]]) {
    for (let n = 0; from[1] + n < j; n++) {
      // As many words as before: each one replaces another, and keeps its look.
      const paired = i - from[0] === j - from[1] ? old[from[0] + n] : null;
      const like = paired ?? old[Math.min(from[0] + n, i - 1)] ?? old[from[0] - 1] ?? old[i];
      words[from[1] + n] = await changeWord(paired, like, fresh[from[1] + n], write, block.size);
    }
    if (i < old.length) words[j] = old[i];
    from = [i + 1, j + 1];
  }

  const pieces = words.flatMap((w, i) => w.pieces.map((p, n) => {
    const ends = n === w.pieces.length - 1;
    return { ...p, id: p, space: ends, spaces: ends ? w.spaces : [], newLine: ends && forced.has(i) };
  }));
  return place(block, pieces, old, limit);
}

async function changeWord(word, like, text, write, size) {
  const main = like.atoms.filter(a => a.g?.show && a.g.size > 0.8 * size), known = main.length ? main : like.atoms.filter(a => a.g?.show);
  let start = 0, end = word?.atoms.length ?? 0, from = 0, to = text.length;
  if (word) {
    while (start < end && text.startsWith(word.atoms[start].ch, from)) from += word.atoms[start++].ch.length;
    while (end > start && to - word.atoms[end - 1].ch.length >= from && text.endsWith(word.atoms[end - 1].ch, to)) to -= word.atoms[--end].ch.length;
  }
  const changed = word?.atoms.slice(start, end).find(a => known.includes(a));
  const model = changed ?? word?.atoms.slice(0, start).findLast(a => known.includes(a)) ?? known[0];
  let made = from < to ? await write(model, text.slice(from, to)) : { letters: [] };
  // One strange letter in a word looks worse than the whole word in a similar font.
  const whole = made.whole && word && (start > 0 || end < word.atoms.length);
  if (whole) made = await write(model, text);
  const atoms = whole || !word ? made.letters : [...word.atoms.slice(0, start), ...made.letters, ...word.atoms.slice(end)];
  return { atoms, spaces: word?.spaces ?? [], text, pieces: toPieces(atoms) };
}

function place(block, pieces, old, limit) {
  const { lines, size, align, justified } = block, n = lines.length;
  const before = lines.map(() => []);
  for (const w of old) for (const p of w.pieces) before[(p.atoms[0] ?? p.hyphen).line].push(p);
  const gaps = lines.flatMap(l => l.letters.flatMap((g, i) => (g.ch === ' ' && l.letters[i - 1] && l.letters[i + 1] ? [l.letters[i + 1].sx - l.letters[i - 1].sx - l.letters[i - 1].sw] : [])));
  const space = gaps.length ? median(gaps) : 0.25 * size;

  const isLine = (at, i) => before[i].length > 0 && before[i].every((p, k) => pieces[at + k]?.id === p && !(pieces[at + k].newLine && k < before[i].length - 1));
  /** Where the last lines start, when they are as they were from there to the end. */
  const tails = new Map();
  for (let i = n - 1, at = pieces.length; i >= 0; i--) {
    at -= before[i].length;
    if (at < 0 || !isLine(at, i) || (i < n - 1 && pieces[at + before[i].length - 1].newLine)) break;
    tails.set(at, i);
  }

  const width = (from, to, k) => {
    let x = 0, spaces = 0;
    for (let i = from; i < to; i++) { x += pieces[i].width; if (i < to - 1 && pieces[i].space) { x += space; spaces++; } }
    if (pieces[to - 1].hyphen) x += pieces[to - 1].hyphen.sw;
    return { w: x * k, spaces };
  };
  const roomAt = i => block.right - (i === 0 ? block.first : block.left);

  const wrap = k => {
    const out = [];
    let at = 0;
    if (k === 1) {
      while (out.length < n && at < pieces.length && isLine(at, out.length)) { out.push({ from: at, to: at + before[out.length].length, was: out.length }); at = out.at(-1).to; }
      // The first word of the line has changed, so now it may fit in the one before.
      if (at < pieces.length && out.length && before[out.length]?.[0] !== pieces[at].id) at = out.pop().from;
    }
    while (at < pieces.length) {
      if (k === 1 && tails.has(at)) {
        for (let i = tails.get(at); i < n; i++) { out.push({ from: at, to: at + before[i].length, was: i }); at = out.at(-1).to; }
        break;
      }
      let to = at + 1;
      for (let end = at + 2; end <= pieces.length && !pieces[end - 2].newLine; end++) {
        const { w, spaces } = width(at, end, k), squeeze = justified ? 0.2 * space * spaces : 0;
        if (w - squeeze <= roomAt(out.length) + 0.02 * size) to = end;
        else if (w - squeeze - (pieces[end - 1].hyphen?.sw ?? 0) > roomAt(out.length) + size) break;
      }
      const was = k === 1 ? before.findIndex((b, i) => b.length === to - at && isLine(at, i)) : -1;
      out.push({ from: at, to, was });
      at = to;
    }
    return out;
  };

  const start = lines[0].base, fits = (count, pitch) => bottomOf(count, pitch) <= limit;
  const bottomOf = (count, pitch) => (count <= n && pitch === block.pitch ? lines[count - 1]?.base ?? start : (pitch === block.pitch ? lines[n - 1].base + (count - n) * pitch : start + (count - 1) * pitch)) + 0.25 * size;
  let k = 1, plan = wrap(1), pitch = block.pitch;
  for (const narrower of NARROWER.slice(1)) {
    if (plan.length <= n || fits(plan.length, pitch)) break;
    k = narrower;
    plan = wrap(k);
  }
  if (plan.length > n && !fits(plan.length, pitch)) pitch = Math.max(CLOSEST * pitch, Math.min(pitch, (limit - 0.25 * size - start) / (plan.length - 1)));
  const regular = pitch === block.pitch;
  const tight = plan.length > n && !fits(plan.length, pitch - 0.01);

  const made = plan.map((line, i) => {
    const base = regular ? (i < n ? lines[i].base : lines[n - 1].base + (i - n + 1) * pitch) : start + i * pitch;
    if (line.was === i && regular) return { same: true, x: lines[i].x, w: lines[i].w, base, items: [] };
    const items = [], dy = atom => base - lines[atom.line].base;
    if (line.was >= 0 && (line.was > 0) === (i > 0)) {
      const was = lines[line.was];
      for (let j = line.from; j < line.to; j++) for (const atom of [...pieces[j].atoms, ...(pieces[j].hyphen && j === line.to - 1 ? [pieces[j].hyphen] : []), ...pieces[j].spaces]) items.push({ atom, x: atom.g.sx, dy: dy(atom), k: 1 });
      return { x: was.x, w: was.w, base, items };
    }
    const { w, spaces } = width(line.from, line.to, k), ends = i === plan.length - 1 || pieces[line.to - 1].newLine;
    const spare = (roomAt(i) - w) / (spaces || 1), extra = justified && spaces && (spare < 0 || (!ends && spare < WIDEST_SPACE * size)) ? spare : 0;
    const left = i === 0 ? block.first : block.left;
    const from = align === 'center' ? (block.x + block.right) / 2 - w / 2 : align === 'right' ? block.right - w : left;
    let x = from;
    for (let j = line.from; j < line.to; j++) {
      const piece = pieces[j], put = (atom, at) => items.push({ atom, x: at, dy: dy(atom), k });
      piece.atoms.forEach((atom, a) => put(atom, x + piece.at[a] * k));
      x += piece.width * k;
      if (j === line.to - 1 && piece.hyphen) { put(piece.hyphen, x); x += piece.hyphen.sw * k; }
      piece.spaces.forEach(atom => put(atom, x));
      if (piece.space && j < line.to - 1) x += space * k + extra;
    }
    return { x: from, w: x - from, base, items };
  });
  return { lines: made, tight };
}
