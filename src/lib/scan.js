// Gets the picture of a scanned page ready to be read: no specks, no shadows.
// Pictures are grey: one byte per point, 0 is black.

const CELL = 24;

export function toGrey(rgba) {
  const grey = new Uint8Array(rgba.length / 4);
  for (let i = 0, j = 0; i < grey.length; i++, j += 4) grey[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return grey;
}

/** Removes the points that stand out from everything around them. The edges of the letters do not change. */
export function removeSpecks(grey, w, h) {
  const out = grey.slice(), near = new Uint8Array(8);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, v = grey[i];
      near[0] = grey[i - w - 1]; near[1] = grey[i - w]; near[2] = grey[i - w + 1]; near[3] = grey[i - 1];
      near[4] = grey[i + 1]; near[5] = grey[i + w - 1]; near[6] = grey[i + w]; near[7] = grey[i + w + 1];
      let lighter = 0, darker = 0;
      for (let n = 0; n < 8; n++) { if (near[n] > v + 24) lighter++; else if (near[n] < v - 24) darker++; }
      // At most one of the points around looks like it.
      if (lighter >= 7 || darker >= 7) out[i] = near.sort()[4];
    }
  }
  return out;
}

/** Makes the paper white everywhere, also in the shadows of a photo. */
export function whitenPaper(grey, w, h) {
  const cols = Math.ceil(w / CELL), rows = Math.ceil(h / CELL), paper = new Float32Array(cols * rows), count = new Uint32Array(256);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      count.fill(0);
      const x1 = Math.min(w, (c + 1) * CELL), y1 = Math.min(h, (r + 1) * CELL);
      let n = 0;
      for (let y = r * CELL; y < y1; y++) for (let x = c * CELL; x < x1; x++) { count[grey[y * w + x]]++; n++; }
      let v = 255;
      for (let left = n * 0.2; v > 0 && (left -= count[v]) > 0;) v--;
      paper[r * cols + c] = v;
    }
  }
  // Inside something dark, such as a photo or a big letter, the paper is the one around it.
  const wide = new Float32Array(paper.length);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let max = 0;
    for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++) for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) max = Math.max(max, paper[y * cols + x]);
    wide[r * cols + c] = max;
  }
  const out = new Uint8Array(grey.length);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(Math.max(y / CELL - 0.5, 0), rows - 1), r = Math.floor(fy), ty = fy - r, below = Math.min(r + 1, rows - 1);
    for (let x = 0; x < w; x++) {
      const fx = Math.min(Math.max(x / CELL - 0.5, 0), cols - 1), c = Math.floor(fx), tx = fx - c, next = Math.min(c + 1, cols - 1);
      const white = (wide[r * cols + c] * (1 - tx) + wide[r * cols + next] * tx) * (1 - ty) + (wide[below * cols + c] * (1 - tx) + wide[below * cols + next] * tx) * ty;
      out[y * w + x] = Math.min(255, grey[y * w + x] * 255 / Math.max(white, 40));
    }
  }
  return out;
}

/** Makes a picture bigger, smoothly. */
export function enlarge(grey, w, h, k) {
  const W = Math.round(w * k), H = Math.round(h * k), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = Math.min(Math.max((y + 0.5) / k - 0.5, 0), h - 1), r = Math.floor(fy), ty = fy - r, a = r * w, b = Math.min(r + 1, h - 1) * w;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(Math.max((x + 0.5) / k - 0.5, 0), w - 1), c = Math.floor(fx), tx = fx - c, d = Math.min(c + 1, w - 1);
      out[y * W + x] = (grey[a + c] * (1 - tx) + grey[a + d] * tx) * (1 - ty) + (grey[b + c] * (1 - tx) + grey[b + d] * tx) * ty + 0.5;
    }
  }
  return { grey: out, w: W, h: H };
}
