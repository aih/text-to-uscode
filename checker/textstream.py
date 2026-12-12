"""A section's text stream, and the comparison of a source section with the editor's output.

The text stream is the definition of `uscode-redesign` (ADR-0101): every text node
in document order outside `sourceCredit`, `notes`, `meta`, `toc`, `docNumber` and
`docPublicationName`, concatenated, nothing normalized. `whole_text` is every text
node. Elements are matched by local name. Standard library only.

    python3 checker/textstream.py CERTS.jsonl … [--out SUMMARY.json]
"""

from __future__ import annotations

import json
import re
import sys
import xml.etree.ElementTree as ET

STREAM_SKIP = frozenset({"sourceCredit", "notes", "meta", "toc", "docNumber", "docPublicationName"})
SPACE = re.compile(r"\s+")


def _local(tag: object) -> str | None:
    if not isinstance(tag, str):
        return None
    return tag.rsplit("}", 1)[-1]


def _walk(e: ET.Element, skip: frozenset[str], out: list[str]) -> None:
    if _local(e.tag) in skip:
        return
    if e.text:
        out.append(e.text)
    for c in e:
        _walk(c, skip, out)
        if c.tail:
            out.append(c.tail)


def text_stream(fragment: str) -> str:
    out: list[str] = []
    _walk(ET.fromstring(fragment), STREAM_SKIP, out)
    return "".join(out)


def whole_text(fragment: str) -> str:
    out: list[str] = []
    _walk(ET.fromstring(fragment), frozenset(), out)
    return "".join(out)


def words(s: str) -> str:
    """The text with each run of whitespace read as one space, and none at the ends."""
    return SPACE.sub(" ", s).strip()


def glyphs(s: str) -> str:
    """The text with all whitespace removed."""
    return SPACE.sub("", s)


def compare(source: str, output: str) -> dict[str, bool]:
    """Whether the editor's output keeps the source section's text."""
    a, b = text_stream(source), text_stream(output)
    wa, wb = whole_text(source), whole_text(output)
    return {
        "stream": a == b,
        "streamWords": words(a) == words(b),
        "wholeWords": words(wa) == words(wb),
        "wholeGlyphs": glyphs(wa) == glyphs(wb),
    }


def main(argv: list[str]) -> int:
    out = None
    if "--out" in argv:
        i = argv.index("--out")
        out = argv[i + 1]
        argv = argv[:i] + argv[i + 2 :]
    files = []
    for path in argv:
        counts = {"sections": 0, "printable": 0, "stream": 0, "streamWords": 0, "wholeWords": 0, "wholeGlyphs": 0, "inPartGlyphs": 0}
        differ: list[str] = []
        with open(path, encoding="utf-8") as f:
            for line in f:
                c = json.loads(line)
                counts["sections"] += 1
                if c["unsupported"]:
                    r = compare(c["source"], f"<x>{c['xml']}</x>")
                    counts["inPartGlyphs"] += r["wholeGlyphs"]
                    continue
                counts["printable"] += 1
                r = compare(c["source"], f"<x>{c['xml']}</x>")
                for k, v in r.items():
                    counts[k] += v
                if not r["wholeGlyphs"]:
                    differ.append(c["id"])
        files.append({"file": path.rsplit("/", 1)[-1], **counts, "wholeGlyphsDiffer": differ})
        print(json.dumps({k: v for k, v in files[-1].items() if k != "wholeGlyphsDiffer"}), len(differ), differ[:5])
    if out:
        with open(out, "w", encoding="utf-8") as f:
            json.dump(files, f, indent=2)
            f.write("\n")
    return 1 if any(f["wholeGlyphsDiffer"] for f in files) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
