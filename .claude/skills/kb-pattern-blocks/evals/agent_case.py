#!/usr/bin/env python3
"""Set up and score the evals that need a model. It starts no model itself.

usage: agent_case.py prepare <page id> [--out <dir>]      (run from the repository root)
       agent_case.py score   <page id> [--out <dir>]
       agent_case.py triggers [--out <dir>]

  prepare   makes <out>/fix-<id>/repo, the repository at commit_before_fix with today's skill and no
            history, and the texts for the writer and the blind grader. Two parts of the skill stay
            out, because they hold the answers: evals/, and each section of examples/fixes.md that
            names the page.
  score     reads what the writer and the grader left and applies the pass rule. Exit 0 on a pass.
  triggers  writes one `claude plugin eval` case for each request in triggers.json into <out>/plugin,
            a throwaway copy of the harness, and prints the command that runs them.

The folders have the layout of the skill-creator skill (eval_metadata.json, with_skill/grading.json),
so its viewer can show the results. <out> is tmp/evals/pattern when left out.

Exit 0 when done or passed, 1 when the case fails, 2 on misuse or a missing file.
"""
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = ".claude/skills/kb-pattern-blocks"
BAD = ("CRITICAL", "HIGH", "MEDIUM")


def run(*args, cwd=None):
    return subprocess.run(args, cwd=cwd, capture_output=True, text=True)


def must(*args, cwd=None):
    r = run(*args, cwd=cwd)
    if r.returncode != 0:
        raise SystemExit(f"agent_case.py: {' '.join(args)[:120]} failed: {r.stderr.strip()[-400:]}")
    return r.stdout


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def cases():
    return {c["id"]: c for c in json.loads(read(os.path.join(HERE, "cases.json")))["cases"]}


def page_path(page, repo):
    files = must("git", "ls-files", "docs/patterns", cwd=repo).split("\n")
    return next(p for p in files if p.endswith(f"/{page}.md"))


def solves(text):
    m = re.search(r"^solves:.*?(?=^\S|\Z)", text.split("\n---\n")[0] + "\n", re.M | re.S)
    return m.group(0) if m else ""


def expectations(case):
    return [f"Fault {f['key']} is gone: {f['problem']}" for f in case["must_be_gone"]] + [
        "The change made no new fault at MEDIUM or above",
        "The page checks of the skill pass, and `solves` did not change",
    ]


def prepare(page, out):
    case, box = cases()[page], os.path.abspath(f"{out}/fix-{page}")
    repo, side = f"{box}/repo", f"{box}/with_skill/outputs"
    if os.path.exists(box):
        raise SystemExit(f"agent_case.py: {box} exists. Move it away, or give another --out")
    os.makedirs(repo)
    os.makedirs(f"{box}/work")
    tar = subprocess.Popen(["git", "archive", case["commit_before_fix"]], stdout=subprocess.PIPE)
    subprocess.run(["tar", "-x", "-C", repo], stdin=tar.stdout, check=True)
    if tar.wait() != 0:
        raise SystemExit(f"agent_case.py: the commit {case['commit_before_fix']} is not in this clone")
    shutil.rmtree(f"{repo}/{SKILL}")
    shutil.copytree(SKILL, f"{repo}/{SKILL}", ignore=shutil.ignore_patterns("evals", "__pycache__"))
    # The checks of the skill call this gate, so the checkout gets its install by copy on write.
    if run("cp", "-Rc", "node_modules", f"{repo}/node_modules").returncode != 0:
        must("cp", "-R", "node_modules", f"{repo}/node_modules")
    run("touch", f"{repo}/node_modules/.kb-install-stamp")
    fixes = f"{repo}/{SKILL}/examples/fixes.md"
    parts = re.split(r"(?m)^(?=## )", read(fixes))
    write(fixes, "".join(p for p in parts if f"`{page}`" not in p))
    must("git", "init", "-q", cwd=repo)
    must("git", "add", "-A", cwd=repo)
    must("git", "-c", "user.name=eval", "-c", "user.email=eval@example.invalid", "-c", "core.hooksPath=/dev/null",
         "commit", "-q", "-m", "before the fix", cwd=repo)
    shutil.copy(f"{repo}/{page_path(page, repo)}", f"{box}/before.md")
    keep = ("key", "dim", "severity", "section", "quote", "problem")
    write(f"{box}/faults.json", json.dumps([{k: f[k] for k in keep} for f in case["must_be_gone"]], indent=1, ensure_ascii=False))
    names = {"<REPO>": repo, "<ID>": page, "<FAULTS>": f"{box}/faults.json", "<WORK>": f"{box}/work", "<LOG>": f"{side}/fix-log.json",
             "<BEFORE>": f"{box}/before.md", "<AFTER>": f"{box}/after.md", "<GRADE>": f"{box}/grade.json"}
    os.makedirs(side)
    for who in ("writer", "grader"):
        text = read(os.path.join(HERE, "prompts", f"{who}.md")).split("\n---\n", 1)[1].strip() + "\n"
        for k, v in names.items():
            text = text.replace(k, v)
        write(f"{box}/{who}.md", text)
    write(f"{box}/eval_metadata.json", json.dumps({"eval_name": f"fix-{page}", "prompt": read(f"{box}/writer.md"), "assertions": expectations(case)}, indent=1, ensure_ascii=False))
    print(f"1. Give a fresh agent the text of {box}/writer.md\n2. Copy {repo}/{page_path(page, repo)} to {box}/after.md\n"
          f"3. Give another fresh agent the text of {box}/grader.md\n4. Score: agent_case.py score {page} --out {out}")
    return 0


def score(page, out):
    case, box = cases()[page], os.path.abspath(f"{out}/fix-{page}")
    repo = f"{box}/repo"
    if not os.path.exists(f"{box}/grade.json"):
        print(f"agent_case.py: {box}/grade.json is missing: the grader has not run", file=sys.stderr)
        return 2
    grade = json.loads(read(f"{box}/grade.json"))
    said, path = {f["key"]: f for f in grade["faults"]}, page_path(page, repo)
    after = read(f"{repo}/{path}")
    if not os.path.exists(f"{box}/after.md") or after != read(f"{box}/after.md"):
        print("agent_case.py: after.md is not the page that the checkout holds, so the grade is about another text", file=sys.stderr)
        return 2
    shutil.copy(f"{box}/after.md", f"{box}/with_skill/outputs/after.md")  # for the viewer; the grader's path does not say "skill"
    texts, rows = expectations(case), []
    for fault, text in zip(case["must_be_gone"], texts):
        g = said.get(fault["key"])
        rows.append({"text": text, "passed": bool(g and g["gone"] is True), "evidence": g["evidence"] if g else "The grader gave no verdict"})
    new = [n for n in grade["new_faults"] if n["severity"] in BAD]
    rows.append({"text": texts[-2], "passed": not new, "evidence": "; ".join(f"{n['severity']} {n['section']}: {n['problem']}" for n in new) or "None reported"})
    check = run("python3", f"{SKILL}/scripts/page_check.py", page, cwd=repo)
    same = solves(after) == solves(read(f"{box}/before.md"))
    lines = [l for l in check.stdout.split("\n") if re.match(r"\w+ +(ok|FAIL|none):", l)]
    rows.append({"text": texts[-1], "passed": check.returncode == 0 and same, "evidence": "; ".join(lines)[:900] + ("" if same else "; solves changed")})
    quotes = run("python3", os.path.join(HERE, "check_quotes.py"), page, "--root", repo)
    ok = sum(r["passed"] for r in rows)
    result = {"expectations": rows, "summary": {"passed": ok, "failed": len(rows) - ok, "total": len(rows), "pass_rate": round(ok / len(rows), 2)},
              "changed_files": must("git", "status", "--short", "--untracked-files=all", cwd=repo).split("\n")[:-1], "quote_check": quotes.stdout.strip()}
    write(f"{box}/with_skill/grading.json", json.dumps(result, indent=1, ensure_ascii=False))
    for r in rows:
        print(f"{'pass' if r['passed'] else 'FAIL'}  {r['text'][:100]}\n      {r['evidence'][:300]}")
    print(f"{ok} of {len(rows)}: {'PASS' if ok == len(rows) else 'FAIL'}\nfiles changed: {', '.join(l[3:] for l in result['changed_files'])}\n{result['quote_check']}")
    return 0 if ok == len(rows) else 1


def triggers(out):
    plug = os.path.abspath(f"{out}/plugin")
    if os.path.exists(plug):
        raise SystemExit(f"agent_case.py: {plug} exists. Move it away, or give another --out")
    shutil.copytree(".claude/.claude-plugin", f"{plug}/.claude-plugin")
    shutil.copytree(".claude/skills", f"{plug}/skills", ignore=shutil.ignore_patterns("evals", "__pycache__", "node_modules"))
    for n, t in enumerate(json.loads(read(os.path.join(HERE, "triggers.json"))), 1):
        yes = t["should_trigger"]
        name = f"trigger-{'yes' if yes else 'no'}-{n:02d}" + ("" if yes else f"-{t['belongs_to']}")
        grader = {"name": "skill-used" if yes else "skill-not-used", "type": "tool_used", "tool": "Skill",
                  "input_match": '"skill"\\s*:\\s*"(?:atlas:)?kb-pattern-blocks"', "min": 1 if yes else 0}
        if not yes:
            grader["max"] = 0
        # JSON is YAML, so no quote or colon in a request needs care.
        write(f"{plug}/evals/{name}/case.yaml", json.dumps({
            "schema_version": "1.0", "name": name, "tags": ["trigger"], "runs": 3,
            "execution": {"max_turns": 4, "allowed_tools": ["Read", "Glob", "Grep", "Skill"], "prompt": t["query"]},
            "graders": [grader]}, indent=1, ensure_ascii=False) + "\n")
    print(f"claude plugin eval {plug} --model sonnet --ablation none --trust-plugin --no-publish --concurrency 4 --output-dir {out}/triggers --json {out}/triggers/result.json")
    return 0


def main(argv):
    out = "tmp/evals/pattern"
    if "--out" in argv[:-1]:
        i = argv.index("--out")
        out = argv[i + 1]
        del argv[i:i + 2]
    if argv == ["triggers"]:
        return triggers(out)
    if len(argv) == 2 and argv[0] in ("prepare", "score") and argv[1] in cases():
        return (prepare if argv[0] == "prepare" else score)(argv[1], out)
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
