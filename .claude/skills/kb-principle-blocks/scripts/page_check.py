#!/usr/bin/env python3
import json, re, subprocess, sys

USAGE = """Check a principle page after an edit: size limits, long sentences, growth, lost facts.

usage: page_check.py <id> [--base <git rev>]       every check; exit 1 when one fails
       page_check.py <id> --where "<regex>"        each place on the page and in its relation notes
       page_check.py <id> --relations              the relation notes the page shows, with their field

Run it from the root of the repository. It changes no file.
"""

args = sys.argv[1:]
if not args or args[0].startswith("-"): sys.exit(USAGE)
pid, path = args[0], f"docs/principles/{args[0]}.md"
opt = lambda n, d=None: args[args.index(n) + 1] if n in args and args.index(n) + 1 < len(args) else d
run = lambda *a: subprocess.run(a, capture_output=True, text=True)
text = open(path, encoding="utf-8").read()

def notes():
    for r in json.load(open("docs/data/relations.json", encoding="utf-8"))["relations"]:
        for side, other in (("a", "b"), ("b", "a")):
            if r[side] == pid: yield f"{r['a']} {r['verb']} {r['b']}: note_{side}", r.get(f"note_{side}", "")

if "--relations" in args:
    for where, note in notes(): print(f"{where}\n    {note}")
    sys.exit(0)

if "--where" in args:
    rx, block = re.compile(opt("--where"), re.I), "frontmatter"
    for n, line in enumerate(text.split("\n"), 1):
        m = re.search(r"<!--meta block=([a-z]+)", line)
        if line.startswith("# "): block = "lead paragraph"
        if m: block = m.group(1)
        if rx.search(line): print(f"{path}:{n} [{block}] {line.strip()}\n")
    for where, note in notes():
        if rx.search(note): print(f"docs/data/relations.json [{where}] {note}\n")
    sys.exit(0)

plain = lambda s: re.sub(r"\s\{#[\w-]+\}\s*$", "", re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)).replace("**", "")
words = lambda s: len([w for w in plain(s).split() if re.search(r"\w", w)])
blocks = {m.group(1): m.group(2) for m in re.finditer(r"<!--meta block=([a-z]+)-->\n(.*?)(?=\n## |\Z)", text, re.S)}
items = lambda b: re.findall(r"^- (.+)$", blocks.get(b, ""), re.M)
bad = 0
def limit(name, n, top, low=0):
    global bad
    ok = low <= n <= top
    bad += not ok
    if not ok or n > top * 0.9: print(f"{'ok  ' if ok else 'FAIL'} {name}: {n} words (limit {f'{low} to ' if low else ''}{top})")

limit("description", words(blocks["description"]), 80)
paras = [p for p in blocks["explain"].strip().split("\n\n") if p.strip()]
limit("explain paragraph", words(paras[0]), 180, 60)
for n, i in enumerate(items("explain"), 1): limit(f"explain cost {n}", words(i), 25)
for p in paras:
    if p.startswith("**Example.**"): limit("explain example", words(p) - 1, 120)
for b, top in (("examples", 80), ("usecases", 60), ("wild", 25)):
    for n, i in enumerate(items(b), 1): limit(f"{b} item {n}", words(i), top)

r = json.loads(run("node", ".claude/skills/kb-ste/ste.mjs", pid, "--profile", "kb", "--json").stdout)[0]
for f in r["findings"]:
    if f["kind"] == "modal-verb": print(f"look {path}:{f['line']} {f['kind']} {f['detail']}"); continue
    bad += 1
    full = f["detail"]
    m = re.match(r"(\d+ words \(max \d+\)): (.*?)\.\.\.$", full)
    if m:
        line = plain(re.sub(r"^- ", "", text.split("\n")[f["line"] - 1]))
        for x in text.split("\n")[f["line"] - 1:]:
            at = plain(re.sub(r"^- ", "", x)).find(m.group(2)[:40])
            if at >= 0: line = plain(re.sub(r"^- ", "", x))[at:]; break
        full = f"{m.group(1)}: {re.split(r'(?<=[.!?:;]) (?=[A-Z])', line)[0]}"
    print(f"FAIL {path}:{f['line']} {f['kind']} {full}")

base = opt("--base", "HEAD")
old = run("git", "show", f"{base}:{path}").stdout
if old and old != text:
    strip = lambda t: re.sub(r"<!-- relationships:start -->.*?<!-- relationships:end -->", "", t, flags=re.S)
    a, b = words(strip(old)), words(strip(text))
    grow = 100 * (b - a) / a
    bad += grow > 5
    print(f"{'FAIL' if grow > 5 else 'ok  '} growth since {base}: {a} to {b} words ({grow:+.1f}%, limit +5%)")
    pick = lambda t: (set(re.findall(r"\d+(?:[.,]\d+)*%?", plain(strip(t)))), set(re.findall(r"\]\(([^)]+)\)", strip(t))), set(re.findall(r"`[^`\n]+`", strip(t))))
    for name, was, now in zip(("number", "link", "code name"), pick(old), pick(text)):
        for x in sorted(was - now): print(f"look lost {name}: {x}")

v = run("node", "scripts/kb.mjs", "validate", pid)
bad += v.returncode != 0
if v.returncode: print("FAIL kb.mjs validate\n" + v.stdout + v.stderr)
print(f"{pid}: {'FAIL, ' + str(bad) + ' to fix' if bad else 'pass'}")
sys.exit(1 if bad else 0)
