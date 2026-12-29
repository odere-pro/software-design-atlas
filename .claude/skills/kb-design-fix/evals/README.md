# Evals of kb-design-fix

| Part | It tests | File | Cost |
|---|---|---|---|
| 1. The script | A right sum is silent, a wrong one is named, and a requirement with no citation is found | `../scripts/test_design_page.py` | one second, no agent |
| 2. Fix cases | A writer with only the skill repairs the given faults and makes no new one | `cases.json` | not measured. The hazard skill used about 235,000 tokens a case, on shorter pages |
| 3. Triggers | A request loads this skill, and a near one loads its own owner | `triggers.json`, in the format of the skill-creator skill, with the owner as one more key | not measured |

**State on 2026-12-26:** part 1 passes. The six `test` pages ran as three rounds of the test, not through this file's steps: the final mean of five pages is 4.16. The two `unseen` pages ran one time: 3.1 before, 3.6 after. The log of those runs is not in this repository. Part 3 has not run.

Four cases are `tuned`: rules and examples of the skill come from them. The six pages of the test are `test`, and rules of December 2026 come from them too.
The two pages that the skill never saw are `unseen`. When a change of the skill comes from an unseen case, that case becomes `tuned`.

How to run a fix case or the triggers: the [hazard evals](../../kb-hazard-blocks/evals/README.md) describe the steps, the blind grader and the trigger runner.
Their runner `agent/case.mjs` works for hazard pages only, so prepare the tree by hand: an export of the commit in `before`, then the skill of today in place of the old one.
