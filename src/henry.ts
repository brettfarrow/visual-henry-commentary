import type { Bible } from "./data";

// Matthew Henry's commentary layer. index.json (≈200 KB) loads at boot and gives
// every section's verse range and heading, which is all the map needs to draw
// the amber gutter brackets. The full text lives in one small file per chapter
// (henry/PSA/23.json, 30 KB on average, 220 KB at most for Psalm 119), fetched the
// first time a verse in that chapter is opened or studied up close. Each book's
// introduction is its own file (henry/PSA/intro.json). Every section starts in
// the chapter whose file holds it.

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
  bible.books.forEach((b) => chapterCount.set(b.code, b.chapters.length));
  const sectionOf = new Int32Array(bible.text.length).fill(-1);
  for (let k = start.length - 1; k >= 0; k--) for (let v = start[k]; v <= end[k]; v++) sectionOf[v] = k;
  return {
    start: Uint32Array.from(start), end: Uint32Array.from(end), heading,
    bookOfSection: Uint8Array.from(bookOf), bookFirst, sectionOf,
  };
}

/** chapters per book, noted when the index loads (for loadHenryBook) */
const chapterCount = new Map<string, number>();
const chapters = new Map<string, Promise<HChapter | null>>();
const readyChapters = new Map<string, HChapter>();
const intros = new Map<string, Promise<Para[] | null>>();

const getJSON = <T>(url: string): Promise<T | null> =>
  fetch(url).then((r) => (r.ok ? (r.json() as Promise<T>) : null)).catch(() => null);

/** Fetch (once) Henry's commentary on one chapter. */
export function loadHenryChapter(base: string, code: string, c: number): Promise<HChapter | null> {
  const key = `${code}.${c}`;
  let p = chapters.get(key);
  if (!p) {
    p = getJSON<HChapter>(`${base}henry/${code}/${c}.json`).then((ch) => { if (ch) readyChapters.set(key, ch); return ch; });
    chapters.set(key, p);
  }
  return p;
}

/** A chapter's commentary if it has already arrived, without waiting. */
export function henryChapterIfReady(code: string, c: number): HChapter | undefined {
  return readyChapters.get(`${code}.${c}`);
}

/** Fetch (once) Henry's introduction to a book. */
export function loadHenryIntro(base: string, code: string): Promise<Para[] | null> {
  let p = intros.get(code);
  if (!p) {
    p = getJSON<{ intro: Para[] }>(`${base}henry/${code}/intro.json`).then((b) => b?.intro ?? null);
    intros.set(code, p);
  }
  return p;
}

/** Book code and chapter number of the file that holds section k. */
export function sectionFile(bible: Bible, H: Henry, k: number): [string, number] {
  return [bible.books[H.bookOfSection[k]].code, bible.chapterOf[H.start[k]]];
}

/** Section k with its chapter, if that chapter's file has arrived. */
export function henrySectionIfReady(bible: Bible, H: Henry, k: number): { chapter: HChapter; section: HSection } | null {
  const ch = henryChapterIfReady(...sectionFile(bible, H, k));
  return ch ? findSection(bible, H, ch, k) : null;
}

/** Fetch section k's chapter (once) and return the section with it. */
export function loadHenrySection(base: string, bible: Bible, H: Henry, k: number): Promise<{ chapter: HChapter; section: HSection } | null> {
  const [code, c] = sectionFile(bible, H, k);
  return loadHenryChapter(base, code, c).then((ch) => (ch ? findSection(bible, H, ch, k) : null));
}

/**
 * The whole book (introduction and every chapter), for code that wants it all at once.
 * It fetches every chapter file, so prefer loadHenryChapter / loadHenryIntro.
 */
export function loadHenryBook(base: string, code: string, count = chapterCount.get(code) ?? 0): Promise<HBook | null> {
  const nums = Array.from({ length: count }, (_, i) => i + 1);
  return Promise.all([loadHenryIntro(base, code), ...nums.map((c) => loadHenryChapter(base, code, c))]).then(([intro, ...chs]) => {
    const got = chs.filter((c): c is HChapter => !!c);
    return intro === null && !got.length ? null : { book: code, intro: (intro as Para[] | null) ?? [], chapters: got };
  });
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

/** Section k within its chapter's commentary (or within a whole book's chapters). */
export function findSection(bible: Bible, H: Henry, from: HChapter | HBook, k: number): { chapter: HChapter; section: HSection } | null {
  const c = bible.chapterOf[H.start[k]];
  const chapter = "chapters" in from ? from.chapters.find((x) => x.c === c) : from.c === c ? from : undefined;
  if (!chapter) return null;
  // sections are in canon order, so k's place in its chapter is how many of the book's
  // sections before it also start in that chapter
  const bi = H.bookOfSection[k];
  let n = 0;
  for (let j = k - 1; j >= H.bookFirst[bi] && bible.chapterOf[H.start[j]] === c; j--) n++;
  const section = chapter.sections[n];
  return section ? { chapter, section } : null;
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
