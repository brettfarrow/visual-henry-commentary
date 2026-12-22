// Text version of HENRY//CODEX, for keyboard and screen-reader use.
//
// Same data as the map (books.json, kjv.txt, the cross-reference graph and
// Henry's per-book JSON), shown as plain pages under a hash router:
//
//   #/                      contents: every book, by testament
//   #/GEN                   a book: Henry's introduction, its chapters
//   #/GEN/1                 a chapter: its verses, grouped under Henry's sections
//   #/GEN/1/3               the same chapter, with verse 3 focused
//   #/study/JHN.1.1/GEN.1.1 a study path: each step is a verse or range you
//                           followed from the one before. The last step is shown
//                           with its Henry section, the passages Henry cites and
//                           its cross references; every link appends a step.

import { loadBible, parseRef, type Bible } from "../data";
import {
  loadHenryIndex, loadHenryIntro, loadHenryChapter, loadHenrySection, parseTarget, sectionTargets,
  type Henry, type Para,
} from "../henry";

const BASE = `${import.meta.env.BASE_URL}data/`;
const SITE = "HENRY//CODEX text version";
const XREF_FIRST = 25;
const MAX_PATH = 40;
const OT_BOOKS = 39;

const main = document.getElementById("main") as HTMLElement;
const mapLink = document.getElementById("to-map") as HTMLAnchorElement;
const announcer = document.getElementById("announce") as HTMLElement;

let bible: Bible;
let henry: Henry | null = null;
let firstRender = true;

// ---------- tiny DOM helper (text always goes in as text, never as HTML) ----------
type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string | number | boolean | undefined> = {}, ...kids: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === "class") el.className = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}
const sr = (text: string) => h("span", { class: "sr-only" }, text);

// ---------- references ----------
const bookName = (bi: number) => bible.books[bi].name;

/** "John 1:1", "John 1:1–5", "Genesis 1:31–2:3" for a verse range. */
function rangeLabel(a: number, z = a): string {
  const ba = bible.bookOf[a], ca = bible.chapterOf[a], va = bible.verseOf[a];
  const base = `${bookName(ba)} ${ca}:${va}`;
  if (z === a) return base;
  const bz = bible.bookOf[z], cz = bible.chapterOf[z], vz = bible.verseOf[z];
  if (bz !== ba) return `${base} – ${bookName(bz)} ${cz}:${vz}`;
  return cz === ca ? `${base}–${vz}` : `${base}–${cz}:${vz}`;
}

/** Study-path step for a range: "JHN.1.1" or "JHN.1.1-1.5". */
function stepOf(a: number, z = a): string {
  const s = `${bible.books[bible.bookOf[a]].code}.${bible.chapterOf[a]}.${bible.verseOf[a]}`;
  if (z === a || bible.bookOf[z] !== bible.bookOf[a]) return s;
  return `${s}-${bible.chapterOf[z]}.${bible.verseOf[z]}`;
}

const studyHref = (steps: string[]) => `#/study/${steps.slice(-MAX_PATH).join("/")}`;
const bookHref = (bi: number) => `#/${bible.books[bi].code}`;
const chapterHref = (bi: number, c: number, v?: number) => `#/${bible.books[bi].code}/${c}${v ? `/${v}` : ""}`;

// ---------- shared page parts ----------
function breadcrumbs(items: [string, string | null][]): HTMLElement {
  const last = items.length - 1;
  return h("nav", { class: "crumbs", "aria-label": "Breadcrumb" },
    h("ol", {}, items.map(([label, href], i) =>
      h("li", {}, i === last || !href ? h("span", { "aria-current": i === last ? "page" : undefined }, label) : h("a", { href }, label)))));
}

function pageTitle(text: string): HTMLHeadingElement {
  return h("h1", { tabindex: -1 }, text);
}

function pager(label: string, prev: [string, string] | null, next: [string, string] | null): HTMLElement {
  return h("nav", { class: "pager", "aria-label": label },
    h("ul", {},
      prev && h("li", { class: "prev" }, h("a", { href: prev[1], rel: "prev" }, h("span", { "aria-hidden": "true" }, "← "), prev[0])),
      next && h("li", { class: "next" }, h("a", { href: next[1], rel: "next" }, next[0], h("span", { "aria-hidden": "true" }, " →")))));
}

/** One of Henry's paragraphs. Each reference becomes a link that adds a step to `steps`. */
function para(p: Para, steps: string[] | null, tag: "p" | "span" = "p"): HTMLElement {
  const el = h(tag);
  for (const seg of p) {
    if (typeof seg === "string") { el.append(seg); continue; }
    if (seg[0] === "i") { el.append(h("i", {}, seg[1])); continue; }
    if (seg[0] === "b") { el.append(h("b", {}, seg[1])); continue; }
    const targets = seg[2].map((t) => parseTarget(bible, t)).filter((r): r is [number, number] => !!r);
    const hrefFor = (r: [number, number]) => steps ? studyHref([...steps, stepOf(r[0], r[1])]) : chapterHref(bible.bookOf[r[0]], bible.chapterOf[r[0]], bible.verseOf[r[0]]);
    if (targets.length === 0) { el.append(seg[1]); continue; }
    if (targets.length === 1) {
      // Henry's own wording ("ver. 3", "Ps. cxxxix. 15") plus the plain reference for screen readers.
      const full = rangeLabel(targets[0][0], targets[0][1]);
      el.append(h("a", { href: hrefFor(targets[0]), class: "ref" }, seg[1], seg[1] === full ? null : sr(` (${full})`)));
      continue;
    }
    // Several passages in one citation: keep Henry's words, then a link for each passage.
    el.append(seg[1], " ", h("span", { class: "refset" }, "[",
      targets.flatMap((r, i) => [i ? ", " : "", h("a", { href: hrefFor(r), class: "ref" }, rangeLabel(r[0], r[1]))]), "]"));
  }
  return el;
}

function henryIntro(summary: string, paras: Para[], steps: string[] | null): HTMLElement | null {
  const nonEmpty = paras.filter((p) => p.some((s) => (typeof s === "string" ? s.trim() : true)));
  if (!nonEmpty.length) return null;
  return h("details", { class: "henry-intro" }, h("summary", {}, summary), nonEmpty.map((p) => para(p, steps)));
}

/** Placeholder that fills in once Henry's text (an introduction, a chapter or a section) has arrived. */
function henryAsync<T>(load: Promise<T | null>, build: (b: T) => (Node | null)[]): HTMLElement {
  const box = h("div", { class: "henry-async", "aria-busy": "true" }, h("p", { class: "muted" }, "Loading Matthew Henry’s commentary…"));
  load.then((b) => {
    box.removeAttribute("aria-busy");
    box.replaceChildren(...(b ? build(b).filter((n): n is Node => !!n) : [h("p", { class: "muted" }, "Matthew Henry’s commentary could not be loaded.")]));
  });
  return box;
}

// Psalm 119's acrostic letters ("נ NUN.") are Hebrew script inside English text;
// tag them so screen readers switch language (WCAG 3.1.2).
const HEBREW = /[\u0590-\u05FF]+/g;
function verseText(i: number): string | Node {
  const text = bible.text[i] ?? "";
  if (!/[\u0590-\u05FF]/.test(text)) return text;
  const out = document.createDocumentFragment();
  let at = 0;
  for (const m of text.matchAll(HEBREW)) {
    out.append(text.slice(at, m.index), h("span", { lang: "he" }, m[0]));
    at = m.index! + m[0].length;
  }
  out.append(text.slice(at));
  return out;
}

// ---------- views ----------
function viewContents(): [string, Node[]] {
  const list = (from: number, to: number) => h("ol", { class: "books" },
    bible.books.slice(from, to).map((b, k) => h("li", {}, h("a", { href: bookHref(from + k) }, b.name))));
  return ["Contents", [
    breadcrumbs([["Contents", null]]),
    pageTitle("Contents"),
    h("p", {}, "Choose a book, then a chapter, then a verse. A verse page shows Matthew Henry’s comment on it and its cross references. Follow any of those links to keep studying: each page keeps a study path back to where you started, and breadcrumbs back to these contents."),
    jumpForm(),
    h("section", { "aria-labelledby": "ot" }, h("h2", { id: "ot" }, "Old Testament"), list(0, OT_BOOKS)),
    h("section", { "aria-labelledby": "nt" }, h("h2", { id: "nt" }, "New Testament"), list(OT_BOOKS, bible.books.length)),
  ]];
}

function jumpForm(): HTMLElement {
  const input = h("input", { id: "jump", name: "q", type: "text", autocomplete: "off", spellcheck: "false", "aria-describedby": "jump-hint" });
  // Always in the page and empty until needed, so setting its text is announced (WCAG 4.1.3).
  const err = h("p", { id: "jump-error", class: "error", role: "alert" });
  const form = h("form", { class: "jump", role: "search" },
    h("label", { for: "jump" }, "Go to a passage"),
    h("p", { id: "jump-hint", class: "muted" }, "For example: John 3:16, Psalm 23, or Romans."),
    h("div", { class: "row" }, input, h("button", { type: "submit" }, "Go")),
    err);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = input.value.trim();
    const i = q ? parseRef(bible, q) : null;
    if (i === null) {
      const msg = q ? `No passage matches “${q}”. Try a book name with a chapter and verse, such as John 3:16.` : "Type a passage first, such as John 3:16.";
      // Clear first so the same message is announced again on a second try.
      err.textContent = "";
      setTimeout(() => { err.textContent = msg; }, 50);
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", "jump-hint jump-error");
      input.focus();
      return;
    }
    const nums = q.match(/\d+/g)?.length ?? 0;
    const startsWithNum = /^[1-3]\s*[a-z]/i.test(q);
    const n = nums - (startsWithNum ? 1 : 0);
    const bi = bible.bookOf[i];
    const single = bible.books[bi].chapters.length === 1;
    if (n <= 0) location.hash = bookHref(bi);
    else if (n === 1 && !single) location.hash = chapterHref(bi, bible.chapterOf[i]);
    else location.hash = studyHref([stepOf(i)]);
  });
  return form;
}

function viewBook(bi: number): [string, Node[]] {
  const b = bible.books[bi];
  const prev = bi > 0 ? [bookName(bi - 1), bookHref(bi - 1)] as [string, string] : null;
  const next = bi < bible.books.length - 1 ? [bookName(bi + 1), bookHref(bi + 1)] as [string, string] : null;
  const chapters = b.chapters.map((n, ci) => h("li", {},
    h("a", { href: chapterHref(bi, ci + 1) }, sr("Chapter "), String(ci + 1), sr(`, ${n} verses`))));
  return [b.name, [
    breadcrumbs([["Contents", "#/"], [b.name, null]]),
    pageTitle(b.name),
    h("p", {}, `${b.chapters.length} ${b.chapters.length === 1 ? "chapter" : "chapters"}, ${b.chapters.reduce((x, y) => x + y, 0)} verses.`),
    henryAsync(loadHenryIntro(BASE, b.code), (intro) => [henryIntro(`Matthew Henry’s introduction to ${b.name}`, intro, null)]),
    h("section", { "aria-labelledby": "chapters" }, h("h2", { id: "chapters" }, "Chapters"), h("ol", { class: "chapters" }, chapters)),
    pager("Other books", prev, next),
  ]];
}

function viewChapter(bi: number, c: number, focusVerse?: number): [string, Node[]] {
  const b = bible.books[bi];
  const title = b.chapters.length === 1 ? b.name : `${b.name} ${c}`;
  const first = bible.chapterStart[bi][c - 1];
  const count = b.chapters[c - 1];

  // Verses grouped under Henry's sections, each with its own heading.
  const groups: { k: number; verses: number[] }[] = [];
  for (let v = first; v < first + count; v++) {
    const k = henry ? henry.sectionOf[v] : -1;
    const g = groups[groups.length - 1];
    if (g && g.k === k) g.verses.push(v);
    else groups.push({ k, verses: [v] });
  }
  const verseItem = (v: number) => {
    const n = bible.verseOf[v];
    return h("li", { id: `v${n}`, value: n, tabindex: -1, class: focusVerse === n ? "target" : undefined },
      h("a", { class: "vn", href: studyHref([stepOf(v)]), "aria-label": `Study verse ${n}` }, String(n)),
      " ", h("span", { class: "kjv" }, verseText(v)));
  };
  const textBlocks = groups.map((g) => {
    const list = h("ol", { class: "verses" }, g.verses.map(verseItem));
    if (g.k < 0 || !henry) return list;
    const a = henry.start[g.k], z = henry.end[g.k];
    const span = bible.verseOf[g.verses[0]] === bible.verseOf[g.verses[g.verses.length - 1]]
      ? `Verse ${bible.verseOf[g.verses[0]]}` : `Verses ${bible.verseOf[g.verses[0]]}–${bible.verseOf[g.verses[g.verses.length - 1]]}`;
    const carried = a < first || z >= first + count ? ` (Henry’s section on ${rangeLabel(a, z)})` : "";
    return h("section", { class: "hsec" },
      h("h3", {}, span, henry.heading[g.k] ? `: ${henry.heading[g.k]}` : "", carried), list);
  });

  const prevC = c > 1 ? [bi, c - 1] : bi > 0 ? [bi - 1, bible.books[bi - 1].chapters.length] : null;
  const nextC = c < b.chapters.length ? [bi, c + 1] : bi < bible.books.length - 1 ? [bi + 1, 1] : null;
  const cLabel = ([x, y]: number[]) => bible.books[x].chapters.length === 1 ? bookName(x) : `${bookName(x)} ${y}`;
  const crumbs: [string, string | null][] = b.chapters.length === 1
    ? [["Contents", "#/"], [b.name, null]]
    : [["Contents", "#/"], [b.name, bookHref(bi)], [`Chapter ${c}`, null]];

  return [title, [
    breadcrumbs(crumbs),
    pageTitle(title),
    h("p", {}, `${count} verses. Each verse number opens that verse with Matthew Henry’s comment and its cross references.`),
    h("p", {}, h("a", { href: `./#${b.code}.${c}.${focusVerse ?? 1}` }, `Show ${title} on the visual map`)),
    henryAsync(Promise.all([b.chapters.length === 1 ? loadHenryIntro(BASE, b.code) : null, loadHenryChapter(BASE, b.code, c)]), ([intro, ch]) => {
      return [
        intro ? henryIntro(`Matthew Henry’s introduction to ${b.name}`, intro, null) : null,
        ch ? henryIntro(b.chapters.length === 1 ? "Matthew Henry’s summary of the chapter" : `Matthew Henry’s introduction to ${title}`, ch.intro, null) : null,
      ];
    }),
    h("section", { "aria-labelledby": "text" }, h("h2", { id: "text" }, "Text"), textBlocks),
    pager("Chapters", prevC && [cLabel(prevC), chapterHref(prevC[0], prevC[1])], nextC && [cLabel(nextC), chapterHref(nextC[0], nextC[1])]),
  ]];
}

function viewStudy(rawSteps: string[]): [string, Node[]] | null {
  const steps = rawSteps.filter((s) => parseTarget(bible, s)).slice(-MAX_PATH);
  if (!steps.length) return null;
  const [a, z] = parseTarget(bible, steps[steps.length - 1])!;
  const bi = bible.bookOf[a], c = bible.chapterOf[a], b = bible.books[bi];
  const title = rangeLabel(a, z);
  const single = b.chapters.length === 1;

  const crumbs: [string, string | null][] = [["Contents", "#/"], [b.name, bookHref(bi)]];
  if (!single) crumbs.push([`Chapter ${c}`, chapterHref(bi, c)]);
  const sameChapter = bible.bookOf[z] === bi && bible.chapterOf[z] === c;
  crumbs.push([z === a ? `Verse ${bible.verseOf[a]}` : sameChapter ? `Verses ${bible.verseOf[a]}–${bible.verseOf[z]}` : title, null]);

  const out: Node[] = [breadcrumbs(crumbs)];

  if (steps.length > 1) {
    out.push(h("nav", { class: "path", "aria-labelledby": "path-h" },
      h("h2", { id: "path-h", class: "small" }, `Study path, ${steps.length} steps`),
      h("ol", {}, steps.map((s, i) => {
        const r = parseTarget(bible, s)!;
        const label = rangeLabel(r[0], r[1]);
        return h("li", {}, i === steps.length - 1
          ? h("span", { "aria-current": "step" }, label)
          : h("a", { href: studyHref(steps.slice(0, i + 1)) }, label));
      })),
      h("p", {}, h("a", { href: studyHref([steps[steps.length - 1]]) }, `Start a new path from ${title}`))));
  }

  out.push(pageTitle(title));

  // The passage itself
  const verses: number[] = [];
  for (let v = a; v <= z && verses.length < 200; v++) verses.push(v);
  out.push(verses.length === 1
    ? h("blockquote", { class: "kjv passage" }, h("p", {}, verseText(a)))
    : h("ol", { class: "verses passage" }, verses.map((v) => h("li", { value: bible.verseOf[v] },
        h("span", { class: "vn-static", "aria-hidden": "true" }, String(bible.verseOf[v])), " ",
        sr(`Verse ${bible.verseOf[v]}: `), h("span", { class: "kjv" }, verseText(v))))));
  out.push(h("ul", { class: "actions" },
    h("li", {}, h("a", { href: chapterHref(bi, c, bible.verseOf[a]) }, `Read ${single ? b.name : `${b.name} ${c}`} in full`)),
    h("li", {}, h("a", { href: `./#${b.code}.${c}.${bible.verseOf[a]}` }, `Show ${rangeLabel(a)} on the visual map`))));

  // Henry
  const k = henry ? henry.sectionOf[a] : -1;
  if (henry && k >= 0) {
    const sa = henry.start[k], sz = henry.end[k];
    const heading = henry.heading[k];
    out.push(h("section", { class: "henry", "aria-labelledby": "henry-h" },
      h("h2", { id: "henry-h" }, `Matthew Henry on ${rangeLabel(sa, sz)}`),
      heading ? h("p", { class: "henry-heading" }, heading) : null,
      henryAsync(loadHenrySection(BASE, bible, henry, k), (found) => {
        const cited = sectionTargets(bible, found.section)
          .filter(([x, y]) => !(x === a && y === z));
        return [
          ...found.section.p.map((p) => para(p, steps)),
          cited.length ? h("section", { "aria-labelledby": "cited-h" },
            h("h3", { id: "cited-h" }, `Passages Henry cites here (${cited.length})`),
            h("ol", { class: "refs" }, cited.map(([x, y]) => h("li", {},
              h("a", { href: studyHref([...steps, stepOf(x, y)]) }, rangeLabel(x, y)), " ",
              h("span", { class: "kjv snippet" }, verseText(x), y > x ? " …" : ""))))) : null,
        ];
      })));
  }

  // Cross references (for the first verse of the step), strongest first
  const xa = bible.xOffsets[a], xz = bible.xOffsets[a + 1], total = xz - xa;
  const xItem = (e: number) => {
    const t = bible.xTarget[e];
    const end = Math.min(bible.text.length - 1, t + bible.xExtra[e]);
    return h("li", {},
      h("a", { href: studyHref([...steps, stepOf(t, end)]) }, rangeLabel(t, end)), " ",
      h("span", { class: "kjv snippet" }, verseText(t), end > t ? " …" : ""));
  };
  const xsec = h("section", { class: "xrefs", "aria-labelledby": "xref-h" },
    h("h2", { id: "xref-h" }, `Cross references for ${rangeLabel(a)} (${total})`));
  if (!total) xsec.append(h("p", {}, "No cross references are listed for this verse."));
  else {
    xsec.append(h("p", { class: "muted" }, "Strongest first, by how many readers linked them on OpenBible.info."));
    const list = h("ol", { class: "refs" });
    for (let e = xa; e < Math.min(xz, xa + XREF_FIRST); e++) list.append(xItem(e));
    xsec.append(list);
    if (total > XREF_FIRST) {
      const more = h("button", { type: "button", class: "more" }, `Show all ${total} cross references`);
      more.addEventListener("click", () => {
        const firstNew = list.children.length;
        for (let e = xa + firstNew; e < xz; e++) list.append(xItem(e));
        more.remove();
        const target = list.children[firstNew]?.querySelector("a");
        target?.focus();
        announce(`Showing all ${total} cross references.`);
      });
      xsec.append(more);
    }
  }
  out.push(xsec);
  return [title, out];
}

function viewNotFound(): [string, Node[]] {
  return ["Page not found", [
    breadcrumbs([["Contents", "#/"], ["Not found", null]]),
    pageTitle("Page not found"),
    h("p", {}, "That address doesn’t match a book, chapter or verse. ", h("a", { href: "#/" }, "Go to the contents"), "."),
  ]];
}

// ---------- router ----------
function route() {
  const hash = location.hash;
  if (hash && !hash.startsWith("#/")) return; // in-page anchors leave the view alone
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  let view: [string, Node[]] | null = null;
  let focusVerse: number | undefined;
  let mapHash = "";

  if (!parts.length) view = viewContents();
  else if (parts[0] === "study") {
    view = viewStudy(parts.slice(1));
    const last = view && parseTarget(bible, parts.filter((s) => parseTarget(bible, s)).pop() ?? "");
    if (last) mapHash = `${bible.books[bible.bookOf[last[0]]].code}.${bible.chapterOf[last[0]]}.${bible.verseOf[last[0]]}`;
  } else {
    const bi = bible.books.findIndex((b) => b.code === parts[0].toUpperCase());
    // a one-chapter book (Obadiah, Jude...) opens straight at its text
    if (bi >= 0 && parts.length === 1 && bible.books[bi].chapters.length > 1) view = viewBook(bi);
    else if (bi >= 0 && parts.length === 1) { view = viewChapter(bi, 1); mapHash = `${bible.books[bi].code}.1.1`; }
    else if (bi >= 0) {
      const c = parseInt(parts[1], 10);
      const v = parts[2] ? parseInt(parts[2], 10) : undefined;
      if (c >= 1 && c <= bible.books[bi].chapters.length && (v === undefined || (v >= 1 && v <= bible.books[bi].chapters[c - 1]))) {
        view = viewChapter(bi, c, v);
        focusVerse = v;
        mapHash = `${bible.books[bi].code}.${c}.${v ?? 1}`;
      }
    }
  }
  if (!view) view = viewNotFound();

  const [title, nodes] = view;
  document.title = `${title} · ${SITE}`;
  mapLink.href = mapHash ? `./#${mapHash}` : "./";
  main.replaceChildren(...nodes);

  // Move focus so keyboard and screen-reader users start at the new content.
  if (focusVerse) {
    const li = document.getElementById(`v${focusVerse}`);
    li?.focus();
    li?.scrollIntoView({ block: "center" });
  } else if (!firstRender) {
    window.scrollTo(0, 0);
    main.querySelector("h1")?.focus();
  }
  firstRender = false;
}

function announce(msg: string) {
  announcer.textContent = "";
  setTimeout(() => { announcer.textContent = msg; }, 50);
}

async function start() {
  // The skip link moves focus without touching the router's hash.
  document.querySelector<HTMLAnchorElement>("a.skip")?.addEventListener("click", (e) => {
    e.preventDefault();
    main.focus();
  });
  try {
    bible = await loadBible(BASE);
    henry = await loadHenryIndex(bible, BASE).catch(() => null);
  } catch {
    main.replaceChildren(h("h1", {}, "Couldn’t load the text"), h("p", {}, "The Bible text didn’t load. Check your connection and reload the page."));
    return;
  }
  window.addEventListener("hashchange", route);
  route();
}

start();
