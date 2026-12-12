"""The text check, a second implementation.

Reads the editor's output with the standard library's expat parser and checks a
certificate against it, under the rules `src/core/check.ts` states:

  0. every text node holds only characters XML 1.0 allows;
  1. the XML has exactly as many text nodes as the certificate has entries;
  2. each text node equals the input over its ranges, concatenated, code unit
     for code unit;
  3. all the ranges, taken in order, are non-empty, increasing and do not overlap;
  4. the ranges and the token ranges together cover the input exactly once.

Offsets are UTF-16 code units, as in the editor. The module shares no code with
the editor and imports nothing outside the standard library.

    python3 checker/certcheck.py CERTS.jsonl …
"""

from __future__ import annotations

import json
import re
import sys
from xml.parsers import expat
from dataclasses import dataclass

FORBIDDEN = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f￾￿\ud800-\udfff]")


@dataclass
class Result:
    ok: bool
    reason: str = ""
    text_nodes: int = 0


def units(s: str) -> bytes:
    """The string as UTF-16LE: code unit i is bytes [2i, 2i + 2)."""
    return s.encode("utf-16-le", "surrogatepass")


def text_nodes(doc: str) -> list[str]:
    """Text nodes inside the top-level elements, in document order.

    Character data between two pieces of markup is one text node, and a CDATA
    section is one of its own. Between top-level elements, only text that is not
    all whitespace counts.
    """
    nodes: list[str] = []
    buf: list[str] = []
    depth = 0

    def flush() -> None:
        if buf:
            text = "".join(buf)
            buf.clear()
            if depth > 1 or text.strip():
                nodes.append(text)

    def start(_name: str, _attrs: dict) -> None:
        nonlocal depth
        flush()
        depth += 1

    def end(_name: str) -> None:
        nonlocal depth
        flush()
        depth -= 1

    p = expat.ParserCreate()
    p.buffer_text = True
    p.StartElementHandler = start
    p.EndElementHandler = end
    p.CharacterDataHandler = buf.append
    p.StartCdataSectionHandler = flush
    p.EndCdataSectionHandler = flush
    p.CommentHandler = lambda _data: flush()
    p.ProcessingInstructionHandler = lambda _t, _d: flush()
    p.Parse(f"<check-root>{doc}</check-root>", True)
    return nodes


def check(input_: str, doc: str, spans: list[list[list[int]]], tokens: list[list[int]]) -> Result:
    try:
        nodes = text_nodes(doc)
    except expat.ExpatError as e:
        return Result(False, f"XML not well formed: {e}")
    src = units(input_)
    n = len(src) // 2

    def fail(reason: str) -> Result:
        return Result(False, reason, len(nodes))

    for i, t in enumerate(nodes):
        if FORBIDDEN.search(t):
            return fail(f"text node {i}: contains a character XML 1.0 does not allow")
    if len(nodes) != len(spans):
        return fail(f"XML has {len(nodes)} text nodes; the certificate lists {len(spans)}")
    previous_end = 0
    for i, (node, pieces) in enumerate(zip(nodes, spans)):
        if not isinstance(pieces, list) or not pieces:
            return fail(f"text node {i}: no ranges")
        got = bytearray()
        for piece in pieces:
            s, e = piece
            if not (type(s) is int and type(e) is int and 0 <= s < e <= n):
                return fail(f"text node {i}: range [{s}, {e}) is empty or outside the input")
            if s < previous_end:
                return fail(f"text node {i}: range starts before the previous one ends")
            got += src[2 * s : 2 * e]
            previous_end = e
        if units(node) != bytes(got):
            return fail(f"text node {i}: text differs from the input over [{pieces[0][0]}, {pieces[-1][1]})")

    ranges = sorted([tuple(r) for p in spans for r in p] + [tuple(t) for t in tokens])
    at = 0
    for s, e in ranges:
        if s != at:
            return fail(f"input [{at}, {s}) is in no text node or token" if s > at else f"input at {s} is covered twice")
        if e <= s:
            return fail(f"empty range at {s}")
        at = e
    if at != n:
        return fail(f"input [{at}, {n}) is in no text node or token")
    return Result(True, "", len(nodes))


def main(argv: list[str]) -> int:
    """Checks JSON lines from files, or from standard input for `-`; --out writes a summary."""
    out = None
    if "--out" in argv:
        i = argv.index("--out")
        out = argv[i + 1]
        argv = argv[:i] + argv[i + 2 :]
    files: dict[str, dict] = {}
    for path in argv:
        f = sys.stdin if path == "-" else open(path, encoding="utf-8")
        with f:
            for line in f:
                if not line.strip():
                    continue
                c = json.loads(line)
                name = c.get("file") or path.rsplit("/", 1)[-1].removesuffix(".jsonl")
                row = files.setdefault(name, {"file": name, "certificates": 0, "pass": 0, "textNodes": 0, "failures": []})
                r = check(c["input"], c["xml"], c["spans"], c["tokens"])
                row["certificates"] += 1
                row["textNodes"] += r.text_nodes
                if r.ok:
                    row["pass"] += 1
                else:
                    row["failures"].append({"id": c["id"], "reason": r.reason})
                    print(f"{c['id']}: {r.reason}")
    rows = sorted(files.values(), key=lambda r: r["file"])
    total = sum(r["certificates"] for r in rows)
    passed = sum(r["pass"] for r in rows)
    for r in rows:
        print(f"{r['file']}: {r['pass']} of {r['certificates']} certificates pass ({r['textNodes']} text nodes)")
    print(f"{passed} of {total} certificates pass")
    if out:
        with open(out, "w", encoding="utf-8") as f:
            json.dump({"certificates": total, "pass": passed, "files": rows}, f, indent=2)
            f.write("\n")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
