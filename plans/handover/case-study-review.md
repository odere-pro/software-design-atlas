# Case-study review — handover

**State, 2026-11-10: the review round is finished.** Nothing is committed. No page under
`docs/` was edited. Branch `claude/case-study-review-eval-b7ffd9`, main at `2bfa3e0`.

## What exists

- [../case-study-review.md](../case-study-review.md) — the report: method, the scorecard for
  40 pages, cross-page findings, serious findings page by page.
- [../case-study-review-baseline.json](../case-study-review-baseline.json) — scores and all
  1,061 kept findings with their quotes, plus per page: the smallest first version, unforced
  components, products named, requirements with no mechanism, the worst sentences.
- [../case-study-fix-spec.md](../case-study-fix-spec.md) — the fix plan, nine items, proposed.

## What comes next

The owner settles the six decisions at the top of the fix spec, then items 1 to 3 can start;
item 4 (the contract for the two new blocks) can run beside them.

## The review tooling

Working files under `tmp/case-study-review/` in this worktree (gitignored, so they exist only
here):

- `rubric.md` — the lanes' whole instruction, v1, frozen. `refute.md` — the refute pass.
- `raw/<A|B|C>/<id>[.suffix].json` — lane output (suffix `s1`, `s2`: bitly sentinel reruns;
  `front`, `dives`: the halves of persona-identification-v2).
- `check.mjs` — the quote gate; writes `gated/` and `digest/`.
- `refute-prep.mjs` → `refute-in/`; verdicts in `refute/`.
- `judge.json` — the judge's overrides and re-read notes.
- `rollup.mjs` — scores and `out/scorecards.json`, `out/constants.json`; `--baseline <path>`
  writes the baseline. `report.mjs <out.md>` fills `report-head.md` into the report.
- `out/persona-verdict.md` — the v1 versus v2 comparison in full.

To rebuild the report and baseline from what is on disk:

```bash
node tmp/case-study-review/check.mjs
REVIEW_COMMIT=2bfa3e0 REVIEW_DATE=2026-11-10 node tmp/case-study-review/rollup.mjs --baseline plans/case-study-review-baseline.json
node tmp/case-study-review/report.mjs plans/case-study-review.md
```

The two workflow scripts (review lanes, refute pass) live in the session folder of the session
that ran them; their prompts only point agents at `rubric.md` and `refute.md`, so a new session
can rewrite them in a few lines: one agent per `{ id, lane }` on Opus (lanes A, B) or Sonnet
(lane C), each writing `raw/<lane>/<id>.json`; one Opus agent per page for the refute pass.

## Rules the judge applied

- A finding needs a verbatim quote found in the page text, or it is dropped (none were).
- The refuter's severity stands unless the judge overrides it; rejected findings are dropped;
  the same fault raised by two lanes counts once.
- Score = the lane's score, moved only by what the refute pass changed: 2 for a critical, two
  high, or one high plus two half-weight faults; 3 for one high or two half-weight faults.
  A half-weight fault is confirmed but lowered to medium, or serious but only plausible.
- K is the mean of D, P, S, E, T, C, M, never more than one above D.
- The judge re-read all 4 critical findings and 7 high ones against the page; all hold.

## Run notes

- About 165 agents and roughly 14M tokens, about 85k an agent. One wave was stopped by the
  owner at 43 of 77 lanes to save the 5-hour usage limit and resumed later; nothing was lost,
  because each lane writes its file when it ends.
- `make gate` re-ran `npm ci` once after the fast-forward (the install stamp). Run it with no
  agents in flight.
