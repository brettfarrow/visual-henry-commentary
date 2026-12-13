# HENRY//CODEX — design direction

A zoomable, hypertextual map of Scripture with Matthew Henry's commentary as a
layer on top. The feel is a retro terminal "intrusion" display, phosphor on
black, crossed with a printed codex. It is an original look, not a copy of any
show's art or UI.

## Principles

1. **Every verse has an address.** The canon is laid out once, deterministically,
   like pages of a book: books flow into columns, chapters are rows, verses are
   cells read left to right. Hebrews always starts a new column, so Hebrews
   through Revelation share the last one. A cross reference is a real distance on the map, so
   "Isaiah 53 → Matthew 8" is a long magenta jump across the field and
   "John 1:1 → John 1:14" is a short hop.
2. **Zoom is the only navigation verb.** Overview, book, chapter, verse, and every
   level of recursive cross reference live in one world-space scene with one
   camera. Going "deeper" is always zooming in.
3. **Three voices, three colours.** Structure and Scripture text are cyan/ink,
   Matthew Henry is amber, cross references are signal magenta. You can tell what
   you're looking at from colour alone.
4. **Motion explains, never decorates.** Every animation answers "where did this
   come from?": traces draw from source to target, cards bloom out of their
   parent, the camera flies along the link you followed.

## Palette

| Token | Hex | Use |
|---|---|---|
| `bg` | `#04060b` | ink-black field |
| `cyan` | `#3fe0ff` | structure, selection, verse cells, focus |
| `ink` | `#d9f6ff` | Scripture text on dark |
| `amber` | `#ffb547` | Matthew Henry layer (gutter brackets, dossier) |
| `signal` | `#ff3d81` | cross-reference traces, link counts |
| heat ramp | ink-blue → cyan → white | verse cells, by log out-degree |

Grid lines at 4.5–9% cyan, with nothing laid over the canvas.

## Typography

- **HUD and labels:** monospace (`JetBrains Mono`, `IBM Plex Mono`, then system mono). Book codes are USFM-style three-letter IDs (`JHN`, `1CO`).
- **Scripture:** a book serif (`Iowan Old Style`, Palatino, Georgia). KJV's
  bracketed supplied words render in italic, like a printed KJV.
- The contrast of terminal mono and printed serif *is* the concept: machine
  apparatus around an old text.

No web fonts are loaded; the stacks fall back to system fonts so the first paint is instant.

## Zoom levels (level of detail)

Driven by `cellPx`, the on-screen width of one verse cell.

| Level | cellPx | What draws |
|---|---|---|
| **L0 Canon** | < 2.5 | Each chapter row as one bar tinted by average heat. Large book codes. Book-to-book reference arcs (top 160 pairs by votes) with slow flowing dashes. |
| **L1 Book** | 2.5–24 | Individual verse cells (heat colour), book headers, chapter numbers, amber commentary bracket per Henry section in the gutter (two alternating lanes; the hovered or selected section is lit and washed amber), with a notch before each section's first verse. Hover a cell to trace its references across the map, plus dotted amber traces from its Henry section to every verse he cites there (once that book's text has loaded). |
| **L2 Chapter** | 24–90 | Verse numbers inside cells; Henry's section brackets in the gutter left of each book. |
| **L3 Verse** | ≥ 90 | Cells become text panes: reference, out-degree, KJV text with italics, heat stripe. |
| **RX Recursive** | on select | Map dims to 22%; the selected verse grows a ring of its strongest references, each expandable into its own fan. |

## Recursive expansion

- Selecting a verse opens a **ring** of its top 10 references (by OpenBible
  votes) around it; `+N MORE REFS` notes the rest, and the dossier lists up to 60.
- Selecting a child opens a **fan** (≤150°) pointing away from its parent, at
  0.45× the parent's size. Self-similar shrinking means the tree never needs
  relayout and any depth is reachable by zooming.
- References that point back up the current path are skipped, so you don't get
  loops (John 1:1 → Genesis 1:1 → John 1:1).
- Tapping the focused node again collapses it and returns to its parent; tapping
  empty space closes the whole tree. The breadcrumb in the dossier jumps to any ancestor.
- Hovering a node draws a dotted **ghost line** to that verse's real home on
  the map, keeping the two spaces (semantic tree and canonical layout) connected.
- **LOCATE ON MAP** collapses the tree and flies to the verse at L3 with its traces live.
- **READ <BOOK> <CHAPTER>** under the verse opens the whole chapter in the main
  column, left of the dossier (a full-height sheet on phones), with Henry's section
  headings in amber. It follows the selected verse, tapping a verse selects it, and
  ‹ › step through chapters.
- The suggested-verse chips (GEN 1:1, JHN 1:1, PSA 22:1, ISA 53:5, ROM 8:28,
  REV 22:13, two rows of three) show only while nothing is selected.
  They also fade out whenever zooming or panning puts a book's drawn content
  under them, and come back when the area is clear.
- KEY (bottom right) opens a legend for the amber gutter: one bracket per Henry
  section, the next section's bracket offset left and dimmer where he splits a
  chapter, a tick where a section starts mid-row, and the bright bracket for the
  section open in the dossier.
- Favicon: a cyan scroll with verse rows and an amber Henry bracket
  (public/favicon.svg, with PNG and apple-touch fallbacks).

### Henry's citations in the tree

Every expanded node also grows up to 8 **amber, dashed** branches on an outer
arc (1.6× the ring radius, offset half a step from the magenta ones): the
verses Matthew Henry cites in his section on that verse, in the order he first
mentions them, skipping his own passage, the node's ancestors and anything the
OpenBible ring already shows. Amber cards are marked `MH`. They expand like any
other node, so you can follow Henry's own chain of references recursively. A
node waits for its book's commentary file before expanding (instant after the
first fetch). The HENRY toggle turns these branches, the map traces and the gutter brackets off; LINKS does the same for the cyan OpenBible lines and cards. Either toggle regrows an open tree at once.

## Animations

| Moment | Motion | Duration |
|---|---|---|
| Boot | terminal log types in with real counts, then books "compile" in canonical order | ~1.4 s |
| Jump / select | van Wijk–Nuij smooth zoom: pulls out while travelling, lands zoomed in | 350–2200 ms by distance |
| Hover trace | references draw out from the source with a white head, staggered by vote rank; then a packet loops each trace | 380 ms + 14 ms/ref |
| Expand | edges extend, then cards bloom with a slight overshoot | 320 ms edge, 380 ms bloom, 55 ms stagger |
| Decode | card text resolves from random glyphs to KJV, left to right | 700 ms |
| Collapse / close | fade and shrink | 260–320 ms |
| Selection | cyan outline pulses on the source cell | continuous |

`prefers-reduced-motion` turns off flights, decode, packets and dash flow; everything still works with instant cuts.

## Performance approach

- **No per-frame allocation of text layout.** Verse text is wrapped once at a
  reference size and drawn scaled (`text.ts`), so zooming never re-measures text.
- **Batched fills.** Cells are bucketed into 12 heat colours and drawn as 12
  `Path2D` fills per frame, not 31k `fillStyle` changes.
- **Culling** by book rect, then binary search to the first visible row, then
  per-cell x-cull.
- **On-demand rendering.** `requestAnimationFrame` runs only while the camera
  flies or something animates; an idle map costs nothing.
- **Compact data.** The 246,757-edge graph ships as a base64 CSR binary (1.5 MB, 0.66 MB gzip),
  loaded straight into typed arrays.
- Coordinates are transformed in JS (`Camera.toScreenX`) instead of `ctx.setTransform`
  with huge scales, which avoids float precision trouble at deep recursion.

## Open design questions

- Henry's citations are now branches of the recursive tree (below). Still open:
  ranking them per verse rather than per section, since Henry's sections can
  cite 100+ verses and the tree shows the first 8 he mentions.
- Whether recursive trees should be allowed to **branch from two places at once**
  (compare mode) or stay a single tree.
- A WebGL path for L0/L1 if we later want every verse cell to animate at 60 fps on older phones.
