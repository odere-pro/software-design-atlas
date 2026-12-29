#!/usr/bin/env python3
"""Help for a fix of one capability page. Reads only; run it from the repository root.

  fix_page.py places  <id> <word> [<word> …]   every place of the page that holds one of the words
  fix_page.py changed <id> [--base <rev>]      each changed paragraph, old and new, with its neighbours
  fix_page.py check   <id> [--base <rev>] [--sources <file>]   the checks a fix must pass
"""
import argparse, difflib, json, os, re, subprocess, sys

RELATIONS = "docs/data/relations.json"
NO_PRODUCTS = ("description", "capabilities")  # blocks that hold no product name
GENERATED = re.compile(r"<!-- [\w-]+:(start|end) -->")


def page_path(pid):
    return f"docs/capabilities/{pid}.md"


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def at(rev, path):
    return subprocess.run(["git", "show", f"{rev}:{path}"], capture_output=True, text=True, check=True).stdout


def lines_with_block(text):
    """(line number, block, generated, text) for each line that is not empty."""
    block, gen, out = "frontmatter", False, []
    seen_rule = 0
    for n, line in enumerate(text.split("\n"), 1):
        if line == "---" and seen_rule < 2:
            seen_rule += 1
            if seen_rule == 2:
                block = "intro"
            continue
        m = re.match(r"<!--meta block=([a-z]+)", line)
        if m:
            block = m.group(1)
        g = GENERATED.match(line)
        if g:
            gen = g.group(1) == "start"
        if line.strip() and not line.startswith("<!--"):
            out.append((n, block, gen, line))
    return out


def relation_notes(pid):
    for r in json.loads(read(RELATIONS))["relations"]:
        for side, other in (("a", "b"), ("b", "a")):
            if r[side] == pid:
                yield r, side, r[other], r.get(f"note_{side}", ""), r.get(f"note_{other}", "")


def places(pid, words):
    rx = re.compile("|".join(re.escape(w) for w in words), re.I)
    for n, block, gen, line in lines_with_block(read(page_path(pid))):
        if rx.search(line):
            print(f"{page_path(pid)}:{n} [{block}{', generated' if gen else ''}] {line.strip()}\n")
    for r, side, other, mine, theirs in relation_notes(pid):
        for key, note in ((f"note_{side}", mine), (f"note_{'b' if side == 'a' else 'a'}", theirs)):
            if rx.search(note):
                print(f"{RELATIONS} {r['a']} {r['verb']} {r['b']} [{key}] {note}\n")
    return 0


def changed(pid, base):
    old = [x[3] for x in lines_with_block(at(base, page_path(pid)))]
    rows = lines_with_block(read(page_path(pid)))
    new = [x[3] for x in rows]
    count = 0
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
        if tag == "equal":
            continue
        count += 1
        block = rows[min(j1, len(rows) - 1)][1]
        print(f"=== change {count} [{block}]")
        print("before it:", new[j1 - 1] if j1 else "(start of the page)")
        for s in old[i1:i2]:
            print("\nOLD:", s)
        for s in new[j1:j2]:
            print("\nNEW:", s)
        print("\nafter it:", new[j2] if j2 < len(new) else "(end of the page)")
        for name, rx in (("numbers", r"\d[\d.,/]*\d|\d"), ("links", r"\]\(([^)]+)\)"), ("bold", r"\*\*([^*]+)\*\*")):
            a = set(re.findall(rx, "\n".join(old[i1:i2])))
            b = set(re.findall(rx, "\n".join(new[j1:j2])))
            if a - b:
                print(f"{name} that went away:", ", ".join(sorted(a - b)))
            if b - a:
                print(f"{name} that are new:", ", ".join(sorted(b - a)))
        print()
    print(f"{count} changed places")
    return 0


def mapping_labels(text):
    rows = [l for _, b, _, l in lines_with_block(text) if b == "mapping" and l.startswith("|")][2:]
    return [r.split("|")[1].strip() for r in rows]


def product_names():
    d = json.loads(read("docs/data/products.json"))["products"]
    return sorted({n for group in d.values() for n in group if len(n) > 3}, key=len, reverse=True)


def word(name, text):
    return re.search(rf"(?<![\w-]){re.escape(name)}(?![\w-])", text)


def check(pid, base, sources):
    fails, notes = [], []
    text, before = read(page_path(pid)), at(base, page_path(pid))

    v = subprocess.run(["node", "scripts/kb.mjs", "validate", pid], capture_output=True, text=True)
    if v.returncode:
        fails.append("kb.mjs validate:\n" + (v.stdout + v.stderr).strip())
    s = subprocess.run(["node", ".claude/skills/kb-ste/ste.mjs", pid, "--profile", "kb"], capture_output=True, text=True)
    if s.returncode:
        fails.append("kb-ste:\n" + "\n".join(l for l in s.stdout.strip().split("\n") if "modal-verb '" not in l))

    front = lambda t: re.search(r"^solves:.*$", t, re.M).group(0)
    if front(text) != front(before):
        fails.append("solves changed: restore it")

    old, new = mapping_labels(before), mapping_labels(text)
    renamed = [(n, a, b) for n, (a, b) in enumerate(zip(old, new), 1) if a != b]
    cited_rows = {r.get(f"maps_{side}") for r, side, _, _, _ in relation_notes(pid)}
    # A row id is a position. A new name in the same place is safe when no relation cites the row.
    bad = [x for x in renamed if x[2] in old or f"mapping-row-{x[0]}" in cited_rows]
    if len(new) < len(old) or bad:
        fails.append(f"mapping rows moved, or a cited row renamed: {bad or 'a row went away'}")
    elif renamed:
        notes.append(f"mapping rows renamed, cited by no relation: {renamed}")
    for r, side, other, _, _ in relation_notes(pid):
        cited, label = r.get(f"maps_{side}"), r.get(f"maps_label_{side}")
        if cited and cited.startswith("mapping-row-") and label:
            n = int(cited.rsplit("-", 1)[1])
            if n > len(new) or re.sub(r"[`*]", "", new[n - 1]) != re.sub(r"[`*]", "", label):
                notes.append(f"{r['a']} {r['verb']} {r['b']} cites {cited} as '{label}'; the row is '{new[n-1] if n <= len(new) else 'missing'}'")

    names = product_names()
    held = "\n".join(l for _, bl, _, l in lines_with_block(before) if bl in NO_PRODUCTS)
    for n, block, _, line in lines_with_block(text):
        if block in NO_PRODUCTS and not line.startswith("#"):
            hit = [p for p in names if word(p, line) and not word(p, held)]
            if hit:
                fails.append(f"line {n}: product name in {block}: {', '.join(hit[:3])}")

    a, b = len(before.split()), len(text.split())
    if (b - a) / a > 0.10:
        fails.append(f"the page grew by {100*(b-a)/a:.1f}% (limit 10%)")
    notes.append(f"words {a} -> {b} ({100*(b-a)/a:+.1f}%)")

    old_rows = {l for _, bl, _, l in lines_with_block(before) if bl == "mapping"}
    touched = [l for _, bl, _, l in lines_with_block(text) if bl == "mapping" and l not in old_rows]
    if sources:
        facts = json.loads(read(sources))["facts"]
        for f in facts:
            if not (str(f.get("url", "")).startswith("http") and re.fullmatch(r"\d{4}-\d\d-\d\d", str(f.get("read", "")))):
                fails.append(f"source row without a link or a date: {f.get('place')}")
        listed = {f.get("place") for f in facts}
        for l in touched:
            row = f"mapping-row-{mapping_labels(text).index(l.split('|')[1].strip()) + 1}"
            if row not in listed:
                fails.append(f"{row} changed and has no row in the source list")
    elif touched:
        fails.append(f"{len(touched)} mapping rows changed: pass --sources <file>")

    for x in notes:
        print("note:", x)
    for x in fails:
        print("FAIL:", x)
    print("check:", "failed" if fails else "passed")
    return 1 if fails else 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["places", "changed", "check"])
    ap.add_argument("id")
    ap.add_argument("words", nargs="*")
    ap.add_argument("--base", default="HEAD")
    ap.add_argument("--sources")
    o = ap.parse_args()
    if not os.path.exists(page_path(o.id)):
        ap.error(f"no page {page_path(o.id)}: run from the repository root, with a capability id")
    if o.command == "places":
        if not o.words:
            ap.error("places needs one or more words")
        return places(o.id, o.words)
    if o.command == "changed":
        return changed(o.id, o.base)
    return check(o.id, o.base, o.sources)


if __name__ == "__main__":
    sys.exit(main())
