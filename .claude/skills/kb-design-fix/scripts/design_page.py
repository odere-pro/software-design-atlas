#!/usr/bin/env python3
"""Read one case study as a writer needs it. It changes no file. Run it from the root of the repository.

usage: design_page.py check <id> [--base <git rev>]   limits, English, growth, lost facts; exit 1 when one fails
       design_page.py sums  <id>                      each sum that this script can read and that does not come out
       design_page.py facts <id>                      each figure that stands in two blocks or more, with its places
       design_page.py trace <id>                      each requirement, and the blocks that cite it
       design_page.py where <id> "<regex>"            each place of a fact: page, frontmatter and relation notes
       design_page.py notes <id>                      the relation notes that the page shows, with their field
"""
import json, re, subprocess, sys

LIMIT = 20_000  # characters of `kb.mjs get`, the page budget of the plan of November 2026
OPS = {"×": "*", "÷": "/", "+": "+", "−": "-"}
SCALE = {"k": 1e3, "M": 1e6, "B": 1e9, "T": 1e12, "KB": 1e3, "MB": 1e6, "GB": 1e9, "TB": 1e12, "PB": 1e15, "%": 1e-2}
NUM = r"\$?(\d[\d,]*(?:\.\d+)?)(?:\s?(KB|MB|GB|TB|PB)\b|(k|M|B|T)(?![A-Za-z])|(%))?"
run = lambda *a: subprocess.run(a, capture_output=True, text=True)


def plain(s):
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s).replace("&nbsp;", " ").replace("\u00a0", " ")
    return s.replace("**", "").replace("`", "")


def words(s):
    return len([w for w in plain(s).split() if re.search(r"\w", w)])


def blocks(text):
    text = re.sub(r"<!-- relationships:start -->.*?<!-- relationships:end -->", "", text, flags=re.S)
    return {m.group(1): m.group(2) for m in re.finditer(r"<!--meta block=([a-z]+)-->\n(.*?)(?=\n## |\Z)", text, re.S)}


def prose(body):
    return re.sub(r"```.*?```", "", body, flags=re.S)


def value(m):
    unit = m.group(2) or m.group(3) or m.group(4)
    return float(m.group(1).replace(",", "")) * SCALE.get(unit, 1)


def unit_only(ratio):
    """True when two values differ only by a change of unit: a power of 1,000, or minutes, hours, days, a month, bits."""
    for step in (1, 60, 3600, 86_400, 30.4, 8):
        for n in range(-4, 5):
            for r in (ratio * step, ratio / step):
                if abs(r / 1000.0**n - 1) <= 0.06: return True
    return False


def sums(text):
    """Yield (sum, written, computed). A term is a number and at most 30 characters of words after it.
    A wrong unit is not seen, because the prose names the units in too many ways."""
    word = r"(?:\s?[A-Za-z/][^×÷+−=≈,;:()\d]{0,30}?)?\s*(?:\([^()]{0,60}\)\s*)?"
    rx = re.compile(rf"{NUM}{word}(?:[×÷+−]\s*{NUM}{word})+[=≈]\s*(?:about\s)?{NUM}")
    t = plain(text)
    at = 0
    while m := rx.search(t, at):
        at = m.end()
        before = t[: m.start()].rstrip()
        whole = m.group(0)
        left, right = re.split(r"[=≈]", whole, maxsplit=1)
        if before and before[-1] in "×÷+−(":  # the script does not see the start of the sum
            continue
        terms, ops = list(re.finditer(NUM, re.sub(r"\([^()]*\)", "", left))), re.findall(r"[×÷+−]", left)
        if len(terms) != len(ops) + 1:
            continue
        expr = repr(value(terms[0])) + "".join(f"{OPS[o]}{value(x)!r}" for o, x in zip(ops, terms[1:]))
        try:
            got = eval(expr, {"__builtins__": {}})  # only numbers and + - * /, built two lines above
        except ZeroDivisionError:
            continue
        said = value(re.search(NUM, right))
        if said and got > 0 and not unit_only(got / said):
            yield whole.strip(), said, got


def notes(pid):
    for r in json.load(open("docs/data/relations.json", encoding="utf-8"))["relations"]:
        for side, other in (("a", "b"), ("b", "a")):
            if r[side] == pid:
                yield f"{r['a']} {r['verb']} {r['b']}: note_{side}", r.get(f"note_{side}", "")


def facts(text):
    seen = {}
    for name, body in blocks(text).items():
        for s in re.split(r"(?<=[.;])\s+|\n", plain(prose(body))):
            for m in re.finditer(r"\$?\d[\d,]*(?:\.\d+)?\s?(?:KB|MB|GB|TB|PB|ms|s|min|hours?|days?|k|M|B|%)?(?:/s)?\b%?", s):
                v = re.sub(r"\s", "", m.group(0))
                if len(re.sub(r"\D", "", v)) > 1 or re.search(r"[A-Za-z%]", v):
                    seen.setdefault(v, {}).setdefault(name, s.strip()[:150])
    return {v: p for v, p in seen.items() if len(p) > 1}


def trace(text):
    b = blocks(text)
    req = b.get("requirements", "")
    fr = re.split(r"<!--meta requirement=nfr-->", req)
    frs = [f"FR {i}" for i, _ in enumerate(re.findall(r"^\d+\. ", fr[0], re.M), 1)]
    nfrs = re.findall(r"^(?:- |\d+\. )\*\*([^*]+)\*\*", fr[1], re.M) if len(fr) > 1 else []
    for n, name in enumerate(frs + nfrs, 1):
        k = name.split()[1] if name.startswith("FR ") else str(n - len(frs))
        rx = rf"(?<!N)FR[- ]?{k}\b" if name.startswith("FR ") else rf"NFR[- ]?{k}\b|{re.escape(name)}"
        yield name, [x for x, body in b.items() if x != "requirements" and re.search(rx, plain(body), re.I)]


def check(pid, path, text, base):
    bad = 0

    def limit(name, n, top, low=0, unit="words"):
        nonlocal bad
        ok = low <= n <= top
        bad += not ok
        if not ok or n > top * 0.95:
            print(f"{'ok  ' if ok else 'FAIL'} {name}: {n:,} {unit} (limit {f'{low} to ' if low else ''}{top:,})")

    b = blocks(text)
    items = lambda body: re.findall(r"^- (.+)$", body, re.M)
    limit("page", len(run("node", "scripts/kb.mjs", "get", pid).stdout.strip()), LIMIT, unit="characters")
    limit("description", words(b["description"]), 80)
    if "explain" in b:
        paras = [p for p in b["explain"].strip().split("\n\n") if p.strip()]
        limit("explain paragraph", words(paras[0]), 180, 60)
        for n, i in enumerate(items(b["explain"]), 1): limit(f"explain cost {n}", words(i), 25)
        for p in paras:
            if p.startswith("**Example.**"): limit("explain example", words(p) - 1, 120)
        if "`" in paras[0]: bad += 1; print("FAIL explain paragraph: a code mark; write the name without it")
    for name, top in (("examples", 80), ("usecases", 60), ("build", 60), ("growth", 60)):
        for n, i in enumerate(items(b.get(name, "")), 1):
            limit(f"{name} item {n}", words(i), top)
            if name in ("examples", "usecases") and "`" in i: bad += 1; print(f"FAIL {name} item {n}: a code mark")
    for name, top in (("build", 300), ("growth", 250)):
        limit(name, sum(words(i) for i in items(b.get(name, ""))), top)

    r = json.loads(run("node", ".claude/skills/kb-ste/ste.mjs", pid, "--profile", "kb", "--json").stdout)[0]
    for f in r["findings"]:
        modal = f["kind"] == "modal-verb"
        bad += not modal
        print(f"{'look' if modal else 'FAIL'} {path}:{f['line']} {f['kind']} {f['detail']}")
    for whole, said, got in sums(prose(text)): print(f"look sum: {whole}   → computed {got:,.4g}")

    old = run("git", "show", f"{base}:{path}").stdout
    if old and old != text:
        a, c = (sum(words(prose(x)) for x in blocks(t).values()) for t in (old, text))
        grow = 100 * (c - a) / a
        bad += grow > 10
        print(f"{'FAIL' if grow > 10 else 'ok  '} growth since {base}: {a} to {c} words ({grow:+.1f}%, limit +10%)")
        pick = lambda t: [set(re.findall(rx, x)) for rx, x in ((r"\d[\d,]*(?:\.\d+)?", plain(t)), (r"\]\(([^)]+)\)", t))]
        for name, was, now in zip(("number", "link"), pick(old), pick(text)):
            if was - now: print(f"look lost {name}s: {', '.join(sorted(was - now))}")
    v = run("node", "scripts/kb.mjs", "validate", pid)
    if v.returncode: bad += 1; print("FAIL kb.mjs validate\n" + v.stdout + v.stderr)
    print(f"{pid}: {f'FAIL, {bad} to fix' if bad else 'pass'}")
    return 1 if bad else 0


def main(argv):
    if len(argv) < 2 or argv[0] not in ("check", "sums", "facts", "trace", "where", "notes"): sys.exit(__doc__)
    cmd, pid = argv[:2]
    path = f"docs/designs/{pid}.md"
    text = open(path, encoding="utf-8").read()
    if cmd == "check": return check(pid, path, text, argv[argv.index("--base") + 1] if "--base" in argv else "HEAD")
    if cmd == "sums":
        for whole, said, got in sums(prose(text)): print(f"{whole}\n    the page says {said:,.4g}, computed {got:,.4g}")
    elif cmd == "facts":
        for v, places in sorted(facts(text).items(), key=lambda x: -len(x[1])):
            print(v); [print(f"    {k}: {s}") for k, s in places.items()]
    elif cmd == "trace":
        for name, places in trace(text): print(f"{'    ' if places else 'NONE'} {name}: {', '.join(places)}")
    elif cmd == "notes":
        for where, note in notes(pid): print(f"{where}\n    {note}")
    else:
        rx, block = re.compile(argv[2], re.I), "frontmatter"
        for n, line in enumerate(text.split("\n"), 1):
            m = re.search(r"<!--meta block=([a-z]+)", line)
            if line.startswith("# "): block = "lead paragraph"
            if m: block = m.group(1)
            if rx.search(line) and "relationships" != block: print(f"{path}:{n} [{block}] {line.strip()}\n")
        for where, note in notes(pid):
            if rx.search(note): print(f"docs/data/relations.json [{where}] {note}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
