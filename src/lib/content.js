// Reads the drawing instructions of a PDF page, keeping where each one is so it can be replaced.

const code = c => c.charCodeAt(0);
const SPACE = new Uint8Array(256), DELIMITER = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = 1;
for (const c of '()<>[]{}/%') DELIMITER[code(c)] = 1;
const ESCAPES = { n: 10, r: 13, t: 9, b: 8, f: 12 };
const hexValue = c => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

/** Numbers are numbers, strings are Uint8Array, names are { name }, dictionaries are { dict, spans }. */
export function* instructions(bytes) {
  const end = bytes.length;
  let i = 0;

  const skip = () => {
    while (i < end) {
      if (SPACE[bytes[i]]) i++;
      else if (bytes[i] === 37) while (i < end && bytes[i] !== 10 && bytes[i] !== 13) i++;
      else break;
    }
  };
  const word = () => {
    let s = '';
    while (i < end && !SPACE[bytes[i]] && !DELIMITER[bytes[i]]) s += String.fromCharCode(bytes[i++]);
    return s;
  };
  const literal = () => {
    const out = [];
    let depth = 1;
    i++;
    while (i < end) {
      let c = bytes[i++];
      if (c === 92) {
        c = bytes[i++];
        if (c >= 48 && c <= 55) {
          let n = c - 48;
          for (let k = 0; k < 2 && bytes[i] >= 48 && bytes[i] <= 55; k++) n = n * 8 + bytes[i++] - 48;
          out.push(n & 255);
        } else if (c === 13) { if (bytes[i] === 10) i++; }
        else if (c !== 10) out.push(ESCAPES[String.fromCharCode(c)] ?? c);
        continue;
      }
      if (c === 40) depth++;
      else if (c === 41 && --depth === 0) break;
      else if (c === 13) { if (bytes[i] === 10) i++; c = 10; }
      out.push(c);
    }
    return Uint8Array.from(out);
  };
  const hex = () => {
    const out = [];
    let high = -1;
    i++;
    while (i < end && bytes[i] !== 62) {
      const v = hexValue(bytes[i++]);
      if (v < 0) continue;
      if (high < 0) high = v; else { out.push(high * 16 + v); high = -1; }
    }
    i++;
    if (high >= 0) out.push(high * 16);
    return Uint8Array.from(out);
  };
  /** An operand, { op } for an operator, or null at the end. */
  const value = () => {
    skip();
    if (i >= end) return null;
    const c = bytes[i];
    if (c === 47) { i++; return { name: word() }; }
    if (c === 40) return literal();
    if (c === 60 && bytes[i + 1] === 60) {
      i += 2;
      const dict = {}, spans = {};
      for (;;) {
        skip();
        if (i >= end) return { dict, spans };
        if (bytes[i] === 62) { i += 2; return { dict, spans }; }
        const start = i, key = value(), v = value();
        if (key?.name !== undefined) { dict[key.name] = v; spans[key.name] = [start, i]; }
      }
    }
    if (c === 60) return hex();
    if (c === 91) {
      i++;
      const list = [];
      for (;;) {
        skip();
        if (i >= end) return list;
        if (bytes[i] === 93) { i++; return list; }
        list.push(value());
      }
    }
    if (DELIMITER[c]) { i++; return value(); }
    const text = word();
    if (/^[+-]*[\d.]/.test(text)) return parseFloat(text.replace(/^[+-]*-/, '-').replace(/^\++/, '')) || 0;
    return { op: text };
  };

  let args = [], start = -1;
  for (;;) {
    skip();
    if (start < 0) start = i;
    const v = value();
    if (v === null) return;
    if (v.op === undefined) { args.push(v); continue; }
    if (['true', 'false', 'null'].includes(v.op)) { args.push(v.op); continue; }
    if (v.op === 'ID') {
      // The data of an image written in place ends at an EI followed by readable text.
      i++;
      while (i < end && !(bytes[i] === 69 && bytes[i + 1] === 73 && SPACE[bytes[i - 1]] && (i + 2 >= end || SPACE[bytes[i + 2]])
        && bytes.subarray(i + 2, i + 12).every(b => SPACE[b] && b !== 0 || (b >= 32 && b < 127)))) i++;
      i += 2;
    }
    yield { op: v.op, args, start, end: i };
    args = []; start = -1;
  }
}

/** Writes `bytes` with some parts replaced. `changes` is a list of { start, end, text }. */
export function splice(bytes, changes) {
  const encoder = new TextEncoder(), parts = [];
  let at = 0;
  for (const { start, end, text } of changes.toSorted((a, b) => a.start - b.start)) {
    parts.push(bytes.subarray(at, start), encoder.encode(text));
    at = end;
  }
  parts.push(bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let n = 0;
  for (const p of parts) { out.set(p, n); n += p.length; }
  return out;
}
