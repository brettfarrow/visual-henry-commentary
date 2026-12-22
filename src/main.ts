import { loadBible, parseRef, refLabel, targetLabel, type Bible } from "./data";
import { buttonsBox, homeView, isCovered, type Box } from "./chipcover";
import { buildLayout, hitVerse, verseCenter, CELL_W, PY, type Layout } from "./layout";
import { Camera } from "./camera";
import { Constellation, type CNode } from "./constellation";
import { render, pickNode, type Scene } from "./render";
import { loadHenryIndex, loadHenryIntro, loadHenrySection, henrySectionIfReady, sectionTargets, parseTarget, renderPara, type Henry, type Para } from "./henry";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $("map") as HTMLCanvasElement;
const ctx = canvas.getContext("2d", { alpha: false })!;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
/** on touch, a tap selects a verse only once rows are at least this far apart on screen (CSS px) */
const TOUCH_ROW_PX = 18;
/** ...otherwise it zooms in until they are this far apart */
const TOUCH_ZOOM_PX = 26;

const bootLog = $("boot-log");
// one block per line, so a line too long for a phone wraps with a hanging indent instead of widening the screen
const log = (html: string) => { bootLog.insertAdjacentHTML("beforeend", `<div class="l">${html}</div>`); };

async function main() {
  log("HENRY//CODEX  build 0.1  ::  cold boot");
  log("> mount /data ...");
  let bible: Bible;
  try {
    bible = await loadBible(`${import.meta.env.BASE_URL}data/`, (m) => log(`> ${m}`));
  } catch (err) {
    log(`<span class="err">! ${(err as Error).message}</span>`);
    return;
  }
  const henry = await loadHenryIndex(bible, `${import.meta.env.BASE_URL}data/`).catch(() => null);
  const t0 = performance.now();
  const L = buildLayout(bible);
  log(`<span class="ok">✓ KJV 1769</span>          ${bible.text.length.toLocaleString()} verses / ${bible.books.length} books`);
  log(`<span class="ok">✓ xref graph</span>        ${bible.xTarget.length.toLocaleString()} edges (OpenBible.info, votes ≥ 3)`);
  log(`<span class="ok">✓ codex layout</span>      ${Math.round(L.width)}×${Math.round(L.height)} world units in ${(performance.now() - t0).toFixed(0)} ms`);
  if (henry) log(`<span class="ok">✓ henry layer</span>       ${henry.heading.length.toLocaleString()} sections, Matthew Henry's Commentary (CCEL)`);
  else log(`<span class="warn">… henry layer</span>       index missing, chapter brackets only`);
  log("> link established_");
  await new Promise((r) => setTimeout(r, reducedMotion ? 0 : 520));
  $("boot").classList.add("done");
  start(bible, henry, L);
}

function start(bible: Bible, henry: Henry | null, L: Layout) {
  const base = `${import.meta.env.BASE_URL}data/`;
  const cam = new Camera();
  const con = new Constellation();
  const S: Scene = {
    bible, henry, L, cam, con,
    hoverVerse: -1, hoverNode: null, selectedVerse: -1, traceStart: 0,
    boot: performance.now(),
    settings: { links: true, henry: true, reducedMotion },
  };
  let dpr = 1;
  let raf = 0;
  const panelW = () => {
    if (window.innerWidth <= 720 || $("dossier").hidden) return 0;
    return $("dossier").offsetWidth + 32 + ($("reader").hidden ? 0 : $("reader").offsetWidth + 16);
  };
  const panelH = () => (window.innerWidth <= 720 && !$("dossier").hidden ? window.innerHeight * 0.42 : 0);

  function resize() {
    chipBox = null; logoBox = null; homeScale = 0;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    cam.w = window.innerWidth; cam.h = window.innerHeight;
    cam.minScale = Math.min(cam.w / L.width, cam.h / L.height) * 0.5;
    request();
  }

  /** the whole canon, framed beside or below the suggested-verse chips so they stay clear */
  const home = () => homeView(L, cam, buttonsBox($("chips")), bottomBarTop());
  /** where the bottom buttons begin; on a phone they take a full-width row, so framing keeps above them */
  const bottomBarTop = () => {
    if (window.innerWidth > 720) return cam.h;
    const r = $("t-home").parentElement!.getBoundingClientRect();
    return r.height ? r.top - 8 : cam.h;
  };

  /** frame a world box in the part of the screen the dossier doesn't cover */
  function frame(b: { x: number; y: number; w: number; h: number }, pad = 0.86) {
    const pw = panelW(), ph = panelH();
    // on a phone the dossier covers the bottom bar, so only the top bar (about 72px) is in the way
    const top = window.innerWidth <= 720 && ph ? 72 : 40;
    const availW = cam.w - pw, availH = cam.h - ph - 90;
    const scale = Math.min((availW * pad) / b.w, (availH * pad) / b.h, cam.maxScale);
    const cx = b.x + b.w / 2 + pw / 2 / scale;
    const cy = b.y + b.h / 2 + (ph / 2 - top / 2) / scale;
    cam.flyTo({ cx, cy, scale }, performance.now(), reducedMotion);
    request();
  }

  // ---------- render loop (on demand) ----------
  let frames = 0, fpsT = performance.now(), fps = 0;
  function request() { if (!raf) raf = requestAnimationFrame(tick); }
  function tick(now: number) {
    raf = 0;
    const flying = cam.tick(now);
    con.sweep(now);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const animating = render(ctx, S, now);
    frames++;
    if (now - fpsT > 500) { fps = Math.round((frames * 1000) / (now - fpsT)); frames = 0; fpsT = now; }
    readout();
    updateChipCover();
    updateLogoCover();
    if (flying || animating) request();
  }

  /** Hide the suggested-verse chips while any book's drawn content sits under them. */
  let chipBox: Box | null = null, chipsCovered = false;
  function updateChipCover() {
    const chips = $("chips");
    if (chips.hidden) return;
    chipBox ??= buttonsBox(chips);
    if (!chipBox) return;
    const covered = isCovered(L, cam, chipBox);
    if (covered !== chipsCovered) { chipsCovered = covered; chips.classList.toggle("covered", covered); }
  }

  /**
   * Fade the HENRY//CODEX logo (and its cursor) once the map is zoomed in past the home
   * view, or whenever a book is drawn under it, the same way the chips fade.
   * visibility:hidden also takes it out of the accessibility tree while it's gone.
   */
  let logoBox: Box | null = null, logoHidden = false, homeScale = 0;
  function updateLogoCover() {
    const logo = document.querySelector<HTMLElement>(".logo");
    if (!logo) return;
    logoBox ??= buttonsBox(logo.parentElement!);
    homeScale ||= home().scale;
    if (!logoBox) return;
    const hide = cam.scale > homeScale * 1.12 || isCovered(L, cam, logoBox);
    if (hide !== logoHidden) { logoHidden = hide; logo.classList.toggle("covered", hide); }
  }

  const phoneWidth = window.matchMedia("(max-width: 720px)");
  function readout() {
    if (phoneWidth.matches) return; // hidden on phones (style.css), so skip the per-frame write
    const cellPx = CELL_W * cam.scale;
    const lod = con.root ? `RX  DEPTH ${con.focus?.depth ?? 0}` : cellPx < 2.5 ? "L0  CANON" : cellPx < 24 ? "L1  BOOK" : cellPx < 90 ? "L2  CHAPTER" : "L3  VERSE";
    const center = hitVerse(bible, L, cam.cx, cam.cy);
    $("readout").innerHTML =
      `<b>${lod}</b>   ZOOM ${cam.scale.toFixed(cam.scale < 1 ? 3 : 1)}×   ${fps} FPS\n` +
      `CENTER ${center >= 0 ? refLabel(bible, center) : "—"}   ${Math.round(cam.cx)}, ${Math.round(cam.cy)}`;
  }

  // ---------- constellation + dossier ----------
  // Henry's citations become amber branches of the tree. A card opens at once with
  // its cross references; his branches grow in when his text on that chapter
  // arrives (one small file per chapter, so usually a moment later).
  con.henryTargets = (v) => {
    if (!henry || !S.settings.henry) return [];
    const k = henry.sectionOf[v];
    if (k < 0) return [];
    const found = henrySectionIfReady(bible, henry, k);
    if (!found) return null;
    const out: number[] = [];
    for (const [a] of sectionTargets(bible, found.section)) {
      if (a >= henry.start[k] && a <= henry.end[k]) continue; // his own passage
      if (!out.includes(a)) out.push(a);
    }
    return out;
  };
  /** Run fn now; if Henry's text for v's chapter is still on its way, grow his branches when it lands. */
  function withHenry(v: number, fn: () => void) {
    fn();
    const k = henry && S.settings.henry ? henry.sectionOf[v] : -1;
    if (k < 0 || henrySectionIfReady(bible, henry!, k)) return;
    loadHenrySection(base, bible, henry!, k).then(() => {
      if (!con.root || con.closing) return;
      if (con.growPendingHenry(performance.now()) && con.focus) frame(con.bounds(con.focus));
      request();
    });
  }

  function openAt(v: number) {
    withHenry(v, () => {
      const [x, y] = verseCenter(L, v);
      S.selectedVerse = v;
      S.hoverVerse = -1;
      const root = con.open(bible, v, x, y, performance.now());
      showDossier(root);
      frame(con.bounds(root));
    });
  }

  function focusNode(n: CNode) {
    withHenry(n.verse, () => {
      con.focus = n;
      if (!n.expanded) con.expand(bible, n, performance.now());
      showDossier(n);
      frame(con.bounds(n));
    });
  }

  function closeAll() {
    con.close(performance.now());
    S.hoverNode = null;
    S.selectedVerse = -1;
    $("dossier").hidden = true;
    $("reader").hidden = true;
    $("chips").hidden = false;
    setHash("");
    saveState({ path: [] });
    request();
  }

  /** Reopen a saved selection: the root verse, then each card down the saved path, as far as it still exists. */
  async function restorePath(path: number[]) {
    const ready = (v: number) => {
      const k = henry && S.settings.henry ? henry.sectionOf[v] : -1;
      return k >= 0 ? loadHenrySection(base, bible, henry!, k) : Promise.resolve(null);
    };
    const valid = path.filter((v) => Number.isInteger(v) && v >= 0 && v < bible.text.length);
    if (!valid.length) return;
    await ready(valid[0]);
    const now = performance.now();
    const [x, y] = verseCenter(L, valid[0]);
    S.selectedVerse = valid[0];
    let node = con.open(bible, valid[0], x, y, now);
    for (const v of valid.slice(1)) {
      const next = node.children.find((c) => c.verse === v && !c.dying);
      if (!next) break;
      await ready(v);
      con.expand(bible, next, performance.now());
      node = next;
    }
    con.focus = node;
    showDossier(node);
    frame(con.bounds(node));
  }

  function showDossier(n: CNode) {
    const v = n.verse;
    const book = bible.books[bible.bookOf[v]];
    $("d-ref").textContent = `${book.name.toUpperCase()} ${bible.chapterOf[v]}:${bible.verseOf[v]}`;
    $("d-text").innerHTML = escape(bible.text[v]).replace(/\[([^\]]+)\]/g, "<i>$1</i>");
    showHenry(v, n);
    const path = con.path(n);
    const crumbs = $("d-path");
    crumbs.innerHTML = "";
    path.forEach((p, i) => {
      if (i) crumbs.append(" › ");
      const b = document.createElement("button");
      b.textContent = refLabel(bible, p.verse);
      b.onclick = () => focusNode(p);
      crumbs.append(b);
    });
    const a = bible.xOffsets[v], z = bible.xOffsets[v + 1];
    $("d-xcount").textContent = `// ${z - a}`;
    const ol = $("d-xrefs");
    ol.innerHTML = "";
    for (let e = a; e < Math.min(z, a + 60); e++) {
      const li = document.createElement("li");
      const t = bible.xTarget[e];
      li.innerHTML = `<span class="r">${targetLabel(bible, e)}<small>${bible.xVotes[e]} votes</small></span><span class="t">${escape(bible.text[t]).replace(/\[([^\]]+)\]/g, "<i>$1</i>")}</span>`;
      li.onclick = () => {
        const child = n.children.find((c) => c.edge === e && !c.dying);
        if (child) focusNode(child); else openAt(t);
      };
      ol.append(li);
    }
    $("d-chapter").textContent = `READ ${book.name.toUpperCase()} ${bible.chapterOf[v]} ›`;
    $("d-chapter").onclick = () => openReader(bible.bookOf[v], bible.chapterOf[v], v);
    if (!$("reader").hidden) openReader(bible.bookOf[v], bible.chapterOf[v], v, false);
    $("chips").hidden = true;
    $("dossier").hidden = false;
    $("dossier").scrollTop = 0;
    setHash(`${book.code}-${bible.chapterOf[v]}-${bible.verseOf[v]}`);
    saveState({ path: path.map((p) => p.verse) });
  }

  // ---------- chapter reader ----------
  // The whole chapter in the main column, left of the dossier. It follows the
  // selected verse; tapping a verse selects it.
  let readerAt: [number, number] = [-1, -1];
  function openReader(b: number, c: number, sel: number, scroll = true) {
    const box = $("r-text");
    const book = bible.books[b];
    const same = readerAt[0] === b && readerAt[1] === c;
    readerAt = [b, c];
    $("r-title").textContent = `${book.name.toUpperCase()} ${c}`;
    $<HTMLButtonElement>("r-prev").disabled = b === 0 && c === 1;
    $<HTMLButtonElement>("r-next").disabled = b === bible.books.length - 1 && c === book.chapters.length;
    if (!same) {
      box.innerHTML = "";
      const first = bible.chapterStart[b][c - 1];
      const n = book.chapters[c - 1];
      for (let v = first; v < first + n; v++) {
        const k = henry && S.settings.henry ? henry.sectionOf[v] : -1;
        if (k >= 0 && henry!.start[k] === v && henry!.heading[k]) {
          const h = document.createElement("h4");
          h.textContent = henry!.heading[k];
          box.append(h);
        }
        const p = document.createElement("p");
        p.dataset.v = String(v);
        p.innerHTML = `<sup>${bible.verseOf[v]}</sup>${escape(bible.text[v]).replace(/\[([^\]]+)\]/g, "<i>$1</i>")}`;
        p.onclick = () => { con.root = null; openAt(v); };
        box.append(p);
      }
    }
    let cur: HTMLElement | null = null;
    for (const p of box.querySelectorAll<HTMLElement>("p")) {
      const on = Number(p.dataset.v) === sel;
      p.classList.toggle("sel", on);
      if (on) cur = p;
    }
    const wasHidden = $("reader").hidden;
    $("reader").hidden = false;
    if (cur && (scroll || !same)) cur.scrollIntoView({ block: "center", behavior: wasHidden || reducedMotion ? "auto" : "smooth" });
    else if (!same) $("reader").scrollTop = 0;
    if (wasHidden && con.focus) frame(con.bounds(con.focus));
  }
  function stepChapter(d: number) {
    let [b, c] = readerAt;
    c += d;
    if (c < 1) { if (b === 0) return; b--; c = bible.books[b].chapters.length; }
    else if (c > bible.books[b].chapters.length) { if (b === bible.books.length - 1) return; b++; c = 1; }
    openReader(b, c, S.selectedVerse);
    $("reader").scrollTop = 0;
  }
  $("r-prev").onclick = () => stepChapter(-1);
  $("r-next").onclick = () => stepChapter(1);
  $("r-close").onclick = () => {
    $("reader").hidden = true;
    if (con.focus) frame(con.bounds(con.focus));
  };

  // ---------- Matthew Henry ----------
  let henryFor = -1;
  function showHenry(v: number, node: CNode) {
    const box = $("d-henry");
    const range = $("d-hrange");
    henryFor = v;
    box.innerHTML = "";
    range.textContent = "";
    const k = henry ? henry.sectionOf[v] : -1;
    if (!henry || k < 0) {
      box.append(note("No commentary section covers this verse."));
      return;
    }
    const book = bible.books[henry.bookOfSection[k]];
    range.textContent = `// ${sectionLabel(k)}`;
    box.append(note(`Loading Henry on ${sectionLabel(k)}…`));
    loadHenrySection(base, bible, henry, k).then((found) => {
      if (henryFor !== v) return;
      box.innerHTML = "";
      if (!found) { box.append(note("Couldn't load the commentary for this passage.")); return; }
      const { chapter, section } = found;
      const onRef = (targets: string[]) => {
        const r = parseTarget(bible, targets[0]);
        if (!r) return;
        const child = node.children.find((c) => c.verse === r[0] && !c.dying);
        if (child) focusNode(child); else openAt(r[0]);
      };
      if (section.h) {
        const h = document.createElement("h4");
        h.textContent = section.h;
        box.append(h);
      }
      const paras = section.p;
      const FIRST = 3;
      paras.slice(0, FIRST).forEach((p) => box.append(renderPara(p, onRef)));
      if (paras.length > FIRST) {
        const rest = document.createElement("div");
        rest.hidden = true;
        paras.slice(FIRST).forEach((p) => rest.append(renderPara(p, onRef)));
        const more = document.createElement("button");
        more.type = "button";
        more.className = "more";
        more.textContent = `READ ALL ${paras.length} PARAGRAPHS`;
        more.onclick = () => { rest.hidden = false; more.remove(); };
        box.append(rest, more);
      }
      if (chapter.intro.length) box.append(details(`CHAPTER ${chapter.c} OVERVIEW`, chapter.intro, onRef));
      if (bible.chapterOf[v] === 1) {
        // the book's introduction is its own small file
        const slot = document.createElement("div");
        box.append(slot);
        loadHenryIntro(base, book.code).then((intro) => {
          if (henryFor === v && intro?.length) slot.replaceWith(details(`INTRODUCTION TO ${book.name.toUpperCase()}`, intro, onRef));
        });
      }
      request();
    });
  }

  function sectionLabel(k: number) {
    const a = henry!.start[k], z = henry!.end[k];
    const code = bible.books[bible.bookOf[a]].code;
    if (a === z) return `${code} ${bible.chapterOf[a]}:${bible.verseOf[a]}`;
    const tail = bible.chapterOf[a] === bible.chapterOf[z] ? `${bible.verseOf[z]}` : `${bible.chapterOf[z]}:${bible.verseOf[z]}`;
    return `${code} ${bible.chapterOf[a]}:${bible.verseOf[a]}-${tail}`;
  }

  function details(title: string, paras: Para[], onRef: (t: string[]) => void) {
    const d = document.createElement("details");
    const sum = document.createElement("summary");
    sum.textContent = title;
    d.append(sum);
    paras.forEach((p) => d.append(renderPara(p, onRef)));
    return d;
  }

  function note(text: string) {
    const p = document.createElement("p");
    p.className = "note";
    p.textContent = text;
    return p;
  }

  $("d-close").onclick = closeAll;
  $("d-locate").onclick = () => {
    const v = con.focus?.verse ?? S.selectedVerse;
    if (v < 0) return;
    closeAll();
    S.selectedVerse = v;
    S.hoverVerse = v;
    S.traceStart = performance.now() + 600;
    const [x, y] = verseCenter(L, v);
    const scale = 90 / CELL_W;
    cam.flyTo({ cx: x, cy: y, scale }, performance.now(), reducedMotion);
    request();
  };

  // ---------- input ----------
  const pointers = new Map<number, { x: number; y: number }>();
  let down: { x: number; y: number; moved: boolean; t: number; touch: boolean } | null = null;
  let pinch: { d: number; cx: number; cy: number } | null = null;

  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) down = { x: e.clientX, y: e.clientY, moved: false, t: performance.now(), touch: e.pointerType !== "mouse" };
    if (pointers.size === 2) {
      const [p, q] = [...pointers.values()];
      pinch = { d: Math.hypot(p.x - q.x, p.y - q.y), cx: (p.x + q.x) / 2, cy: (p.y + q.y) / 2 };
      if (down) down.moved = true;
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) { hover(e.clientX, e.clientY); return; }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const [p, q] = [...pointers.values()];
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      const cx = (p.x + q.x) / 2, cy = (p.y + q.y) / 2;
      cam.panBy(cx - pinch.cx, cy - pinch.cy);
      cam.zoomAt(cx, cy, d / pinch.d);
      pinch = { d, cx, cy };
      request();
      return;
    }
    if (down) {
      // a fingertip wobbles more than a mouse, so a touch has to travel further before it counts as a drag
      if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > (down.touch ? 12 : 6)) { down.moved = true; canvas.classList.add("grab"); }
      if (down.moved) { cam.panBy(e.clientX - prev.x, e.clientY - prev.y); request(); }
    }
  });

  const end = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      canvas.classList.remove("grab");
      if (down && !down.moved && e.type === "pointerup") tap(e.clientX, e.clientY, down.touch);
      down = null;
    }
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", () => { if (!pointers.size) { S.hoverVerse = con.root ? S.hoverVerse : -1; S.hoverNode = null; request(); } });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const k = e.ctrlKey ? 0.012 : 0.0016;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    cam.zoomAt(e.clientX, e.clientY, Math.exp(-dy * k));
    request();
  }, { passive: false });

  canvas.addEventListener("dblclick", (e) => {
    cam.flyTo({ cx: cam.toWorldX(e.clientX), cy: cam.toWorldY(e.clientY), scale: cam.scale * 3 }, performance.now(), reducedMotion);
    request();
  });

  function hover(sx: number, sy: number) {
    const now = performance.now();
    if (con.root) {
      const n = pickNode(S, sx, sy, now);
      if (n !== S.hoverNode) { S.hoverNode = n; canvas.style.cursor = n ? "pointer" : ""; request(); }
      return;
    }
    const v = CELL_W * cam.scale >= 1.5 ? hitVerse(bible, L, cam.toWorldX(sx), cam.toWorldY(sy)) : -1;
    if (v !== S.hoverVerse) {
      S.hoverVerse = v; S.traceStart = now; request();
      // fetch Henry's text for the chapter under the cursor so his citations can be traced
      const k = v >= 0 && henry && S.settings.henry && CELL_W * cam.scale >= 9 ? henry.sectionOf[v] : -1;
      if (k >= 0) loadHenrySection(base, bible, henry!, k).then(() => request());
    }
  }

  function tap(sx: number, sy: number, touch = false) {
    const now = performance.now();
    if (con.root) {
      const n = pickNode(S, sx, sy, now, touch ? 20 : 0);
      if (!n) { closeAll(); return; }
      if (n === con.focus && n.parent) {
        con.collapse(n, now);
        focusNode(n.parent);
      } else focusNode(n);
      return;
    }
    const wx = cam.toWorldX(sx), wy = cam.toWorldY(sy);
    if (CELL_W * cam.scale < 4) {
      const b = L.books.findIndex((r) => wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h);
      if (b >= 0) {
        const r = L.books[b];
        const h = Math.min(r.h, (r.w * cam.h) / cam.w);
        cam.flyTo(cam.fit(r.x, r.y, r.w, h, 0.92), now, reducedMotion);
        request();
      }
      return;
    }
    // Rows closer together than a fingertip: zoom in on the spot first, so the next
    // tap lands on the verse that was meant instead of a neighbour.
    if (touch && PY * cam.scale < TOUCH_ROW_PX) {
      if (L.books.some((r) => wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h)) {
        cam.flyTo({ cx: wx, cy: wy, scale: TOUCH_ZOOM_PX / PY }, now, reducedMotion);
        request();
      }
      return;
    }
    const v = hitVerse(bible, L, wx, wy);
    if (v >= 0) openAt(v);
  }

  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === "Escape") closeAll();
    if (e.key === "/") { e.preventDefault(); $<HTMLInputElement>("q").focus(); }
    if (e.key === "+" || e.key === "=") { cam.zoomAt(cam.w / 2, cam.h / 2, 1.4); request(); }
    if (e.key === "-") { cam.zoomAt(cam.w / 2, cam.h / 2, 1 / 1.4); request(); }
  });

  // ---------- HUD ----------
  $("goto").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>("q");
    const v = parseRef(bible, input.value);
    if (v === null) { input.style.color = "var(--signal)"; setTimeout(() => (input.style.color = ""), 600); return; }
    input.blur();
    if (con.root) { con.root = null; con.focus = null; }
    openAt(v);
  });

  const chips = ["GEN 1:1", "JHN 1:1", "PSA 22:1", "ISA 53:5", "ROM 8:28", "REV 22:13"];
  for (const c of chips) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = c;
    b.onclick = () => { const v = parseRef(bible, c); if (v !== null) { con.root = null; openAt(v); } };
    $("chips").append(b);
  }

  const toggles: Record<"links" | "henry", [string, (on: boolean) => void]> = {
    links: ["t-links", (on) => { S.settings.links = on; con.showXrefs = on; }],
    henry: ["t-henry", (on) => { S.settings.henry = on; readerAt = [-1, -1]; }],
  };
  /** regrow the open tree along the same path, so a toggle shows at once */
  const regrow = () => {
    if (!con.root || con.closing) return;
    restorePath(con.path(con.focus ?? con.root).map((n) => n.verse));
  };
  const setToggle = (key: keyof typeof toggles, on: boolean) => {
    const [id, fn] = toggles[key];
    $(id).classList.toggle("on", on);
    fn(on);
  };
  for (const key of Object.keys(toggles) as (keyof typeof toggles)[]) {
    const el = $(toggles[key][0]);
    el.onclick = () => { setToggle(key, !el.classList.contains("on")); saveState({ [key]: el.classList.contains("on") }); regrow(); request(); };
  }
  // KEY: the legend for Henry's section brackets
  const keyBtn = $("t-key"), legend = $("legend");
  const setLegend = (open: boolean) => { legend.hidden = !open; keyBtn.setAttribute("aria-expanded", String(open)); };
  keyBtn.onclick = () => setLegend(legend.hidden);
  $("l-close").onclick = () => setLegend(false);
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && !legend.hidden) setLegend(false); });
  $("t-home").onclick = () => { closeAll(); cam.flyTo(home(), performance.now(), reducedMotion); request(); };
  $("t-reset").onclick = () => {
    for (const key of Object.keys(toggles) as (keyof typeof toggles)[]) setToggle(key, true);
    closeAll();
    clearState();
    cam.flyTo(home(), performance.now(), reducedMotion);
    request();
  };

  window.addEventListener("resize", resize);
  resize();
  cam.set(home());

  // saved toggles, then a deep link (#JHN.1.1) or else the saved selection
  const saved = loadState();
  for (const key of Object.keys(toggles) as (keyof typeof toggles)[]) if (saved[key] === false) setToggle(key, false);
  const m = location.hash.match(/^#([1-3]?[A-Z]{2,3})[.-](\d+)[.-](\d+)$/i);
  const linked = m ? parseRef(bible, `${m[1]} ${m[2]}:${m[3]}`) : null;
  if (linked !== null) setTimeout(() => openAt(linked), reducedMotion ? 0 : 900);
  else if (saved.path?.length) setTimeout(() => restorePath(saved.path!), reducedMotion ? 0 : 900);
  request();
}

// ---------- saved state (localStorage) ----------
interface SavedState { path?: number[]; links?: boolean; henry?: boolean }
const STATE_KEY = "henry-codex:state:v1";

function loadState(): SavedState {
  try {
    const v = JSON.parse(localStorage.getItem(STATE_KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch { return {}; }
}

function saveState(patch: SavedState) {
  try { localStorage.setItem(STATE_KEY, JSON.stringify({ ...loadState(), ...patch })); } catch { /* storage off or full */ }
}

function clearState() {
  try { localStorage.removeItem(STATE_KEY); } catch { /* storage off */ }
}

function setHash(h: string) {
  try { history.replaceState(null, "", h ? `#${h}` : location.pathname + location.search); } catch { /* sandboxed viewers may refuse */ }
}

function escape(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

main();
