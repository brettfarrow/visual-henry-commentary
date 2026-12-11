import type { Bible } from "./data";

// Matthew Henry's commentary layer. index.json (≈200 KB) loads at boot and gives
// every section's verse range and heading, which is all the map needs to draw
// the amber gutter brackets. The full text lives in one file per book and is
// fetched the first time a verse in that book is opened or studied up close.

/** A paragraph: plain text, italic, bold (Henry's Greek/Hebrew), or a scripture reference. */
export type Seg = string | ["i", string] | ["b", string] | ["r", string, string[]];
export type Para = Seg[];

export interface HSection { s: [number, number]; e: [number, number]; h: string; p: Para[] }
export interface HChapter { c: number; intro: Para[]; sections: HSection[] }
export interface HBook { book: string; intro: Para[]; chapters: HChapter[] }

export interface Henry {
  /** sections across the whole canon, in order; start/end are verse indices */
  start: Uint32Array;
  end: Uint32Array;
  heading: string[];
  bookOfSection: Uint8Array;
  /** first section of each book (sections of book b are bookFirst[b]..bookFirst[b+1]) */
  bookFirst: Uint32Array;
  /** section that comments on a verse (the first one, where Henry overlaps two) */
  sectionOf: Int32Array;
}

export async function loadHenryIndex(bible: Bible, base: string): Promise<Henry | null> {
  const res = await fetch(`${base}henry/index.json`);
  if (!res.ok) return null;
  const idx: { books: Record<string, [number, number, number, number, string][]> } = await res.json();
  const start: number[] = [], end: number[] = [], heading: string[] = [], bookOf: number[] = [];
  const bookFirst = new Uint32Array(bible.books.length + 1);
  bible.books.forEach((b, bi) => {
    bookFirst[bi] = start.length;
    for (const [c1, v1, c2, v2, h] of idx.books[b.code] ?? []) {
      const a = verseIndex(bible, bi, c1, v1), z = verseIndex(bible, bi, c2, v2);
      if (a < 0 || z < 0) continue;
      start.push(a); end.push(Math.max(a, z)); heading.push(h); bookOf.push(bi);
    }
  });
  bookFirst[bible.books.length] = start.length;
  const sectionOf = new Int32Array(bible.text.length).fill(-1);
  for (let k = start.length - 1; k >= 0; k--) for (let v = start[k]; v <= end[k]; v++) sectionOf[v] = k;
  return {
    start: Uint32Array.from(start), end: Uint32Array.from(end), heading,
    bookOfSection: Uint8Array.from(bookOf), bookFirst, sectionOf,
  };
}

const books = new Map<string, Promise<HBook | null>>();
const ready = new Map<string, HBook>();

/** Fetch (once) the full commentary for a book. */
export function loadHenryBook(base: string, code: string): Promise<HBook | null> {
  let p = books.get(code);
  if (!p) {
    p = fetch(`${base}henry/${code}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<HBook>) : null))
      .then((b) => { if (b) ready.set(code, b); return b; })
      .catch(() => null);
    books.set(code, p);
  }
  return p;
}

/** The book's commentary if it has already arrived, without waiting. */
export function henryBookIfReady(code: string): HBook | undefined {
  return ready.get(code);
}

export function verseIndex(bible: Bible, bi: number, c: number, v: number): number {
  const b = bible.books[bi];
  if (!b || c < 1 || c > b.chapters.length || v < 1 || v > b.chapters[c - 1]) return -1;
  return bible.chapterStart[bi][c - 1] + v - 1;
}

const codeIndex = new Map<string, number>();

/** "JHN.1.1" or "JHN.1.1-1.5" -> [first verse, last verse] */
export function parseTarget(bible: Bible, t: string): [number, number] | null {
  if (!codeIndex.size) bible.books.forEach((b, i) => codeIndex.set(b.code, i));
  const m = t.match(/^([1-3]?[A-Z]{2,3})\.(\d+)\.(\d+)(?:-(\d+)\.(\d+))?$/);
  if (!m) return null;
  const bi = codeIndex.get(m[1]);
  if (bi === undefined) return null;
  const a = verseIndex(bible, bi, +m[2], +m[3]);
  if (a < 0) return null;
  const z = m[4] ? verseIndex(bible, bi, +m[4], +m[5]) : a;
  return [a, z < a ? a : z];
}

/** The section object in a loaded book for a global section index. */
export function findSection(bible: Bible, H: Henry, book: HBook, k: number): { chapter: HChapter; section: HSection } | null {
  const bi = H.bookOfSection[k];
  let n = k - H.bookFirst[bi];
  for (const chapter of book.chapters) {
    if (n < chapter.sections.length) return { chapter, section: chapter.sections[n] };
    n -= chapter.sections.length;
  }
  void bible;
  return null;
}

/** Distinct verses Henry cites in a section, in order of first mention. */
export function sectionTargets(bible: Bible, sec: HSection): [number, number][] {
  const seen = new Set<string>();
  const out: [number, number][] = [];
  for (const para of sec.p)
    for (const seg of para)
      if (typeof seg !== "string" && seg[0] === "r")
        for (const t of seg[2]) {
          if (seen.has(t)) continue;
          seen.add(t);
          const r = parseTarget(bible, t);
          if (r) out.push(r);
        }
  return out;
}

/** Builds DOM for a paragraph. References become buttons that call onRef. */
export function renderPara(para: Para, onRef: (targets: string[]) => void, tag = "p"): HTMLElement {
  const el = document.createElement(tag);
  for (const seg of para) {
    if (typeof seg === "string") { el.append(seg); continue; }
    if (seg[0] === "i" || seg[0] === "b") {
      const s = document.createElement(seg[0] === "i" ? "i" : "b");
      s.textContent = seg[1];
      el.append(s);
      continue;
    }
    const a = document.createElement("button");
    a.type = "button";
    a.className = "href";
    a.textContent = seg[1];
    a.title = seg[2].map(prettyTarget).join(", ");
    a.onclick = () => onRef(seg[2]);
    el.append(a);
  }
  return el;
}

export function prettyTarget(t: string): string {
  const m = t.match(/^([1-3]?[A-Z]{2,3})\.(\d+)\.(\d+)(?:-(\d+)\.(\d+))?$/);
  if (!m) return t;
  if (!m[4]) return `${m[1]} ${m[2]}:${m[3]}`;
  return m[4] === m[2] ? `${m[1]} ${m[2]}:${m[3]}-${m[5]}` : `${m[1]} ${m[2]}:${m[3]}-${m[4]}:${m[5]}`;
}
