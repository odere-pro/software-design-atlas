#!/usr/bin/env python3
"""Run every mechanical check of one pattern page after an edit.

usage: page_check.py <page id> [--base <git rev>]      (run from the repository root)

  shape     node scripts/kb.mjs validate <id>
  english   kb-ste with the KB profile: 25 words a sentence; a modal verb is only counted
  wild      3 to 5 items, each at most 25 words
  plain     no bare backtick in an item of examples or usecases: the block writers drop it, and the
            test tools/src/kb/write-tree.test.ts fails. An escaped one, \\`, is fine
  figure    at most 9 nodes in a flowchart, a label on every edge, a caption with a question
  code      each code fence has a case in tests/sketches/<id>.mjs, and the cases hold
  changed   each paragraph that differs from --base (HEAD when left out), printed whole, and the
            growth of the page in words: read each one again beside its neighbours

Exit 0 when nothing fails, 1 when a check fails, 2 on misuse. `changed` and a missing case print
and do not fail.
"""
import difflib
import json
import os
import re
import subprocess
import sys

run = lambda *a: subprocess.run(a, capture_output=True, text=True)


def fences(text):
    """(info string, code) of every fence, an indented one too."""
    out = []
    for m in re.finditer(r"^([ \t]*)(`{3,}|~{3,})([^\n]*)\n(.*?)^\1\2[ \t]*$", text, re.M | re.S):
        out.append((m.group(3).strip(), m.group(4)))
    return out


def figure(info, code):
    bad = []
    cap = re.search(r'caption="((?:[^"\\]|\\.)*)"', info)
    if not cap or "?" not in cap.group(1):
        bad.append("the caption states no question")
    if not re.match(r"\s*(flowchart|graph)\b", code):
        return bad
    nodes, bare = set(), 0
    for line in code.split("\n")[1:]:
        s = line.strip()
        if re.match(r"(subgraph|end\b|classDef|class |style|linkStyle|direction|click|%%)", s) or not s:
            continue
        clean = re.sub(r'"[^"]*"', '""', s)
        for m in re.finditer(r"(?:^|[\s&>|])([A-Za-z_][\w-]*)(?=\s*(?:[\[({:&]|--|==|-\.|<|$))", re.sub(r"\|[^|]*\|", " ", clean)):
            nodes.add(m.group(1))
        arrows = len(re.findall(r"(?:--+>|==+>|-\.+->|---+)", clean))
        labels = clean.count("|") // 2 + len(re.findall(r'(?:--|==|-\.)\s*""', clean))
        bare += max(0, arrows - labels)
    if len(nodes) > 9:
        bad.append(f"{len(nodes)} nodes, more than 9")
    if bare:
        bad.append(f"{bare} edges with no label")
    return bad


def main(argv):
    base = "HEAD"
    if "--base" in argv:
        i = argv.index("--base")
        base = argv[i + 1]
        del argv[i:i + 2]
    if len(argv) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    page, failed = argv[0], []
    files = run("git", "ls-files", "docs/patterns").stdout.split("\n")
    path = next((f for f in files if f.endswith(f"/{page}.md")), None)
    if not path:
        print(f"page_check.py: no pattern page has the id {page}", file=sys.stderr)
        return 2
    text = open(path, encoding="utf-8").read()

    def report(name, bad, good):
        print(f"{name:8} {'FAIL' if bad else 'ok'}: " + ("; ".join(bad) if bad else good))
        if bad:
            failed.append(name)

    r = run("node", "scripts/kb.mjs", "validate", page)
    report("shape", [] if r.returncode == 0 else [(r.stdout + r.stderr).strip()], "valid")

    r = run("node", ".claude/skills/kb-ste/ste.mjs", page, "--profile", "kb", "--json")
    d = json.loads(r.stdout)[0]
    hard = [f for f in d["findings"] if f["kind"] != "modal-verb"]
    report("english", [f"line {f['line']} {f['kind']}: {f['detail']}" for f in hard], f"0 findings, {d['counts'].get('modal-verb', 0)} modal")

    r = run("node", "scripts/kb.mjs", "get", page, "--block", "wild")
    items = [l[2:].strip() for l in r.stdout.split("\n") if l.startswith("- ")]
    bad = [f"{len(w)} words: {i[:60]}" for i in items for w in [re.sub(r"[—–-]\s", " ", re.sub(r"^\[[^\]]*\]\s*", "", i)).split()] if len(w) > 25]
    if not 3 <= len(items) <= 5:
        bad.append(f"{len(items)} items, not 3 to 5")
    report("wild", bad, f"{len(items)} items")

    block, fenced, bad = "", False, []
    for n, line in enumerate(text.split("\n"), 1):
        if line.lstrip().startswith("```"):
            fenced = not fenced
        elif m := re.search(r"<!--meta block=(\w+)", line):
            block = m.group(1)
        elif not fenced and line.startswith("- ") and block in ("examples", "usecases") and re.search(r"(?<!\\)`", line):
            bad.append(f"line {n}: a bare backtick in an item of {block}")
    report("plain", bad, "no bare backtick in examples and usecases")

    code = fences(text)
    figs = [(i, c) for i, c in code if i.startswith("mermaid")]
    report("figure", [f"figure {n}: {b}" for n, (i, c) in enumerate(figs, 1) for b in figure(i, c)], f"{len(figs)} figures")

    cases = f"tests/sketches/{page}.mjs"
    todo = [(i, c) for i, c in code if not i.startswith("mermaid")]
    if os.path.exists(cases):
        src = open(cases, encoding="utf-8").read()
        r = run("make", "gate", "G=check-sketches", f"ARGS=--page {page}")
        report("code", [] if r.returncode == 0 else [(r.stdout + r.stderr).strip()[-1500:]], f"{src.count('has:')} cases for {len(todo)} code fences")
    elif todo:
        print(f"code     none: {len(todo)} code fences and no {cases}. Write a case for each one that can run")

    old = run("git", "show", f"{base}:{path}").stdout
    a, b = old.split("\n"), text.split("\n")
    print(f"changed  {len(old.split())} words at {base}, {len(text.split())} now")
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op != "equal":
            for n in range(j1, j2):
                if b[n].strip():
                    print(f"  {path}:{n + 1}: {b[n].strip()}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
