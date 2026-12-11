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
  <out>/henry/<CODE>.json  full text for one book, loaded when a verse in it is opened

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
                h4 = el.find("h4")
                heading = ws("".join(h4.itertext())).strip() if h4 is not None else ""
                sec = {"s": [rr[1], rr[2]], "e": [rr[3], rr[4]], "h": heading, "p": paras_in(el)}
                chap["sections"].append(sec)
                STATS["sections"] += 1
                last_ref = None
            elif el.tag == "div":
                target = chap["sections"][-1]["p"] if chap["sections"] else chap["intro"]
                target.extend(paras_in(el))
        book["chapters"].append(chap)
    return book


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
            with open(os.path.join(out, "henry", f"{code}.json"), "w", encoding="utf-8") as f:
                json.dump(book, f, ensure_ascii=False, separators=(",", ":"))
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
