# Case-study rewrite — handover

**Written 2026-11-10, rewritten 2026-11-24 after waves 0 to 10 and two re-scores.** The
paste-in prompt is [case-study-rewrite-KICKOFF.md](case-study-rewrite-KICKOFF.md). The state
of each page is in [case-study-rewrite-status.md](case-study-rewrite-status.md).

## Goal

Every design case study walks the process a developer goes through: problem, requirements,
sizing, data, API, design, reasoning, **Build it with stack, build order and run cost, How it
grows**. Plain compact English, so a human learns the process and an agent can build from the
page. AWS first, one well-known open technology beside each service. The target was a 5 on
every dimension.

## Where it stands (2026-11-24)

- **All 40 design pages are rewritten** to the new shape and committed on local main, nothing
  pushed. Waves 0 to 10 are done. The `build` and `growth` blocks are now required on every
  design page by the content model and the validator. The persona-identification v2 page
  replaced v1 and took the plain id.
- **Models since 2026-11-23:** Opus for reasoning (review lanes, scoring, verify), Sonnet for
  work (rewrite, fix, note patches), Haiku for search and gate triage.
- **Claim rule:** before launching a wave, commit an "in flight" status line to local main,
  because other sessions commit there too.
- **The tooling is gitignored and per worktree.** Its master copy is the main checkout's
  `tmp/case-study-review/` (`/Users/oleksandrderechei/git/software-design-atlas/tmp/`): the
  briefs, rubric v2, the usability tests, the scripts, the sourced capacity figures and AWS
  prices (`ref/`), rewriter inputs, and every round's output. The pipeline is
  `workflows/page-pipeline.js`. Two note tools sit beside it: `apply-notes.mjs` and
  `high-gaps.mjs`.

## What the re-score showed

Six pages recorded at 5 everywhere (bitly, instagram, logging-service, robinhood,
design-distributed-cache, dropbox) were re-reviewed with fresh agents on 2026-11-23. The scores
did not hold: 13 to 31 open gaps each, 46 of them high. A fix pass closed the high
contradictions and findings. The relationship notes on all 40 pages were then aligned with the
rewritten bodies: 250 notes rewritten, 32 edges dropped where the page rejects the linked idea.

A second fresh re-score on 2026-11-24 found high gaps down from 46 to 25, contradictions and
findings from 22 to 12, and all open gaps from 135 to 132. L (level) stays 3 and K stays 1 on
every page.

**The lesson.** "0 open gaps" means one reviewer's gaps were closed, not that a new reviewer
finds nothing. Each fresh review finds new gaps at about the rate the old ones closed, and
builder questions (kind "blocking") are open-ended. **The 5-everywhere target is not reachable
by more fix rounds alone.** The bar (rubric dimensions L and K) or the review method needs a
look before more tokens are spent.

## What is left

1. **Decide the bar for L and K** (owner). Options: accept 4 as the bar, cap builder questions,
   or change how the review is run. Do this before any more waves or fix rounds.
2. Optional: fix the 12 high contradictions and findings from the second re-score. Each page's
   open gaps are in `tmp/case-study-review/rounds/recheck2/<id>/final.json`.
3. Truth gates: recomputed sums, requirement citations, product and price resolution.
4. Move the reference files (`ref/capacity.md`, `ref/prices.md`) into `docs/data/`.
5. Move the rewrite tooling out of the gitignored `tmp/` into the repo.
6. Fill any Results row of [the fix spec](../case-study-fix-spec.md) that still reads open.

## Set up — before the first wave of a session

A new app session gets its own worktree, cut from `origin/main`, which is far behind local
main, and with no tooling. From that worktree's root:

```bash
git merge --ff-only main
make install
mkdir -p tmp && rsync -a /Users/oleksandrderechei/git/software-design-atlas/tmp/case-study-review/ tmp/case-study-review/
```

Then run every wave from that worktree: the briefs use paths relative to it.

- **Never move the session into another worktree** (`change_directory`), and never leave
  work staged but uncommitted in a worktree whose session is ending. On 2026-11-13 the
  worktree that held this work was reset to a clean detached HEAD and lost 35 staged files;
  they came back only from a dangling tree (kept as `refs/rescue/case-study-rewrite-20261113`).
- **After each wave, copy the tooling back** so the master holds the new rounds:
  `rsync -a tmp/case-study-review/ /Users/oleksandrderechei/git/software-design-atlas/tmp/case-study-review/`

### If a wave is cut off

Every stage writes its files as it ends, so a stopped wave loses only the agents in flight.
Before leaving the worktree, copy each of the wave's pages to
`tmp/case-study-review/parked/<id>.md` and restore the committed page
(`git show HEAD:docs/designs/<id>.md > docs/designs/<id>.md`), then copy the tooling back to
the master. To resume: copy the parked pages into `docs/designs/`, then start each page where
it stopped. `jq '.openGaps|length' tmp/case-study-review/rounds/<wave>/<id>/final.json` gives
the open gaps; the highest `fix<n>/` folder with a `gaps.json` gives the attempt.

| State of the page | Restart |
|---|---|
| no open gap | none: gates, then commit |
| open gaps, a fix attempt cut off | `start: "fix", attempt: <n>` |
| rewritten, review missing or partial | `start: "review"` |
| not rewritten | no `start` |

Run the gates once per commit, not once per wave: `make gen` writes relationship edges onto
other pages, so pages of two waves gated together are committed together.

## The pipeline — one workflow call per wave

`tmp/case-study-review/workflows/page-pipeline.js`. Per page, pages in parallel:

1. **Rewrite** (1 agent) — ledger, then the whole page.
2. **Review once** (6 agents) — lanes A, B, C; two builders; one learner.
3. **Score** (1 agent) — quote gate, blind refute of every finding, roll-up, numbered gap list.
4. **Fix → verify** (2 agents an attempt, at most `maxAttempts`) — close each gap with a small
   edit; a verifier rules on each gap and checks only the changed text.
5. **Wave gates** (1 agent, once) — `make gen`, `make validate`.

It returns one line per page:
`{ id, done, open, nextAttempt, line }` and `gates: { ok, failures }`.
`done: true` means no gap is open, which is a 5 on every dimension.

**Call it like this** (scriptPath is absolute; replace `<W>` with the worktree path):

```
Workflow({ scriptPath: "<W>/tmp/case-study-review/workflows/page-pipeline.js",
           args: { wave: "w1", maxAttempts: 3, gates: true,
                   pages: [ { id: "gopuff" }, { id: "file-system" }, { id: "online-auction" }, { id: "fb-live-comments" } ] } })
```

A page that already has a gap list starts at the fix stage:
`{ id: "chatgpt", start: "fix", attempt: 1 }`; add
`card: "tmp/case-study-review/rounds/<wave>/<id>/r2/out/scorecards.json"` when its last full
review was round 2 (only `parking-lot`).

## The orchestrator's loop — keep the context small

The waves are done; this loop applies if the owner decides on more runs (a re-score, or a fix
round). For each wave:

0. **Claim it:** commit an "in flight" line to the status file on local main first.
1. Call the workflow with that wave's args. End the turn; the result arrives as a
   notification.
2. Append one line per page to
   [case-study-rewrite-status.md](case-study-rewrite-status.md) with a single shell `echo`.
3. **Judge only what is not done.** For a page with `done: false`, read its open gaps and
   nothing more:
   `jq -c '.openGaps[] | [.gid, .kind, .severity, .what[0:140]]' tmp/case-study-review/rounds/<wave>/<id>/final.json`
   - Open gaps are real → queue the page once more at the fix stage
     (`start: "fix"`, `attempt: <nextAttempt>`, same `wave`) alongside the next wave.
   - Still open after that second run → record it as a miss in the status file, with the gap
     ids, and move on.
   - A gap that is a matter of taste → record it as waived, with the reason.
4. **Spot-check one page a wave**, two blocks only:
   `node scripts/kb.mjs get <id> --block build`, then again with `--block growth` (one block
   a call). Is the stack AWS-first and sensible,
   is the cost dated, does step 1 read as the smallest version? If not, say so in the status
   file and queue the page at the fix stage with a hand-written gap appended to its
   `gaps.json`.
5. **Gates red** → start one Sonnet agent (Haiku to triage) with the `failures` text, told to fix the named file
   and rerun the named gate. Do not debug it in the main session.
6. **Checkpoint:** copy the tooling back to the master (Set up, above). When the gates are
   green and no agent is running, commit: `git add` the wave's pages and the status file by
   exact path, a message naming the wave and its pages. The pre-commit hook runs the gate
   suite, about 6 minutes. Then `git rebase main` if main has moved, and
   `git -C /Users/oleksandrderechei/git/software-design-atlas merge --ff-only <this branch>`.
   Never push.

Do not read: the rubric, the briefs, lane output, digests, ledgers, the review report, the fix
spec, or whole pages. They are for the subagents. If something breaks in a script, hand the
error text to one Sonnet agent rather than reading the script.

## What the runs taught

- The fix-and-verify stage closes the gaps its own reviewers found, in one to five attempts.
  It does not show that a new reviewer finds none: see the re-score above.
- Gates the workflow's scores do not see went red again and again: `rag-eval` (a rewrite drops
  wording a blind search case matched; restore the wording, never touch the oracle),
  `tests-vitest` (the block round trip: code backticks or `&nbsp;` in examples or explain
  blocks), the vocabulary gate (a banned word), and the 20,000-character budget.
- A trim to fit the budget can drop a required part (persona-identification lost the open
  alternative beside each AWS service). Spot-check after any trim.
- Two waves at once empty the usage window. Run one wave at a time.

## Size

Measured, wave 0: the fix stage alone costs about 360,000 tokens a page (1.08M tokens for
three pages). Measured roughly, waves 1 and 2 on a Team plan: eight rewrites, seven reviews
and about seven fix attempts took the 5-hour window from 59% to 99% and the week from 88% to
94% in 40 minutes. So a whole page costs about 6% of a 5-hour window and under 1% of a week,
and a wave of four about a quarter of a window. Running two waves at once is what emptied
the window: run one wave at a time and ask the owner for the usage figure before each.
Later waves of four pages took about 5M tokens and 22 to 32 minutes each; a re-score of six
pages took about 3.7M tokens. A stopped wave loses only the agents in flight: every stage writes its files as it
ends, and a page can be restarted at the fix stage from its last gap list.

## Files, for when something must be found

All under `tmp/case-study-review/`:

| File | What it is |
|---|---|
| `rewrite.md`, `fix.md`, `verify.md` | the writer's, fixer's and verifier's whole instructions |
| `rubric-v2.md`, `tests.md`, `refute.md` | the reviewers', builders', learner's and refuter's instructions |
| `blocks.md` | the exact shape of `build` and `growth` |
| `ref/capacity.md`, `ref/prices.md` | sourced capacity figures; AWS list prices as of 2026-11 |
| `rewrite-in/<id>.json` | each page's confirmed findings from the review |
| `ledger/<id>.md` | each rewritten page's decision ledger |
| `rounds/<wave>/<id>/r1/` | the full review; `fix<n>/` each attempt; `final.json` the scores and open gaps |
| `check.mjs`, `refute-prep.mjs`, `rollup.mjs`, `gap-prep.mjs`, `final-score.mjs` | the scripts the agents run |
