#!/usr/bin/env python3
"""Build Matthew Henry's commentary layer from CCEL's ThML volumes.

Usage:
  python3 -I scripts/build_henry.py sources/ccel public/data

Reads:
  <src>/mhc1.xml ... mhc6.xml   CCEL ThML, Commentary on the Whole Bible (Complete)
  public/data/books.json         book codes and verse counts (to validate references)
  scripts/ccel_henry_index.json  our book code -> CCEL volume + book id
Writes:
  <out>/henry/index.json   section ranges + headings for every book (drawn in the map gutter)
  <out>/henry/<CODE>/<c>.json   full text for one chapter, loaded when a verse in it is opened
  <out>/henry/<CODE>/intro.json  the book's introduction

Book file shape (see docs/DATA.md):
  { "book": "JHN", "intro": [para, ...],
    "chapters": [ { "c": 1, "intro": [para, ...],
                    "sections": [ { "s": [1, 1], "e": [1, 5], "h": "The Divinity of Christ.",
                                    "p": [para, ...] } ] } ] }
A para is a list of segments: "plain text" | ["i", text] | ["b", text]
  | ["r", label, [target, ...]] where target is "JHN.1.1" or "JHN.1.1-1.5" (book.c.v[-c.v]).
Commentary paragraphs only: the KJV passage Henry prints at the head of each section
(<p class="passage">) is dropped, since the map already has the text.
"""
import json, os, re, sys
import xml.etree.ElementTree as ET

OSIS = {
    "Gen": "GEN", "Exod": "EXO", "Lev": "LEV", "Num": "NUM", "Deut": "DEU", "Josh": "JOS", "Judg": "JDG",
    "Ruth": "RUT", "1Sam": "1SA", "2Sam": "2SA", "1Kgs": "1KI", "2Kgs": "2KI", "1Chr": "1CH", "2Chr": "2CH",
    "Ezra": "EZR", "Neh": "NEH", "Esth": "EST", "Job": "JOB", "Ps": "PSA", "Prov": "PRO", "Eccl": "ECC",
    "Song": "SNG", "Isa": "ISA", "Jer": "JER", "Lam": "LAM", "Ezek": "EZK", "Dan": "DAN", "Hos": "HOS",
    "Joel": "JOL", "Amos": "AMO", "Obad": "OBA", "Jonah": "JON", "Mic": "MIC", "Nah": "NAM", "Hab": "HAB",
    "Zeph": "ZEP", "Hag": "HAG", "Zech": "ZEC", "Mal": "MAL", "Matt": "MAT", "Mark": "MRK", "Luke": "LUK",
    "John": "JHN", "Acts": "ACT", "Rom": "ROM", "1Cor": "1CO", "2Cor": "2CO", "Gal": "GAL", "Eph": "EPH",
    "Phil": "PHP", "Col": "COL", "1Thess": "1TH", "2Thess": "2TH", "1Tim": "1TI", "2Tim": "2TI",
    "Titus": "TIT", "Phlm": "PHM", "Heb": "HEB", "Jas": "JAS", "1Pet": "1PE", "2Pet": "2PE", "1John": "1JN",
    "2John": "2JN", "3John": "3JN", "Jude": "JUD", "Rev": "REV",
}

STATS = {"refs": 0, "targets": 0, "dropped_targets": 0, "sections": 0, "paras": 0, "chars": 0}
VCOUNT = {}  # code -> [verse counts]


def osis_point(s):
    """'John.1.5' -> (code, c, v|None); None if not a canonical book."""
    m = re.match(r"^([1-3]?[A-Za-z]+)\.(\d+)(?:\.(\d+))?$", s)
    if not m or m.group(1) not in OSIS:
        return None
    return OSIS[m.group(1)], int(m.group(2)), int(m.group(3)) if m.group(3) else None


def osis_range(ref):
    """'Bible:John.1.1-John.1.5' -> (code, c1, v1, c2, v2) clamped to KJV, or None."""
    ref = ref.removeprefix("Bible:")
    a, _, b = ref.partition("-")
    pa = osis_point(a)
    if not pa:
        return None
    code, c1, v1 = pa
    counts = VCOUNT[code]
    if not 1 <= c1 <= len(counts):
        return None
    if b:
        pb = osis_point(b.removeprefix("Bible:"))
        if not pb or pb[0] != code:
            return None
        _, c2, v2 = pb
    else:
        c2, v2 = c1, v1
    whole = v1 is None
    v1 = v1 or 1
    c2 = max(c1, min(c2, len(counts)))
    v2 = counts[c2 - 1] if (v2 is None or whole and not b) else v2
    if v1 > counts[c1 - 1]:
        return None
    v2 = min(v2, counts[c2 - 1])
    if (c2, v2) < (c1, v1):
        c2, v2 = c1, v1
    return code, c1, v1, c2, v2


def target_str(r):
    code, c1, v1, c2, v2 = r
    if (c1, v1) == (c2, v2):
        return f"{code}.{c1}.{v1}"
    return f"{code}.{c1}.{v1}-{c2}.{v2}"


def ws(s):
    return re.sub(r"\s+", " ", s or "")


class Para:
    def __init__(self):
        self.segs = []

    def add(self, kind, text, extra=None):
        if not text:
            return
        if kind == "t":
            if self.segs and isinstance(self.segs[-1], str):
                self.segs[-1] += text
            else:
                self.segs.append(text)
        elif kind == "r":
            self.segs.append(["r", text, extra])
        else:
            if self.segs and isinstance(self.segs[-1], list) and self.segs[-1][0] == kind:
                self.segs[-1][1] += text
            else:
                self.segs.append([kind, text])

    def walk(self, el, style="t"):
        tag = el.tag
        if tag in ("pb", "scripCom", "insertIndex"):
            pass
        elif tag == "scripRef":
            label = ws("".join(el.itertext()))
            targets, dropped = [], 0
            for r in (el.get("osisRef") or "").split():
                rr = osis_range(r)
                if rr:
                    targets.append(target_str(rr))
                else:
                    dropped += 1
            STATS["refs"] += 1
            STATS["targets"] += len(targets)
            STATS["dropped_targets"] += dropped
            if targets:
                self.add("r", label, targets)
            else:
                self.add(style, label)
        else:
            st = style
            if tag in ("i", "em"):
                st = "b" if style == "b" else "i"
            elif tag in ("b", "strong"):
                st = "b"
            elif tag == "span" and el.get("class") == "smallcaps":
                st = style
            if tag == "br" or tag == "l":
                self.add("t", "\n") if style == "t" else self.add(style, "\n")
            self.add(st if st != "t" else "t", ws(el.text))
            for ch in el:
                self.walk(ch, st)
        self.add(style, ws(el.tail))

    def done(self):
        segs = []
        for s in self.segs:
            if isinstance(s, str):
                if s.strip("\n ") == "" and not segs:
                    continue
                segs.append(s)
            else:
                segs.append(s)
        if segs and isinstance(segs[0], str):
            segs[0] = segs[0].lstrip()
        if segs and isinstance(segs[-1], str):
            segs[-1] = segs[-1].rstrip()
        segs = [s for s in segs if s != ""]
        if segs:
            STATS["paras"] += 1
            STATS["chars"] += sum(len(s) if isinstance(s, str) else len(s[1]) for s in segs)
        return segs


def para_of(el):
    p = Para()
    p.add("t", ws(el.text))
    for ch in el:
        p.walk(ch)
    return p.done()


def paras_in(container, skip_passage=True):
    """Paragraph-like children of a container, in order (recursing into Center/ol divs)."""
    out = []
    for el in container:
        if el.tag in ("p", "verse", "li", "h5"):
            if skip_passage and el.get("class") == "passage":
                continue
            if el.tag == "verse":
                lines = []
                for ln in el.iter("l"):
                    lines.append(ws("".join(ln.itertext())).strip())
                if lines:
                    out.append(["\n".join(l for l in lines if l)])
                    STATS["paras"] += 1
                continue
            segs = para_of(el)
            if segs:
                out.append(segs)
        elif el.tag in ("div", "ol", "ul", "blockquote"):
            out.extend(paras_in(el, skip_passage))
    return out


def passage_span(div):
    """First and last verse numbers printed in a section's KJV passage."""
    p = next((x for x in div.iter("p") if x.get("class") == "passage"), None)
    if p is None:
        return None
    return passage_numbers(p)


def passage_numbers(p):
    """First and last verse numbers printed in one KJV passage paragraph."""
    text = ws("".join(p.itertext())).strip()
    m = re.match(r"^(\d{1,3}) ", text)
    if not m:
        return None
    first = last = int(m.group(1))
    for n in re.findall(r"(?<![\w,:;.])(\d{1,3})(?= [A-Z(])", text[m.end():]):
        if int(n) == last + 1:
            last += 1
    return first, last


def roman(s):
    vals = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100}
    tot = 0
    for i, ch in enumerate(s):
        v = vals[ch]
        tot += -v if i + 1 < len(s) and vals[s[i + 1]] > v else v
    return tot


def build_book(code, div1):
    book = {"book": code, "intro": [], "chapters": []}
    for d2 in div1.findall("div2"):
        title = d2.get("title") or ""
        m = re.match(r"^Chapter ([IVXLC]+)$", title)
        if not m:
            book["intro"].extend(paras_in(d2))
            continue
        chap = {"c": roman(m.group(1)), "intro": [], "sections": []}
        last_ref = None
        for el in d2:
            if el.tag == "scripCom":
                last_ref = el.get("osisRef")
            elif el.tag == "p":
                if chap["sections"]:
                    chap["sections"][-1]["p"].extend(paras_in([el]))
                else:
                    chap["intro"].extend(paras_in([el]))
            elif el.tag == "div" and el.get("class") == "Commentary":
                ref = last_ref
                if el.get("id", "").startswith("Bible:"):
                    ref = el.get("id")
                rr = osis_range(ref) if ref else None
                if not rr and ref:
                    # CCEL occasionally has the wrong chapter in a section ref (2 Chr 28 is
                    # tagged 27.16-27); retry with the chapter this section sits in
                    fixed = re.sub(r"\.\d+\.(\d+)", lambda m: f".{chap['c']}.{m.group(1)}", ref)
                    rr = osis_range(fixed)
                    if rr:
                        print(f"  ~ {code} {title}: section ref {ref!r} read as {target_str(rr)}", file=sys.stderr)
                if not rr or rr[0] != code:
                    print(f"  ! {code} {title}: section with unusable ref {ref!r}", file=sys.stderr)
                    rr = (code, chap["c"], 1, chap["c"], VCOUNT[code][chap["c"] - 1])
                if rr[1] != chap["c"]:
                    # A few CCEL section refs name the wrong chapter (2 Chr 28-29, Luke 16:19-31).
                    # Trust the chapter div and the verse numbers in the printed passage instead.
                    span = passage_span(el)
                    n = VCOUNT[code][chap["c"] - 1]
                    if span and span[1] <= n:
                        print(f"  ~ {code} {title}: section ref {ref!r} read as {chap['c']}:{span[0]}-{span[1]}", file=sys.stderr)
                        rr = (code, chap["c"], span[0], chap["c"], span[1])
                for sec in split_section(el, rr):
                    chap["sections"].append(sec)
                    STATS["sections"] += 1
                last_ref = None
            elif el.tag == "div":
                target = chap["sections"][-1]["p"] if chap["sections"] else chap["intro"]
                target.extend(paras_in(el))
        chap["sections"] = fold_empty_sections(code, chap["c"], chap["sections"])
        book["chapters"].append(chap)
    return book


def split_section(el, rr):
    """One CCEL Commentary div as one or more sections.

    CCEL now and then prints a later verse inside an earlier verse's div with no tag of
    its own (Prov 11:20 sits in the 11:19 div, under its own heading). A passage
    paragraph that starts after the div's last verse opens a new section there, and the
    heading just before it moves with it.
    """
    kids = list(el)
    cuts = []
    for i, k in enumerate(kids):
        if k.tag == "p" and k.get("class") == "passage":
            span = passage_numbers(k)
            if span and span[0] > rr[4] and span[1] <= VCOUNT[rr[0]][rr[3] - 1]:
                start = i
                while start > 0 and kids[start - 1].tag == "h4":
                    start -= 1
                cuts.append((start, span))
    parts = []
    bounds = [0] + [c[0] for c in cuts] + [len(kids)]
    spans = [(rr[2], rr[4])] + [c[1] for c in cuts]
    for j, (a, b) in enumerate(zip(bounds, bounds[1:])):
        seg = kids[a:b]
        h4 = next((k for k in seg if k.tag == "h4"), None)
        heading = ws("".join(h4.itertext())).strip() if h4 is not None else ""
        lo, hi = spans[j]
        start = [rr[1], lo] if j else [rr[1], rr[2]]
        end = [rr[3], hi] if j else [rr[3], rr[4]]
        parts.append({"s": start, "e": end, "h": heading, "p": paras_in(seg)})
        if j:
            print(f"  ~ {rr[0]} {rr[1]}:{lo}-{hi}: split out of the {rr[1]}:{rr[2]} section", file=sys.stderr)
    return parts


def fold_empty_sections(code, c, sections):
    """Drop CCEL's empty sections (no heading, no text).

    An empty one at the start of a book (Jude, Obadiah, Philemon, 2 and 3 John) sits on
    verse 1 ahead of the real comment. An empty one that runs up to the next section
    (Gen 19:15-23 before 19:24-25) means Henry comments on those verses in that next
    section, so the next section starts earlier instead.
    """
    out = []
    for i, sec in enumerate(sections):
        if sec["p"] or sec["h"]:
            out.append(sec)
            continue
        nxt = sections[i + 1] if i + 1 < len(sections) else None
        if nxt and nxt["s"][0] == sec["e"][0] and nxt["s"][1] <= sec["e"][1] + 1:
            if sec["s"] < nxt["s"]:
                nxt["s"] = list(sec["s"])
            print(f"  ~ {code} {c}: empty section {sec['s']}-{sec['e']} folded into the next", file=sys.stderr)
            continue
        out.append(sec)
    return out


def write_json(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def write_book(henry_dir, code, book):
    """One small file per chapter (henry/PSA/23.json) plus the book's introduction
    (henry/PSA/intro.json), so the site fetches only the chapter it shows. A whole
    book in one file ran to 3.3 MB for the Psalms."""
    d = os.path.join(henry_dir, code)
    if os.path.isdir(d):
        for name in os.listdir(d):
            if name.endswith(".json"):
                os.remove(os.path.join(d, name))
    os.makedirs(d, exist_ok=True)
    write_json(os.path.join(d, "intro.json"), {"book": code, "intro": book["intro"]})
    for ch in book["chapters"]:
        write_json(os.path.join(d, f'{ch["c"]}.json'), ch)
    old = os.path.join(henry_dir, f"{code}.json")  # the old one-file-per-book layout
    if os.path.exists(old):
        os.remove(old)


def main():
    src, out = sys.argv[1], sys.argv[2]
    here = os.path.dirname(os.path.abspath(__file__))
    books = json.load(open(os.path.join(out, "books.json"), encoding="utf-8"))
    for b in books:
        VCOUNT[b["code"]] = b["chapters"]
    index = json.load(open(os.path.join(here, "ccel_henry_index.json"), encoding="utf-8"))["books"]
    os.makedirs(os.path.join(out, "henry"), exist_ok=True)
    gutter = {}
    for vol in range(1, 7):
        path = os.path.join(src, f"mhc{vol}.xml")
        root = ET.parse(path).getroot()
        wanted = {v["ccelId"]: code for code, v in index.items() if v["volume"] == vol}
        for div1 in root.iter("div1"):
            code = wanted.get(div1.get("id"))
            if not code:
                continue
            book = build_book(code, div1)
            got = {c["c"] for c in book["chapters"]}
            missing = [c for c in range(1, len(VCOUNT[code]) + 1) if c not in got]
            if missing:
                print(f"  ! {code}: no commentary for chapters {missing}", file=sys.stderr)
            write_book(os.path.join(out, "henry"), code, book)
            gutter[code] = [[s["s"][0], s["s"][1], s["e"][0], s["e"][1], s["h"]]
                            for c in book["chapters"] for s in c["sections"]]
    order = [b["code"] for b in books]
    lost = [c for c in order if c not in gutter]
    if lost:
        print(f"  ! books not found: {lost}", file=sys.stderr)
    with open(os.path.join(out, "henry", "index.json"), "w", encoding="utf-8") as f:
        json.dump({"source": "Matthew Henry, Commentary on the Whole Bible (1708-1714), CCEL ThML edition",
                   "books": {c: gutter[c] for c in order if c in gutter}}, f, ensure_ascii=False, separators=(",", ":"))
    print(json.dumps(STATS))


if __name__ == "__main__":
    main()
