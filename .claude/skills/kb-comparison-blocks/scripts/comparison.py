#!/usr/bin/env python3
"""Three helpers for fixing a comparison page. Read-only: no command writes a file.

  comparison.py facts <id>            every claim that can be out of date or false, with its line
  comparison.py places <id> <term>... every place on the page, in its relation notes and on other
                                      pages that holds one of the terms; --page leaves out the others
  comparison.py check <id>            kb.mjs validate, the English checker, word budgets, matrix
                                      shape; exit 1 when one fails; prints the growth

Run it from the root of the repository.
"""
import glob, json, os, re, subprocess, sys

BLOCK = re.compile(r"<!--meta (?:block|polarity)=([a-z]+)-->")
UNIVERSAL = re.compile(r"\b(every|all|any|each|only|none|never|always|nearly|no|nothing|same|cannot|both)\b", re.I)
DATED = re.compile(r"\b(19|20)\d\d\b|\bv?\d+\.\d+|\d")
LICENSE = re.compile(r"\b(Apache|MIT|BSD|MPL|LGPL|AGPL|GPL|BSL|SSPL|ELv2|Elastic License|Business Source|proprietary|open.source|licen[cs]e)", re.I)
# The word limits of KB-014, KB-015, KB-017 and KB-018.
LIMIT = {"description": 80, "good": 80, "bad": 80, "usecases": 60}


def page(pid):
    path = f"docs/comparisons/{pid}.md"
    if not os.path.exists(path):
        sys.exit(f"no comparison page {pid} at {path}")
    return path, open(path, encoding="utf-8").read().split("\n")


def units(lines):
    """Yield (line, block, text) for each paragraph, list item and matrix cell of the written blocks.
    The lines of a code fence are left out."""
    block, names, generated, row, fence = "intro", [], False, 0, False
    fm = lines[1:].index("---") + 1 if lines[0] == "---" else -1
    for n, l in enumerate(lines):
        if n <= fm:
            continue
        if l.lstrip().startswith("```"):
            fence = not fence
            continue
        if fence:
            continue
        m = BLOCK.search(l)
        if m:
            block, names, row = m.group(1), [], 0
            continue
        if ":start -->" in l:
            generated = True
        if ":end -->" in l:
            generated = False
        if generated or not l.strip() or l.startswith(("#", "<!--")):
            continue
        if l.startswith("|"):
            cells = [c.strip() for c in l.strip().strip("|").split("|")]
            if not names:
                names = cells
            elif not set("".join(cells)) <= set("-: "):
                row += 1
                for name, c in zip(names[1:], cells[1:]):
                    yield n + 1, f"matrix-row-{row} [{cells[0]}] {name}", c
            continue
        yield n + 1, block, re.sub(r"^- ", "", l)


def relations(pid):
    for r in json.load(open("docs/data/relations.json", encoding="utf-8"))["relations"]:
        if pid in (r["a"], r["b"]):
            yield r


def sentences(text):
    return [s for s in re.split(r"(?<=[.!?])\s+(?=[A-Z*`\[])", text) if s.strip()]


def facts(pid):
    _, lines = page(pid)
    n = 0
    for line, block, text in units(lines):
        for s in ([text] if block.startswith("matrix-row") else sentences(text)):
            why = [w for w, hit in (("number", DATED.search(s)), ("licence", LICENSE.search(s)), ("universal", UNIVERSAL.search(s))) if hit]
            if why or block.startswith("matrix-row") or block == "contenders":
                n += 1
                print(f"F{n:03} :{line} {block} ({', '.join(why) or 'product'}) {s}")
    print("\nRelation notes this page shows (docs/data/relations.json):")
    for r in relations(pid):
        side = "a" if r["a"] == pid else "b"
        print(f"  {r['a']} {r['verb']} {r['b']}: {r['note_' + side]}")


def places(pid, terms):
    page_only = "--page" in terms
    terms = [t for t in terms if t != "--page"]
    path, lines = page(pid)
    want = re.compile("|".join(rf"(?<!\w){re.escape(t)}(?!\w)" for t in terms), re.I)
    print(f"On {path}:")
    for line, block, text in units(lines):
        if want.search(text):
            print(f"  :{line} {block}: {text[:400]}")
    head = "\n".join(lines[:12])
    for l in head.split("\n"):
        if want.search(l) and l.startswith("description"):
            print(f"  front matter: {l[:300]}")
    print("In docs/data/relations.json (both sides of this page's edges):")
    for r in relations(pid):
        for side in "ab":
            if want.search(r[f"note_{side}"]):
                print(f"  {r['a']} {r['verb']} {r['b']} note_{side} (shown on {r[side]}): {r[f'note_{side}']}")
    if page_only:
        return
    print("In the prose of other pages (report these, do not change them):")
    for f in sorted(glob.glob("docs/*/**/*.md", recursive=True)):
        if f == path or re.search(r"/(reference|concepts|designs)/", f):
            continue
        for n, l in enumerate(open(f, encoding="utf-8").read().split("\n"), 1):
            if want.search(l):
                print(f"  {f}:{n}: {l.strip()[:160]}")


def check(pid):
    path, lines = page(pid)
    bad = 0
    for cmd in (["node", "scripts/kb.mjs", "validate", pid], ["node", ".claude/skills/kb-ste/ste.mjs", pid, "--profile", "kb"]):
        r = subprocess.run(cmd, capture_output=True, text=True)
        print(f"$ {' '.join(cmd)}: {'ok' if r.returncode == 0 else 'FAILS'}")
        if r.returncode:
            bad += 1
            print((r.stdout + r.stderr).strip())
    words = lambda t: len(re.sub(r"\]\([^)]*\)", "]", t).replace("—", " ").split())
    explain, cells = [], {}
    for line, block, text in units(lines):
        w = words(text)
        if block in ("good", "bad", "usecases") and "`" in text:
            bad += 1
            print(f"code span :{line} {block}: FAILS, the block writer drops it; write the name plain")
        if block == "explain":
            kind = "example" if text.startswith("**Example.**") else "cost" if text.startswith("**") else "text"
            cap = {"example": 120, "cost": 25, "text": 180}[kind]
            explain.append(f"{kind} {w}/{cap}")
        elif block in LIMIT and w > LIMIT[block] - 5:
            print(f"near the limit :{line} {block} {w}/{LIMIT[block]} words")
        elif block.startswith("matrix-row"):
            row = block.split(" ")[0]
            cells[row] = cells.get(row, 0) + 1
            if w > 30:
                print(f"long cell :{line} {block} {w} words")
            for s in sentences(text):
                if words(s) > 25:
                    print(f"long sentence in a cell :{line} {block}")
    print("explain words:", ", ".join(explain))
    old = subprocess.run(["git", "show", f"HEAD:{path}"], capture_output=True, text=True)
    if old.returncode == 0:
        was, now = len(old.stdout.split()), len(" ".join(lines).split())
        print(f"growth since the last commit: {was} to {now} words, {100 * (now - was) / was:+.1f}% (limit +10%, not a failure)")
    if len(set(cells.values())) > 1:
        bad += 1
        print("matrix rows differ in their number of cells:", cells)
    return 1 if bad else 0


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) == 2 and a[0] == "facts":
        facts(a[1])
    elif len(a) >= 3 and a[0] == "places":
        places(a[1], a[2:])
    elif len(a) == 2 and a[0] == "check":
        sys.exit(check(a[1]))
    else:
        sys.exit(__doc__)
