import type { Bible } from "./data";

// The canon is laid out like a printed codex: books flow top-to-bottom into
// columns, each book is a block of chapter rows, each row a run of verse cells
// read left to right. Positions are fixed, so a verse always lives at the same
// place on the map and cross references become real distances.
export const CELL_W = 16;
export const CELL_H = 8;
export const PX = 18; // horizontal pitch
export const PY = 10; // vertical pitch
export const COLS = 20; // verses per row
export const GUTTER = 3 * PX; // chapter numbers + commentary brackets
export const HEADER = 5 * PY;
export const CH_GAP = 0.5 * PY;
export const BOOK_GAP = 3 * PY;
export const COL_GAP = 7 * PX;
export const BOOK_W = GUTTER + COLS * PX;
/** books that always start a new column (Hebrews through Revelation share the last one) */
const BREAK_BEFORE = new Set(["HEB"]);

export interface BookRect { x: number; y: number; w: number; h: number }

export interface Layout {
  vx: Float32Array; // verse cell left
  vy: Float32Array; // verse cell top
  books: BookRect[];
  // rows, grouped by book (rowStart[b]..rowStart[b+1])
  rowStart: Uint32Array;
  rowY: Float32Array;
  rowFirst: Uint32Array;
  rowCount: Uint8Array;
  rowHeat: Float32Array; // mean normalized out-degree for LOD
  chapterY: Float32Array[]; // [book][chapter-1] -> y of first row
  chapterH: Float32Array[];
  width: number;
  height: number;
}

export function buildLayout(bible: Bible): Layout {
  const n = bible.text.length;
  const vx = new Float32Array(n);
  const vy = new Float32Array(n);
  // first pass: book heights
  const heights = bible.books.map((b) => {
    let h = HEADER;
    for (const c of b.chapters) h += Math.ceil(c / COLS) * PY + CH_GAP;
    return h;
  });
  const total = heights.reduce((a, h) => a + h + BOOK_GAP, 0);
  const tallest = Math.max(...heights);
  const breaks = bible.books.map((b) => BREAK_BEFORE.has(b.code));
  // pick a column height that yields a roughly 4:3 landscape map, never shorter than the tallest book
  let colH = tallest;
  for (let target = tallest; target < total; target += PY * 10) {
    const cols = countColumns(heights, target, breaks);
    const w = cols * (BOOK_W + COL_GAP);
    if (w / target <= 1.35) { colH = target; break; }
  }

  const books: BookRect[] = [];
  const rows: { y: number; first: number; count: number }[] = [];
  const rowStart = new Uint32Array(bible.books.length + 1);
  const chapterY: Float32Array[] = [];
  const chapterH: Float32Array[] = [];
  let cx = 0, cy = 0, maxY = 0;
  bible.books.forEach((b, bi) => {
    if (cy > 0 && (breaks[bi] || cy + heights[bi] > colH)) { cx += BOOK_W + COL_GAP; cy = 0; }
    books.push({ x: cx, y: cy, w: BOOK_W, h: heights[bi] });
    rowStart[bi] = rows.length;
    let y = cy + HEADER;
    const chY = new Float32Array(b.chapters.length);
    const chH = new Float32Array(b.chapters.length);
    b.chapters.forEach((count, ci) => {
      chY[ci] = y;
      const first = bible.chapterStart[bi][ci];
      for (let r = 0; r * COLS < count; r++) {
        const rc = Math.min(COLS, count - r * COLS);
        rows.push({ y, first: first + r * COLS, count: rc });
        for (let k = 0; k < rc; k++) {
          const vi = first + r * COLS + k;
          vx[vi] = cx + GUTTER + k * PX;
          vy[vi] = y;
        }
        y += PY;
      }
      chH[ci] = y - chY[ci] - (PY - CELL_H);
      y += CH_GAP;
    });
    chapterY.push(chY);
    chapterH.push(chH);
    cy += heights[bi] + BOOK_GAP;
    maxY = Math.max(maxY, cy);
  });
  rowStart[bible.books.length] = rows.length;

  const rowY = new Float32Array(rows.length);
  const rowFirst = new Uint32Array(rows.length);
  const rowCount = new Uint8Array(rows.length);
  const rowHeat = new Float32Array(rows.length);
  rows.forEach((r, i) => {
    rowY[i] = r.y; rowFirst[i] = r.first; rowCount[i] = r.count;
    let s = 0;
    for (let k = 0; k < r.count; k++) s += heatOf(bible, r.first + k);
    rowHeat[i] = s / r.count;
  });

  return { vx, vy, books, rowStart, rowY, rowFirst, rowCount, rowHeat, chapterY, chapterH, width: cx + BOOK_W, height: maxY - BOOK_GAP };
}

function countColumns(heights: number[], colH: number, breaks: boolean[]): number {
  let cols = 1, cy = 0;
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    if (cy > 0 && (breaks[i] || cy + h > colH)) { cols++; cy = 0; }
    cy += h + BOOK_GAP;
  }
  return cols;
}

// Perceptual heat of a verse: log-scaled out-degree.
export function heatOf(bible: Bible, i: number): number {
  const d = bible.xOffsets[i + 1] - bible.xOffsets[i];
  return Math.log1p(d) / Math.log1p(bible.maxOut);
}

export function hitVerse(bible: Bible, L: Layout, wx: number, wy: number): number {
  for (let b = 0; b < L.books.length; b++) {
    const r = L.books[b];
    if (wx < r.x || wx > r.x + r.w || wy < r.y || wy > r.y + r.h) continue;
    // binary search rows of this book
    let lo = L.rowStart[b], hi = L.rowStart[b + 1] - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (L.rowY[mid] > wy) hi = mid - 1; else lo = mid + 1;
    }
    const row = hi;
    if (row < L.rowStart[b] || wy > L.rowY[row] + PY) return -1;
    const col = Math.floor((wx - r.x - GUTTER) / PX);
    if (col < 0 || col >= L.rowCount[row]) return -1;
    void bible;
    return L.rowFirst[row] + col;
  }
  return -1;
}

export function verseCenter(L: Layout, i: number): [number, number] {
  return [L.vx[i] + CELL_W / 2, L.vy[i] + CELL_H / 2];
}
