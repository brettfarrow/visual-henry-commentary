export interface Book {
  name: string;
  code: string;
  chapters: number[]; // verse counts
}

export interface Bible {
  books: Book[];
  text: string[];
  // per-verse lookup
  bookOf: Uint8Array;
  chapterOf: Uint16Array;
  verseOf: Uint16Array;
  // first verse index of each book / chapter
  bookStart: Uint32Array;
  chapterStart: Uint32Array[]; // [book][chapter-1]
  // cross references (CSR, sorted by votes desc within each source)
  xOffsets: Uint32Array;
  xTarget: Uint16Array;
  xExtra: Uint8Array;
  xVotes: Uint8Array;
  maxOut: number;
  // book -> book reference weights, for the overview
  bookLinks: { a: number; b: number; w: number }[];
}

export async function loadBible(base: string, onProgress?: (msg: string) => void): Promise<Bible> {
  onProgress?.("FETCH books.json");
  const [booksRes, textRes, xrefRes] = await Promise.all([
    fetch(`${base}books.json`),
    fetch(`${base}kjv.txt`),
    fetch(`${base}xref.b64.txt`),
  ]);
  if (!booksRes.ok || !textRes.ok || !xrefRes.ok) throw new Error("data fetch failed");
  const books: Book[] = await booksRes.json();
  onProgress?.("DECODE kjv.txt");
  const text = (await textRes.text()).split("\n");
  onProgress?.("DECODE xref graph");
  const b64 = await xrefRes.text();
  const bin = atob(b64.trim());
  const bytes = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
  const buf = bytes.buffer;
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== "XREF") throw new Error("bad xref data");
  const n = dv.getUint32(4, true);
  const e = dv.getUint32(8, true);
  let p = 12;
  const xOffsets = new Uint32Array(buf.slice(p, p + 4 * (n + 1)));
  p += 4 * (n + 1);
  const xTarget = new Uint16Array(buf.slice(p, p + 2 * e));
  p += 2 * e;
  const xExtra = new Uint8Array(buf, p, e);
  p += e;
  const xVotes = new Uint8Array(buf, p, e);

  const bookOf = new Uint8Array(n);
  const chapterOf = new Uint16Array(n);
  const verseOf = new Uint16Array(n);
  const bookStart = new Uint32Array(books.length + 1);
  const chapterStart: Uint32Array[] = [];
  let i = 0;
  books.forEach((b, bi) => {
    bookStart[bi] = i;
    const cs = new Uint32Array(b.chapters.length);
    b.chapters.forEach((count, ci) => {
      cs[ci] = i;
      for (let v = 1; v <= count; v++, i++) {
        bookOf[i] = bi;
        chapterOf[i] = ci + 1;
        verseOf[i] = v;
      }
    });
    chapterStart.push(cs);
  });
  bookStart[books.length] = i;

  let maxOut = 0;
  const bw = new Float64Array(books.length * books.length);
  for (let s = 0; s < n; s++) {
    const a = xOffsets[s], z = xOffsets[s + 1];
    if (z - a > maxOut) maxOut = z - a;
    const sb = bookOf[s];
    for (let k = a; k < z; k++) {
      const tb = bookOf[xTarget[k]];
      if (tb !== sb) bw[Math.min(sb, tb) * books.length + Math.max(sb, tb)] += xVotes[k];
    }
  }
  const bookLinks: { a: number; b: number; w: number }[] = [];
  for (let a = 0; a < books.length; a++)
    for (let b = a + 1; b < books.length; b++) {
      const w = bw[a * books.length + b];
      if (w > 0) bookLinks.push({ a, b, w });
    }
  bookLinks.sort((x, y) => y.w - x.w);

  return { books, text, bookOf, chapterOf, verseOf, bookStart, chapterStart, xOffsets, xTarget, xExtra, xVotes, maxOut, bookLinks };
}

export function refLabel(bible: Bible, i: number, short = true): string {
  const b = bible.books[bible.bookOf[i]];
  return `${short ? b.code : b.name} ${bible.chapterOf[i]}:${bible.verseOf[i]}`;
}

export function targetLabel(bible: Bible, edge: number): string {
  const t = bible.xTarget[edge];
  const extra = bible.xExtra[edge];
  const base = refLabel(bible, t);
  return extra ? `${base}-${bible.verseOf[t] + extra}` : base;
}

export function outDegree(bible: Bible, i: number): number {
  return bible.xOffsets[i + 1] - bible.xOffsets[i];
}

const ALIASES: Record<string, string> = {
  jn: "JHN", jhn: "JHN", joh: "JHN", mt: "MAT", matt: "MAT", mk: "MRK", mr: "MRK", lk: "LUK", lu: "LUK",
  ps: "PSA", pss: "PSA", psalm: "PSA", pr: "PRO", prov: "PRO", jdg: "JDG", judg: "JDG", jud: "JUD", jude: "JUD",
  ro: "ROM", ga: "GAL", php: "PHP", phil: "PHP", phm: "PHM", philem: "PHM", hb: "HEB", jas: "JAS", jm: "JAS",
  song: "SNG", sos: "SNG", ss: "SNG", ec: "ECC", qoh: "ECC", ezk: "EZK", eze: "EZK", ez: "EZR", jl: "JOL", nah: "NAM",
  ob: "OBA", jon: "JON", jnh: "JON", zep: "ZEP", zec: "ZEC", zech: "ZEC", hg: "HAG", ml: "MAL", re: "REV", rv: "REV",
  "1jn": "1JN", "2jn": "2JN", "3jn": "3JN", "1jo": "1JN", "2jo": "2JN", "3jo": "3JN",
};

// Parse "John 3:16", "jn 3 16", "1 cor 13", "Gen 1", "PSA 23:1", "Jude 3"
export function parseRef(bible: Bible, q: string): number | null {
  const m = q.trim().toLowerCase().match(/^([1-3]?\s*[a-z][a-z .]*?)\s*(\d+)?(?:[:.\s]+(\d+))?$/);
  if (!m) return null;
  const key = m[1].replace(/[\s.]/g, "");
  const names = bible.books.map((b) => [b.name.toLowerCase().replace(/\s/g, ""), b.code.toLowerCase()]);
  let bi = -1;
  if (ALIASES[key]) bi = bible.books.findIndex((b) => b.code === ALIASES[key]);
  if (bi < 0) bi = names.findIndex((n) => n.includes(key) && (n[0] === key || n[1] === key));
  if (bi < 0) bi = names.findIndex((n) => n.some((nm) => nm.startsWith(key)));
  if (bi < 0 && key.length >= 2) bi = names.findIndex((n) => subsequence(key, n[0]));
  if (bi < 0) return null;
  const book = bible.books[bi];
  let chS = m[2], vS = m[3];
  if (book.chapters.length === 1 && chS && !vS) { vS = chS; chS = "1"; } // "Jude 3" = Jude 1:3
  const ch = Math.max(1, Math.min(book.chapters.length, parseInt(chS ?? "1", 10)));
  const v = Math.max(1, Math.min(book.chapters[ch - 1], parseInt(vS ?? "1", 10)));
  return bible.chapterStart[bi][ch - 1] + v - 1;
}

function subsequence(key: string, name: string): boolean {
  if (key[0] !== name[0]) return false;
  let j = 0;
  for (const ch of name) if (ch === key[j]) j++;
  return j === key.length;
}
