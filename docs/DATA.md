# Data sources

| Layer | Source | License | Format in this repo |
|---|---|---|---|
| KJV text | [scrollmapper/bible_databases](https://github.com/scrollmapper/bible_databases) `formats/json/KJV.json` (KJV 1769, from CrossWire SWORD) | KJV text is public domain in the US (Crown rights apply in the UK). Repo is MIT. | `public/data/kjv.txt`, one verse per line, 31,102 lines |
| Cross references | [OpenBible.info cross references](https://www.openbible.info/labs/cross-references/), as redistributed in scrollmapper `formats/sqlite/extras/cross_references_*.db` | **CC BY**: attribution required (credited in the dossier and README) | `public/data/xref.b64.txt`, CSR graph (base64) |
| Matthew Henry | [CCEL](https://ccel.org/ccel/henry/mhc), *Commentary on the Whole Bible (Complete)*, ThML `mhc1.xml`…`mhc6.xml`, kept as downloaded in `sources/ccel/` | Henry's text (1708–1714) is public domain; CCEL's volume index marks the work Public Domain. The XML files carry a "Copyright Christian Classics Ethereal Library" comment for their digital edition, so check CCEL's terms before publishing the raw files. | `public/data/henry/index.json` + `public/data/henry/<CODE>/<c>.json` + `public/data/henry/<CODE>/intro.json` |

Book order and codes: `public/data/books.json` (66 books, USFM-style codes, verse counts per chapter).

## Rebuilding

```bash
git clone --depth 1 --filter=blob:none --no-checkout https://github.com/scrollmapper/bible_databases /tmp/bdb
git -C /tmp/bdb checkout HEAD -- formats/json/KJV.json formats/sqlite/extras/
npm run data -- /tmp/bdb/formats public/data 3   # last arg: minimum OpenBible votes
```

`votes ≥ 3` keeps 246,757 of ~433k distinct edges and drops the noisiest ones.
OpenBible votes can be negative; those are always dropped.

### `xref.b64.txt` layout

Base64 of this little-endian binary (base64 so hosts that refuse binary files still serve it; decoding takes a few ms):

```
u32  magic "XREF"
u32  N  verse count (31102)
u32  E  edge count
u32[N+1] offsets       edges for verse i are offsets[i]..offsets[i+1]
u16[E]   target verse  (index into kjv.txt)
u8[E]    extra verses  (target range is target..target+extra)
u8[E]    votes         (clipped to 255; edges sorted by votes desc per source)
```

## Matthew Henry

Source: CCEL's ThML edition, six volumes, downloaded 2026-12-11 and committed
unchanged in `sources/ccel/` (≈58 MB). Rebuild the runtime files with:

```bash
python3 -I scripts/build_henry.py sources/ccel public/data
```

The importer walks each book's `<div1>` (CCEL book IDs from
`scripts/ccel_henry_index.json`; volume is part of the key because CCEL uses
`Ez` for both Ezra and Ezekiel), then each `Chapter N` `<div2>`:

- `<p class="intro">` before the first section → the chapter overview
- each `<div class="Commentary">` → one section. Its verse range comes from the
  `<scripCom type="Commentary">` just before it (volume 4's div ids aren't
  references), its heading from the `<h4>`. The KJV passage Henry prints at the
  top (`<p class="passage">`) is dropped, since the map already has the text.
- `<scripRef osisRef="…">` inside the prose → reference segments, validated
  against KJV verse counts. Apocrypha references (Wisdom, Sirach, Maccabees…)
  stay as plain text: 266 of 69,737 targets.
- Book-level `Introduction` divs → the book introduction.

Result: 4,263 sections covering 31,101 of 31,102 verses, 27.5k paragraphs,
65k references, 34.5M characters.

CCEL fixes applied in the importer (it logs each one):

- 2 Chronicles 28–29: section refs name the previous chapter (`2Chr.27.1-5` for
  28:1-5). Luke 16:19-31 is tagged `Luke.17.19-31`. Where a section's ref names a
  different chapter from the div it sits in, the importer uses the div's chapter
  and the verse numbers printed in the section's passage.

### `henry/index.json` (loaded at boot, ~200 KB)

```jsonc
{ "source": "…", "books": { "JHN": [[1, 1, 1, 5, "The Divinity of Christ."], …] } }
// [startChapter, startVerse, endChapter, endVerse, heading] per section, in order
```

The map draws one amber gutter bracket per section from this, with headings in
the column gap at chapter zoom.

### `henry/<CODE>/<c>.json` and `henry/<CODE>/intro.json`

One file per chapter, fetched when a verse in that chapter is opened or hovered up
close, plus each book's introduction in its own file (fetched with chapter 1).

```jsonc
// henry/JHN/1.json
{ "c": 1, "intro": [para, …],              // chapter overview
  "sections": [
    { "s": [1, 1], "e": [1, 5], "h": "The Divinity of Christ.", "p": [para, …] }
  ] }

// henry/JHN/intro.json
{ "book": "JHN", "intro": [para, …] }
```

Every section starts in the chapter whose file holds it, so section k (from the
index) lives in `henry/<its book>/<its start chapter>.json`, at the position given
by how many of the book's earlier sections start in that same chapter.

A `para` is a list of segments: `"plain text"`, `["i", text]`, `["b", text]`
(Henry's transliterated Greek and Hebrew), or `["r", label, [target, …]]` where a
target is `"JHN.1.1"` or `"JHN.1.1-1.5"`. The client builds DOM from these with
`textContent`, never `innerHTML`. Chapter files run about 30 KB on average and
220 KB at most (Psalm 119); 1,189 chapters and 66 introductions in all. Until Dec 13
each book was one file, up to 3.3 MB for the Psalms.

The **Treasury of Scripture Knowledge** (public domain) is a good second
cross-reference set to layer under OpenBible's, also available as a SWORD module.
