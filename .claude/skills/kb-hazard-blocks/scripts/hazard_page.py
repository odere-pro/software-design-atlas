#!/usr/bin/env python3
"""Facts about one hazard page that a person must not count by eye.

  hazard_page.py check <id>            size limits, long sentences, figure, wild items, patterns with no edge
  hazard_page.py claims <id>           sentences with an absolute or a test in them, by element id
  hazard_page.py find <id> <word> ...  each element of the page, and each relation note, that holds a word
  hazard_page.py changed <id> [rev]    each element changed since rev (HEAD), whole, with its neighbours

Run it from the repo root. `check` exits 1 when it has a finding. No command changes a file.
"""
import json, os, re, subprocess, sys

RELATIONS = "docs/data/relations.json"
WORDS = lambda s: len(re.findall(r"[^\s—–]+", s))
ABSOLUTE = re.compile(
    r"\b(always|never|only|every|all|any|none|nothing|nobody|no|cannot|can't|must|whole|entire|exactly|"
    r"guarantees?|removes?|eliminates?|impossible|by construction|at any load|is enough|the fix)\b", re.I)
TEST = re.compile(r"\b(if|when|unless|until|once)\b.*\b(you have|it is|that is|means|shows|proves|marks|tells)\b", re.I)


def run(*cmd):
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode and not p.stdout:
        sys.exit(p.stderr.strip() or f"failed: {' '.join(cmd)}")
    return p.stdout


def elements(record):
    """Every authored element as (block, id, text, markdown), in page order."""
    out = []
    def walk(block, nodes, group=""):
        for n in nodes or []:
            kind = n.get("type")
            if kind == "group":
                walk(block, n["content"], n.get("value", ""))
            elif kind == "list":
                for i in n["items"]:
                    out.append((block, i["id"] or block, i["text"], i["md"]))
                    walk(block, i.get("content"))
            elif kind == "figure" or "code" in n:
                cap = (n.get("caption") or {}).get("text", "")
                out.append((block, n.get("id") or block + "-code", f"{cap}\n{n.get('code', '')}".strip(), n.get("code", "")))
            elif "text" in n:
                out.append((block, n.get("id") or block, n["text"], n.get("md", n["text"])))
            else:
                walk(block, n.get("content"))
    walk("intro", [{**n, "id": "intro"} for n in record["intro"]])
    for b in record["blocks"]:
        if not b.get("generated"):
            walk(b["name"], b["content"])
    return out


def notes(page):
    """The page's relation records: (line in relations.json, other page, verb, this side's note, other side's note)."""
    raw = open(RELATIONS, encoding="utf-8").read()
    lines, out = raw.split("\n"), []
    for r in json.loads(raw)["relations"]:
        if page in (r["a"], r["b"]):
            me, other = ("a", "b") if r["a"] == page else ("b", "a")
            note = r.get(f"note_{me}", "")
            at = next((n for n, l in enumerate(lines, 1) if json.dumps(note, ensure_ascii=False) in l), 0) if note else 0
            out.append((at, r[other], f"{r['a']} {r['verb']} {r['b']}", note, r.get(f"note_{other}", "")))
    return out


def sentences(text):
    return [s for s in re.split(r"(?<=[.!?:])\s+(?=[A-Z\"'“(])", text) if s]


def check(page, rec):
    bad, els = [], elements(rec)
    out = run("node", "scripts/kb.mjs", "validate", page).strip()
    print(out or "kb.mjs validate: clean")
    ste = run("node", ".claude/skills/kb-ste/ste.mjs", page, "--profile", "kb")
    print(ste.strip())
    if ": fail" in ste:
        bad.append("English: split each sentence that the checker names")
    desc = " ".join(t for b, _, t, _ in els if b == "description")
    size = [("description", WORDS(desc), 80)]
    for b, i, t, _ in els:
        if i.startswith("explain-li"): size.append((i, WORDS(t), 25))
        elif i in ("explain-text", "explain-p-1"): size.append((i, WORDS(t), 180))
        elif b == "explain" and "example" in i: size.append((i, WORDS(t), 120))
        elif b == "examples" and "sketch" not in i: size.append((i, WORDS(t), 80))
        elif b == "usecases": size.append((i, WORDS(t), 60))
        elif b == "wild": size.append((i, WORDS(t), 25))
    print("\nwords / limit:", ", ".join(f"{i} {n}/{m}" for i, n, m in size))
    bad += [f"{i}: {n} words, the limit is {m}" for i, n, m in size if n > m]
    for b, lo, hi in (("causes", 3, 10), ("cost", 2, 7), ("mitigation", 2, 7)):
        n = len([1 for e in els if e[0] == b and "-li-" in e[1]]) if b != "mitigation" else len([1 for e in els if e[0] == b and re.search(r"-(p|li)-", e[1])])
        print(f"{b}: {n} elements ({lo} to {hi})")
        if n > hi + (b == "mitigation"): bad.append(f"{b}: {n} elements, the most is {hi}: merge two or cut one")
    wild = [(i, t) for b, i, t, _ in els if b == "wild"]
    if not 2 <= len(wild) <= 3: bad.append(f"wild: {len(wild)} items, a hazard has 2 or 3")
    bad += [f"{i}: no year or status" for i, t in wild if not re.search(r"\b(1[89]|20)\d\d\b|\bGA\b|\bcurrent\b|retired|\b\d+\.\d+", t)]
    figs = [(i, t, c) for b, i, t, c in els if b == "causes" and re.match(r"\s*(flowchart|graph|sequence|state)", c)]
    if not figs: print("figure: none in causes; add one only if the hazard has a loop to show")
    for i, t, code in figs:
        ids = set(re.findall(r"\b(\w+)\s*(?:\[|\(|\{)", code)) - {"flowchart", "graph", "subgraph"}
        edges = [l for l in code.split("\n") if re.search(r"-->|-\.->|==>", l)]
        plain = [l.strip() for l in edges if not re.search(r"\|.+\||--\s*\".+\"\s*--|>>[+-]?\w+\s*:\s*\S", l)]
        cap = t.split("\n")[0]
        print(f"figure {i}: {len(ids)} nodes, {len(edges)} edges, caption: {cap}")
        if len(ids) > 9: bad.append(f"{i}: {len(ids)} nodes, the limit is 9")
        bad += [f"{i}: edge with no label: {l}" for l in plain]
        if "?" not in cap: bad.append(f"{i}: the caption does not state the question that the figure answers")
    edge = {o for _, o, _, _, _ in notes(page)}
    for b, i, _, md in els:
        for target in re.findall(r"\]\((?:\.\.?/)[^)#]*?([\w-]+)\.md", md):
            if b == "mitigation" and target not in edge and target != page:
                print(f"note {i}: links {target}, with no relation record. Right for a theme or a page in passing; a cure needs one")
    print("\n" + ("\n".join("FINDING " + b for b in bad) or "no finding"))
    return 1 if bad else 0


def claims(page, rec):
    for b, i, t, _ in elements(rec):
        for s in sentences(t):
            if "-->" in s: continue
            a = sorted({m.lower() for m in ABSOLUTE.findall(s)})
            if a or TEST.search(s): print(f"{i}: [{', '.join(a) or 'test'}] {s}")
    for at, other, verb, note, _ in notes(page): print(f"{RELATIONS}:{at} ({verb}) {note}")


def find(page, rec, words):
    rx = re.compile("|".join(re.escape(w) for w in words), re.I)
    for b, i, t, _ in elements(rec):
        for s in sentences(t):
            if rx.search(s): print(f"{i}: {s}")
    for at, other, verb, note, back in notes(page):
        if rx.search(note) or rx.search(back): print(f"{RELATIONS}:{at} ({verb}) here: {note} | on {other}: {back}")


def changed(page, rec, rev="HEAD"):
    path = rec["source"] if isinstance(rec.get("source"), str) else rec.get("markdown") or f"docs/hazards/{page}.md"
    path = path if os.path.exists(path) else f"docs/hazards/{page}.md"
    norm = lambda s: re.sub(r"\s+", " ", re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", re.sub(r"\{#[^}]*\}", "", s))).replace("**", "").replace("`", "").strip()
    old = norm(run("git", "show", f"{rev}:{path}"))
    els = elements(rec)
    for n, (b, i, t, _) in enumerate(els):
        lost = [s for s in sentences(t) if norm(s) not in old] if "-->" not in t else ([] if norm(t.split("\n", 1)[-1]) in old else ["the figure"])
        if lost:
            near = [f"    before {e[1]}: {e[2]}" for e in els[max(0, n - 1):n] if e[0] == b] + [f"    after  {e[1]}: {e[2]}" for e in els[n + 1:n + 2] if e[0] == b]
            print(f"\n## {i}\n{t}\n  new or changed: " + " | ".join(lost) + "\n" + "\n".join(near))
    before = {(r["a"], r["verb"], r["b"]): r for r in json.loads(run("git", "show", f"{rev}:{RELATIONS}"))["relations"]}
    for r in json.load(open(RELATIONS, encoding="utf-8"))["relations"]:
        was = before.get((r["a"], r["verb"], r["b"]), {})
        if page in (r["a"], r["b"]):
            for k in ("note_a", "note_b"):
                if r.get(k) != was.get(k):
                    print(f"\n## relation note on {r[k[-1]]} ({r['a']} {r['verb']} {r['b']})\n  was: {was.get(k)}\n  now: {r.get(k)}")


if __name__ == "__main__":
    if len(sys.argv) < 3 or sys.argv[1] not in ("check", "claims", "find", "changed"):
        sys.exit(__doc__)
    cmd, page = sys.argv[1:3]
    rec = json.loads(run("node", "scripts/kb.mjs", "record", page))
    sys.exit({"check": check, "claims": claims, "find": lambda p, r: find(p, r, sys.argv[3:]), "changed": lambda p, r: changed(p, r, *sys.argv[3:4])}[cmd](page, rec) or 0)
