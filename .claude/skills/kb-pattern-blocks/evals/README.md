# Evals of kb-pattern-blocks

Four parts test four things. Only the first is free. Run each script with `python3` from the repository
root; each one prints its usage with no arguments or a wrong one, and asks for permission in a session.

| Part | It tests | Script and arguments | Cost |
|---|---|---|---|
| 1. Quote check | No fault that a fix removed is back on the six pages | [check_quotes.py](check_quotes.py), with no argument or with page ids | no model, under 1 s |
| 2. Fix case | A writer with only this skill removes the given faults and makes none | [agent_case.py](agent_case.py) with `prepare` and a page id, two agents, then `score` | about 250k tokens and 10 minutes on Opus; all six, about 1.5M |
| 3. Trigger cases | The skill loads for its own requests and stays out of near ones | [agent_case.py](agent_case.py) with `triggers`, then the command that it prints | about $0.09 a run on Sonnet; 16 cases of 3 runs, about $4 |
| 4. What a fix must not do | The eight MEDIUM faults that the fixes themselves made | part 1 looks for their text, and the grader of part 2 for new faults | in parts 1 and 2 |

## The files

- [cases.json](cases.json) is the one source of the cases. `cases` holds six pages with their confirmed faults;
  `must_not` holds the eight faults that a fix made, each with the rule that it broke.
- [triggers.json](triggers.json) holds eight requests that must load this skill and eight that belong to
  another one. It has the format of the skill-creator skill, and `belongs_to` names the owner.
- [prompts/writer.md](prompts/writer.md) and [prompts/grader.md](prompts/grader.md) are the whole text that
  each agent of part 2 gets.

## Part 1: the quote check

Run it after every edit of one of the six pages. Exit 0: every quote is gone. Exit 1: one is back, and the
line names it. Exit 2: a case tests nothing, because its quote is not on the page before the fix.

A quote that is gone does not prove that the fault is gone. Other words can say the same thing, and only
part 2 sees that.

## Part 2: one fix case

1. Run `prepare` with a page id. It makes a copy of the repository at `commit_before_fix` with the skill of
   today, in a scratch folder that git ignores. Then it prints the next steps with their paths. The copy has no
   git history, no `evals/` and no worked example of that page, because those hold the answers.
2. Give the text of the printed `writer.md` to a fresh agent, and nothing else.
3. Copy the fixed page to the printed `after.md`.
4. Give the text of the printed `grader.md` to another fresh agent. It is blind: it does not know who
   changed the page, or with what.
5. Run `score` with the same page id. Exit 0 is a pass.

**The pass rule.** A case passes when all three hold:

- each given fault is gone;
- the grader reports no new fault at MEDIUM or above;
- [page_check.py](../scripts/page_check.py) fails nothing in that copy, and `solves` did not change.

The case tests the fix, not the whole page: the score of 4.1 needs two blind readers of the page, and that is
in the log of the loops, which is not in this repository. One run is one
sample. A second run can give another result, so compare two versions of the skill on the same pages.

`score` writes `with_skill/grading.json` in the form that the viewer of the skill-creator skill reads.

## Part 3: the trigger cases

`triggers` writes one case for `claude plugin eval` for each request, into a throwaway copy of the harness,
and prints the command. That command has `--no-publish`, because without it the report goes to claude.ai.
A case that must load the skill passes when the skill is used at least once in 4 turns. The other eight pass
when it is never used; they do not check that the owner loads instead.

## Add a case

- **A page:** add it to `cases` with the commit before its fix and each confirmed fault. Run part 1: exit 2
  means that a quote does not match the old page. Put the page's own words in `match`. When the quote may
  stay because the text round it changed, put the new text in `may_stay_with`.
- **A fault that a fix made:** add it to `must_not` with the rule that it broke.
- **A request:** add it to `triggers.json`. Do not write the skill's name in it.

## Results

| Date | Part | Result |
|---|---|---|
| 2026-12-23 | 1, six pages | 29 given and 8 fix-made faults, all gone. On the pages before the fix, all 29 are found |
| 2026-12-23 | 2, `crdt` only | Pass, 7 of 7: 5 given faults gone, no new fault, page checks green. Writer 163k tokens, grader 89k. The other five pages have not run |
| 2026-12-23 | 3, one request of each kind | 2 of 2 pass, one run each on Sonnet. The other 14 have not run |
