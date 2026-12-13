# Text version (read.html)

The map is a canvas and is not meant for Tab browsing. `read.html` is the same
content as plain pages for keyboard and screen-reader users. On the map, the
first Tab stop is a "Text version" link; it opens the verse that is selected on
the map, if any.

## Pages (hash routes, so the back button and bookmarks work)

| Address | Page |
|---|---|
| `read.html#/` | Contents: the books by testament, plus a "Go to a passage" box |
| `#/GEN` | A book: Henry's introduction (collapsed) and a grid of chapter links. One-chapter books open at their text. |
| `#/GEN/1` | A chapter: verses grouped under a heading for each of Henry's sections. Each verse number opens the verse. |
| `#/GEN/1/3` | The same chapter, with verse 3 focused and highlighted |
| `#/study/JHN.1.1/GEN.1.1/...` | A study path. The last step is shown: its text, Henry's section with every citation as a link, the passages Henry cites, and its cross references (25, then "Show all"). Every link adds a step, so the path works like the map's recursive tree. |

Every page has breadcrumbs (Contents › Book › Chapter › Verse). Study pages also
list the path so far, with a link to each earlier step and one to start a new path.

## What it does for accessibility

- Real links, buttons, headings (one h1 per page, h2 for parts, h3 for Henry's
  sections), landmarks, a breadcrumb `nav` with `aria-current`, and a skip link.
- On each page change focus moves to the h1 (or the chosen verse) and the
  document title changes, so screen readers announce the new page.
- Henry's citations keep his wording ("ver. 3", "Ps. cxxxix. 15") and add the
  plain reference as screen-reader text; a citation of several passages gets a
  link for each.
- Colours: every text colour is at least 7:1 on its background in both the dark
  and light themes (the page follows the system setting), above WCAG 2.2 AA's
  4.5:1. The focus ring is a 3px outline at 7:1 or more. Ratios are noted in
  `src/read/read.css`.
- Sizes are in rem, the page zooms (no `maximum-scale`), controls are at least
  44px tall, layout reflows to one column, and forced-colours mode keeps borders.

Checked with axe-core (all rules but colour contrast, which was computed
separately) on contents, book, chapter, verse and study-path pages.
