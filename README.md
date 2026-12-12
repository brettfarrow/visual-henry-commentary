# HENRY//CODEX

A visual, hypertextual expansion of Matthew Henry's commentary: a zoomable
HTML Canvas map of the King James Bible where every verse has an address,
cross references are traces across the map, and any reference can be expanded
recursively.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
```

Try a deep link: `/#JHN-1-1`.

**Controls:** scroll or pinch to zoom, drag to pan, tap a book to fly in, tap a
verse to open its reference tree and Henry's comment on it (amber links in his text open the verse he cites), tap a node to go deeper, tap it again to back
out, tap empty space or press Esc to close. `/` focuses GOTO (accepts `John 3:16`,
`jn 3 16`, `1 cor 13`, `Jude 3`).

- Design direction: [docs/DESIGN.md](docs/DESIGN.md)
- Data sources, licenses and formats: [docs/DATA.md](docs/DATA.md)

## Code map

| File | Role |
|---|---|
| `src/data.ts` | loads `books.json`, `kjv.txt`, `xref.b64.txt` into typed arrays; reference parsing |
| `src/layout.ts` | the codex layout and O(log n) hit testing |
| `src/camera.ts` | world/screen camera, smooth zoom-pan flights |
| `src/constellation.ts` | the recursive reference tree |
| `src/text.ts` | wrap-once/draw-scaled verse text, KJV italics, decode effect |
| `src/render.ts` | all canvas drawing, by level of detail |
| `src/henry.ts` | Matthew Henry layer: section index, per-book lazy loading, reference parsing, paragraph DOM |
| `src/main.ts` | input, HUD, dossier, render loop |
| `scripts/build_data.py` | builds `public/data` from scrollmapper/bible_databases |
| `scripts/build_henry.py` | builds `public/data/henry` from CCEL's ThML volumes in `sources/ccel/` |

## Credits

KJV 1769 text, public domain. Cross references from
[OpenBible.info](https://www.openbible.info/labs/cross-references/), CC BY,
via [scrollmapper/bible_databases](https://github.com/scrollmapper/bible_databases) (MIT).
Matthew Henry's *Commentary on the Whole Bible* (1708–1714, public domain), from the
[Christian Classics Ethereal Library](https://ccel.org/ccel/henry/mhc) ThML edition; see docs/DATA.md.
