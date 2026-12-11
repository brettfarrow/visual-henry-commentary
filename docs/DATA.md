# Data sources

| Layer | Source | License | Format in this repo |
|---|---|---|---|
| KJV text | [scrollmapper/bible_databases](https://github.com/scrollmapper/bible_databases) `formats/json/KJV.json` (KJV 1769, from CrossWire SWORD) | KJV text is public domain in the US (Crown rights apply in the UK). Repo is MIT. | `public/data/kjv.txt`, one verse per line, 31,102 lines |
| Cross references | [OpenBible.info cross references](https://www.openbible.info/labs/cross-references/), as redistributed in scrollmapper `formats/sqlite/extras/cross_references_*.db` | **CC BY**: attribution required (credited in the dossier and README) | `public/data/xref.b64.txt`, CSR graph (base64) |
| Matthew Henry | **Not imported yet.** See below. | Commentary text (1708–1714) is public domain | planned: `public/data/henry/<CODE>.json` |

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

## Matthew Henry: status and candidate sources

The build environment for this prototype couldn't reach the usual commentary
hosts (ccel.org and bible.helloao.org were blocked by its network policy), so
no Henry text is in this PR. The map already reserves the commentary layer
(amber gutter brackets per chapter, the dossier section). Candidate sources,
not yet verified from here:

- **CCEL**, *Matthew Henry's Commentary on the Whole Bible (Complete)*, six
  volumes as ThML/XML (`mhc1`…`mhc6`). Well structured: chapter intros, outline,
  and expositions keyed to verse ranges, with `<scripRef>` tags for references
  inside the prose (which would become links in the map). Check CCEL's terms for
  reuse of their digitized files.
- **HelloAO Free Use Bible API** (`bible.helloao.org`), which publishes several
  public-domain commentaries as per-chapter JSON.
- **CrossWire SWORD** module `MHC` (complete) / `MHCC` (concise).

### CCEL book IDs (from the volume index)

`scripts/ccel_henry_index.json` maps each of our book codes to CCEL's volume and
book ID (`JHN` → volume 5, `John`, page `mhc5.John.i.html`), taken from CCEL's
volume index, which marks the work Public Domain. Note CCEL reuses `Ez` for
both Ezra (volume 2) and Ezekiel (volume 4), so the volume is part of the key.

The index holds no commentary text. Any one of these, per volume, would let the
importer run offline:

1. **ThML/XML** (`mhc1.xml` … `mhc6.xml`). Preferred: it keeps chapter and
   section `<div>`s and `<scripRef passage="…">` tags, so verse ranges and the
   references inside Henry's prose come through as data.
2. **Plain text** (`mhc1.txt` …). Workable: chapter and section headings parse
   by pattern, but references in the prose must be re-detected with a regex.
3. Saved HTML pages for a book (`mhc5.John.i.html`, `mhc5.John.ii.html`, …).

Volume 5 (Matthew to John) is the natural first one, since the sample chips
open in John.

Target shape, per book:

```jsonc
// public/data/henry/JHN.json
{
  "book": "JHN",
  "chapters": {
    "1": {
      "intro": "…",
      "sections": [
        { "from": 1, "to": 5, "heading": "…", "text": "…", "refs": ["GEN.1.1", "…"] }
      ]
    }
  }
}
```

Per-book files keep the first load small; the map fetches a book's commentary
when you zoom into it.

The **Treasury of Scripture Knowledge** (public domain) is a good second
cross-reference set to layer under OpenBible's, also available as a SWORD module.
