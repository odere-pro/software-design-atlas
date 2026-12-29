#!/usr/bin/env python3
import json
import os
import re
import subprocess
import sys

USAGE = """Report each known fault whose text is on the page again. No agent, a few seconds.

usage: check_quotes.py [<page id> ...] [--root <checkout>]      (run from the repository root)

Reads cases.json beside this file. For each page:

  must_be_gone   the quote of a fault that the skill was given and removed
  must_not       the quote of a fault that a fix made and a later fix removed

A quote and a page are compared as plain text: no link targets, bold, backticks, element ids or
line breaks. A quote that may stay has `may_stay_with`: it counts as gone while that text is there.
Each must_be_gone quote is also looked up on the page at commit_before_fix. When it is not there the
case tests nothing, and that is an error in cases.json.

A quote that is gone does not prove that the fault is gone: other words can say the same thing. The
agent eval answers that. --root reads the pages of another checkout; the commits come from this one.

Exit 0 when every quote is gone, 1 when one is back, 2 on misuse or a case that tests nothing.
"""

HERE = os.path.dirname(os.path.abspath(__file__))


def plain(text):
    text = re.sub(r"\{#[\w-]+\}", "", text)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"\\([`*_\[\]<>|])", r"\1", text)
    text = text.replace("<br/>", " ").replace("**", "").replace("`", "")
    return re.sub(r"\s+", " ", text).strip()


def main(argv):
    root = "."
    if "--root" in argv:
        i = argv.index("--root")
        if i + 1 >= len(argv):
            print(USAGE, file=sys.stderr)
            return 2
        root = argv[i + 1]
        del argv[i:i + 2]
    with open(os.path.join(HERE, "cases.json"), encoding="utf-8") as f:
        data = json.load(f)
    known = [c["id"] for c in data["cases"]]
    if any(a not in known for a in argv):
        print(f"check_quotes.py: a page id is one of {', '.join(known)}", file=sys.stderr)
        return 2
    paths = subprocess.run(["git", "ls-files", "docs/patterns"], capture_output=True, text=True).stdout.split("\n")
    back = broken = 0
    for case in data["cases"]:
        page = case["id"]
        if argv and page not in argv:
            continue
        path = next((p for p in paths if p.endswith(f"/{page}.md")), None)
        if not path or not os.path.exists(os.path.join(root, path)):
            print(f"{page}: ERROR no such page under {root}")
            broken += 1
            continue
        with open(os.path.join(root, path), encoding="utf-8") as f:
            now = plain(f.read())
        old = plain(subprocess.run(["git", "show", f"{case['commit_before_fix']}:{path}"], capture_output=True, text=True).stdout)
        lines = []
        for fault in case["must_be_gone"]:
            text = plain(fault.get("match", fault["quote"]))
            if text not in old:
                lines.append(f"  ERROR {fault['key']}: the quote is not on the page at {case['commit_before_fix']}, so the case tests nothing")
                broken += 1
            elif text in now and not ("may_stay_with" in fault and plain(fault["may_stay_with"]) in now):
                lines.append(f"  BACK  {fault['key']} {fault['severity']} {fault['section']}: {fault['quote'][:110]}")
                back += 1
        made = [m for m in data["must_not"] if m["id"] == page]
        for m in made:
            if plain(m["quote"]) in now:
                lines.append(f"  BACK  made by a fix, {m['severity']} {m['section']}: {m['quote'][:110]}")
                back += 1
        print(f"{page}: {len(case['must_be_gone'])} given and {len(made)} fix-made faults, {'all gone' if not lines else 'see below'}")
        for line in lines:
            print(line)
    if broken:
        return 2
    return 1 if back else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
