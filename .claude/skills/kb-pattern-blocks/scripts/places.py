#!/usr/bin/env python3
import json
import subprocess
import sys

USAGE = """List every place that states a fact, so that a fix changes all of them.

usage: places.py <page id> <term> [<term> ...]      (run from the repository root)

A place holds at least two of the terms, or the only term. A term is matched without case, as a
part of a word: "retr" finds retry and retries. It prints the line on the page, or the data record
that a generated block is built from: a relation note (docs/data/relations.json) or a tour line
(docs/data/learning-paths.json). Exit 0 with places, 1 with none, 2 on misuse.
"""


def page_path(page):
    files = subprocess.run(["git", "ls-files", "docs/patterns"], capture_output=True, text=True, check=True).stdout.split("\n")
    hits = [f for f in files if f.endswith(f"/{page}.md")]
    if not hits:
        sys.exit(f"places.py: no pattern page has the id {page}")
    return hits[0]


def main(argv):
    if len(argv) < 2:
        print(USAGE, file=sys.stderr)
        return 2
    page, terms = argv[0], [t.lower() for t in argv[1:]]
    need = min(2, len(terms))
    holds = lambda text: sum(t in text.lower() for t in terms) >= need
    path, found, generated = page_path(page), 0, None
    for n, line in enumerate(open(path, encoding="utf-8"), 1):
        if line.startswith("<!-- ") and ":start" in line:
            generated = line.split()[1].split(":")[0]
        if holds(line):
            found += 1
            where = f" [generated: {generated}, edit the data file]" if generated else ""
            print(f"{path}:{n}{where}: {line.strip()[:400]}")
        if line.startswith("<!-- ") and ":end" in line:
            generated = None
    rel = json.load(open("docs/data/relations.json", encoding="utf-8"))
    for e in rel if isinstance(rel, list) else rel.get("relations", rel.get("edges", [])):
        if page not in (e.get("a"), e.get("b")):
            continue
        for side in ("note_a", "note_b"):
            if holds(e.get(side) or ""):
                found += 1
                shown = e["a"] if side == "note_a" else e["b"]
                print(f'docs/data/relations.json {e["a"]} {e["verb"]} {e["b"]}, {side} (shown on {shown}): {e[side]}')

    def walk(node, trail):
        nonlocal found
        if isinstance(node, dict):
            for k, v in node.items():
                walk(v, trail + [k])
        elif isinstance(node, str) and any(f"/{page}.html" in t for t in trail) and holds(node):
            found += 1
            print(f"docs/data/learning-paths.json {' > '.join(trail)}: {node}")

    walk(json.load(open("docs/data/learning-paths.json", encoding="utf-8")), [])
    return 0 if found else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
