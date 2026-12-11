#!/usr/bin/env python3
"""Build the compact runtime data files from scrollmapper/bible_databases.

Usage:
  python3 -I scripts/build_data.py /path/to/bible_databases/formats public/data [min_votes]

Reads:
  json/KJV.json                         KJV 1769 text (public domain)
  sqlite/extras/cross_references_*.db   OpenBible.info cross references (CC BY)
Writes:
  books.json   [{name, code, chapters: [verseCount, ...]}]
  kjv.txt      one verse per line, canonical order (31,102 lines)
  xref.b64.txt CSR graph, little-endian, base64-encoded (static hosts that
               refuse binary files still serve .txt):
                 u32 magic 'XREF', u32 verseCount N, u32 edgeCount E,
                 u32[N+1] offsets, u16[E] target, u8[E] extraVerses, u8[E] votes
"""
import base64, io, json, sqlite3, struct, sys, os, glob

CODES = ["GEN","EXO","LEV","NUM","DEU","JOS","JDG","RUT","1SA","2SA","1KI","2KI","1CH","2CH",
 "EZR","NEH","EST","JOB","PSA","PRO","ECC","SNG","ISA","JER","LAM","EZK","DAN","HOS","JOL",
 "AMO","OBA","JON","MIC","NAM","HAB","ZEP","HAG","ZEC","MAL","MAT","MRK","LUK","JHN","ACT",
 "ROM","1CO","2CO","GAL","EPH","PHP","COL","1TH","2TH","1TI","2TI","TIT","PHM","HEB","JAS",
 "1PE","2PE","1JN","2JN","3JN","JUD","REV"]

def norm(name: str) -> str:
    n = name.strip()
    for roman, digit in (("III ", "3 "), ("II ", "2 "), ("I ", "1 ")):
        if n.startswith(roman):
            n = digit + n[len(roman):]
            break
    if n == "Revelation of John":
        n = "Revelation"
    return n

def main():
    src, out = sys.argv[1], sys.argv[2]
    min_votes = int(sys.argv[3]) if len(sys.argv) > 3 else 3
    os.makedirs(out, exist_ok=True)
    kjv = json.load(open(os.path.join(src, "json", "KJV.json"), encoding="utf-8"))
    assert len(kjv["books"]) == 66
    books, lines, index = [], [], {}
    for bi, b in enumerate(kjv["books"]):
        name = norm(b["name"])
        counts = []
        for c in b["chapters"]:
            counts.append(len(c["verses"]))
            for v in c["verses"]:
                index[(name, c["chapter"], v["verse"])] = len(lines)
                lines.append(" ".join(v["text"].split()))
        books.append({"name": name, "code": CODES[bi], "chapters": counts})
    n = len(lines)
    assert n < 65536

    edges = {}
    skipped = 0
    for db in sorted(glob.glob(os.path.join(src, "sqlite", "extras", "cross_references_*.db"))):
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        for fb, fc, fv, tb, tc, ts, te, votes in con.execute(
                "select from_book,from_chapter,from_verse,to_book,to_chapter,"
                "to_verse_start,to_verse_end,votes from cross_references"):
            if votes is None or votes < min_votes:
                continue
            a = index.get((norm(fb), fc, fv)); t = index.get((norm(tb), tc, ts))
            if a is None or t is None or a == t:
                skipped += 1; continue
            extra = max(0, min(255, (te or ts) - ts))
            key = (a, t)
            if key not in edges or edges[key][1] < votes:
                edges[key] = (extra, votes)
    by_src = [[] for _ in range(n)]
    for (a, t), (extra, votes) in edges.items():
        by_src[a].append((votes, t, extra))
    offsets, tgt, ext, vts = [0], [], [], []
    for lst in by_src:
        lst.sort(key=lambda r: (-r[0], r[1]))
        for votes, t, extra in lst:
            tgt.append(t); ext.append(extra); vts.append(min(255, votes))
        offsets.append(len(tgt))
    e = len(tgt)
    f = io.BytesIO()
    if True:
        f.write(b"XREF"); f.write(struct.pack("<II", n, e))
        f.write(struct.pack(f"<{n+1}I", *offsets))
        f.write(struct.pack(f"<{e}H", *tgt))
        f.write(bytes(ext)); f.write(bytes(vts))
    with open(os.path.join(out, "xref.b64.txt"), "w", encoding="ascii") as fo:
        fo.write(base64.b64encode(f.getvalue()).decode("ascii"))
    with open(os.path.join(out, "kjv.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    with open(os.path.join(out, "books.json"), "w", encoding="utf-8") as f:
        json.dump(books, f, separators=(",", ":"))
    print(f"verses={n} edges={e} skipped={skipped} min_votes={min_votes}")

if __name__ == "__main__":
    main()
