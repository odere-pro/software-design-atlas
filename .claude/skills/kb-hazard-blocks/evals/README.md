# Evals of kb-hazard-blocks

Does the skill still fix a hazard page, and does a fix still make new faults? Four parts answer that. Only the first is free.

| Part | It tests | Files | Cost |
|---|---|---|---|
| 1. Quote check | A fault of a case is not back on its page | `cases.json`, `check.mjs`, `check.test.mjs` | seconds, no agent |
| 2. Agent case | A writer with only the skill repairs the given faults and makes no new one | `agent/` | about 235k tokens and 6 minutes a case |
| 3. Named checks | A fix does not repeat the faults that fixes made before | `never.json`, used by the grader of part 2 | in part 2 |
| 4. Triggers | A request loads this skill, and a near one loads its own owner | `triggers.json` | one short `claude -p` run for each query and repeat, not measured |

The cost of part 2 is **measured on one case**, `priority-inversion` on 2026-12-23: the writer used 141k tokens in 3.7 minutes, the grader 92k in
2.0. That case passed: 5 of 5 given faults gone, no new one, 9 old ones left that the grader saw in both texts. The three held-out cases then cost
about 0.7M tokens, all nine about 2.1M.

## The cases, and which ones prove something

`cases.json` is the one source. Each case is a page, the commit `before` its fix, and the faults. `fields` in the file explains the rest.

- **Tuned, so contaminated: all six pages of the loops.** The skill was written from their faults. `examples/fixes.md` holds repairs of
  `golden-hammer`, `spaghetti-code`, `extraneous-fetching` and `busy-front-end`. `references/faults.md` holds rules made from
  `big-ball-of-mud` and `noisy-neighbour`. A writer can copy these answers. So a pass shows only that the skill
  still works on known faults. The field `contaminated_by` names the place. `prepare --no-examples` takes `examples/` away, but the rules in `faults.md` stay.
- **Held-out: `priority-inversion`, `hot-key` and `unbounded-queue`.** No example and no rule of the skill quotes them. One limit: the first five
  forms at the end of `faults.md` were written after a wave of 14 pages that had these three in it. A pass here is the result that counts.
- **After you change the skill because of a held-out case, set it to `tuned`** and add another page.

Part 1 uses all nine. The held-out faults came from one reader. A writer tested each one, and a second reader judged it repaired.

## 1. Quote check

```bash
node --test .claude/skills/kb-hazard-blocks/evals/check.test.mjs
```

It is red when a quote with `must_be_gone` is on the page or in a relation note again. It also proves that
the check can go red. It finds each quote at the `before` commit, and it fails a page with one quote put back. For one line a case, for some cases only, or for
pages in another tree, run the script itself. It is not on the allow list, so it asks for permission:

```text
node .claude/skills/kb-hazard-blocks/evals/check.mjs [<id> …] [--dir <folder>] [--before]
```

A quote that is gone does not prove that the fault is gone, because a writer can say the same thing in other words. Part 2 judges that.
Some faults are a gap, and there the quoted text can stay: `quote_may_stay` says why, and `repair_on_page` names words of the repair.
If you reword that repair, change `repair_on_page` too.
The check reads the relation notes from `docs/data/relations.json`, because the block on the page is stale until `make gen` runs.

## 2. Agent case

You need a session that can start two agents, and a scratch folder `<out>` inside this checkout that git ignores. The commands ask for
permission. None of them writes to git: the tree is an export of the `before` commit.

```text
node .claude/skills/kb-hazard-blocks/evals/agent/case.mjs prepare priority-inversion <out>
    → give <out>/work/priority-inversion/writer.md to a new agent, and wait until it is done
node .claude/skills/kb-hazard-blocks/evals/agent/case.mjs blind priority-inversion <out>
    → give <out>/work/priority-inversion/grade/grader.md to another new agent, and wait
node .claude/skills/kb-hazard-blocks/evals/agent/case.mjs score priority-inversion <out>
```

Give each agent one sentence: "Read this file and do what it says", with the path. Say nothing about the page, the fix or the order of the
texts. The agent is a fresh one, not a fork of your session, because a fork knows what you know.

**The writer reads the current skill.** The `before` commit can hold an older one, so `prepare` removes it from the tree and copies in
the skill of this checkout, without `evals/`. The result names a hash of that copy. After a change of the skill, prepare again in a new `<out>`.
The tree has no plans, no review data and no search oracle.

**The grader is blind.** It gets two texts, `T1` and `T2`, in a random order, and is not told that one is a fix. It writes the faults of
each text first, and opens the list of given faults after that. The file `key.json` holds the order, outside the folder of the grader.
The `score` step uses it to work out what is new. One limit: a given fault quotes the old text, so in its second part the grader can guess the order.

**A case passes** when all of these hold:

1. Each given fault with `must_be_gone` is `absent` from the text after the fix. `partly` is a fail.
2. No fault at MEDIUM or above is in the text after the fix only. The named checks count here.
3. `kb.mjs validate` is clean, and so is the `check` command of `scripts/hazard_page.py`.

A fault that both texts have does not fail the case. `old_faults_left` lists it, because it shows what the skill does not find.
Before you act on a new fault, read the page: a grader can be wrong. An entry in `not_seen_before` says that the grader did not see the
given fault in the old text either, so its "absent" proves little.

`score` writes `<out>/iteration-1/<id>/result.json`:

```json
{ "case": "priority-inversion", "set": "held-out", "before": "65a3510", "skill": "<hash>", "examples": true, "passed": false,
  "given": { "gone": 4, "of": 5, "faults": [ { "key": "r1", "before": "present", "after": "absent", "note": "…", "pass": true } ] },
  "not_seen_before": [], "other_given": [],
  "new_faults": [ { "fid": "f3", "severity": "MEDIUM", "check": "which-number", "element": "mitigation-p-2", "quote": "…", "problem": "…" } ],
  "named_checks": { "which-number": ["f3"] }, "old_faults_left": [], "validate": true, "page_check": true, "quotes": "…" }
```

**With the skill-creator skill.** `prepare` and `score` also write `eval_metadata.json` and `with_skill/grading.json` in its layout, so its
`aggregate_benchmark` and its viewer read `<out>/iteration-1`. Save the tokens and the time of the writer from its completion message in
`with_skill/timing.json`, with the keys `total_tokens` and `duration_ms`. Then write the measured cost in the table above.

## 3. What a fix must not do

`never.json` has seven checks. Two are faults that fixes made in the loops. Five are the forms that came back on most pages of the first
wave. Each check has a question and a real example. The example has the old text, what the fix wrote, why that is wrong, and a good repair.

`blind` puts the question, the wrong text and the reason in the brief of the grader. The grader answers each check by name, for both texts.
The brief leaves out the good repair. It also leaves out an example that comes from the page under test. When a new form comes back on several pages, add it here.

## 4. Triggers

`triggers.json` has the format of the skill-creator skill, with one more key: `owner`, the skill that takes the request
([the map](../../../../docs/concepts/skill-routing.md)). Its runner puts a copy of the description in a project and counts how often a query loads
it. The real skill must not be in that project, or it takes the request and the copy scores zero. So make a tree without it, outside this checkout:

```text
node .claude/skills/kb-hazard-blocks/evals/agent/case.mjs triggers <folder outside the checkout>
cd <the folder it prints>
PYTHONPATH=<skill-creator folder> python3 -m scripts.run_eval --verbose --runs-per-query 3 --timeout 90 --eval-set <this folder>/triggers.json --skill-path <this folder>/..
```

The runner counts a load only when it is the first tool call. A session that first reads the page scores as "not loaded". So
look at the run when a query that must load gets a low number. It tells you that a near request stayed out, not which skill took it.
