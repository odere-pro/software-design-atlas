# Case-study fix spec

**Status: items 1, 5, 6 and 7 done by the pipeline's own measure; the re-score did not confirm it
(2026-11-24).** All 40 design pages are rewritten to this shape, on local main, nothing pushed.
The baseline is [case-study-review-baseline.json](case-study-review-baseline.json) (rubric v1,
design pages as of `2bfa3e0`). See [Results](#results) for what each item reached and what is
left.

Revision 2 replaces the first draft's "add two blocks" plan after the owner restated the goal.

## The goal

**A case study teaches how to build a system by walking the process a developer goes through
every time: understand the problem, set the requirements, reason about them, write the
high-level spec, choose the stack, plan the build.** At the end of that walk the reader holds
a blueprint.

Two readers, one page:

- **A human** learns the process and the reasoning, in plain compact English.
- **An agent** can use the page as a blueprint for this system, and as a worked example of
  the process for a new one.

The stack is concrete: **AWS first, plus one well-known open technology** per component.
Every case study should score 5.

## A case study is one run of the design process

The repo already has this process: the `sys-design` skill runs it in ten phases. A case study
is that run, written down. The blocks follow the phases; the pages stop before the last ones.

| Step the developer takes | sys-design phase | Block | State today |
|---|---|---|---|
| Understand the problem | Frame | `description`, `explain` | strong on every page |
| Set the requirements | Grill | `requirements` | good; 6 pages have unnumbered NFRs |
| Size it | Size | `sizing` | 36 wrong sums or inputs on 26 pages |
| Model the data | Entities | `entities` | good |
| Define the API | API | `interface` | good; sometimes disagrees with the deep dives |
| Write the high-level spec | High-level design | `architecture` | trace on 5 of 40 pages |
| Reason through the hard parts | Zoom-ups, Critique | `deepdives` | the reasoning is here, and so are most contradictions |
| **Choose the stack** | Stack map | **missing** | product names are banned in two blocks |
| **Plan the build** | — | **missing** | one page of 40 shows a first version |
| **Price and run it** | — | **missing** | no cost figure, no team, on any page |
| Accept the limits | — | `tradeoffs` | good |
| Study aids | — | `examples`, `usecases`, `levels` | retell the same decisions, sometimes wrongly |

So the genre stays. Three steps of the process are missing, and the steps that exist are not
held to the truth.

## What went wrong

1. **The process stops before the stack.** The contract ends at the reasoning and bans
   product names, so the reader never sees what to build with, in what order, at what cost.
2. **Pages are written block by block.** Each block has its own skill and its own passes, and
   the same decision is retold in five to seven blocks. Every retelling can drift; that is the
   largest class of serious faults.
3. **The checks cover shape, not truth.** No gate recomputes a sum, checks that blocks agree,
   or checks that each requirement has a mechanism. Earlier improvement rounds capped edits at
   8 a page and dropped findings that needed a source.
4. **Numbers have no anchor.** No shared capacity table; sizing inputs without a source.
5. **Pages only grow.** Each round added a block; only `description` has a length cap.
6. **No page was ever built from.** A fault that fails on day one survives in prose.
7. **The review's 5 meant "no findings", not "a reader can build from this"**, and the scale
   saturated at 4.

## What 5 means — rubric v2

A page scores 5 on a dimension only when the line below holds. 4 means only low findings;
3 means any medium finding; 2 and 1 as in v1.

| | Dimension | 5 means |
|---|---|---|
| U | Problem | The lead says in one sentence what is built and what makes it hard |
| L | English | No sentence over 35 words; no fact told twice; no idiom; inside the length budget |
| R | Requirements | Every FR is testable; every NFR has a number; none names a solution |
| D | Accuracy | No finding above low survives the refute pass; every sum is recomputed by a gate; capacity figures come from the shared table |
| P | Solves the problem | Every requirement is cited by a component or a decision, and every component by a requirement |
| S | Simplicity | Step 1 of the build order is the smallest design that meets the FRs; every later part has a figure that triggers it |
| E | Evolution | A build order from the first version to the final design, each step with what breaks and what is added |
| T | Stack | Every component names an AWS service and one well-known open alternative, with the reason; every name is in `docs/data/products.json` |
| C | Cost | A monthly figure at the stated load, computed from the sizing rows and a dated AWS price file |
| M | Build and run | People and weeks to build step 1, people to run it, the alarms, the three failures that page someone |
| K | Usable | Passes the **build test** and the **follow test** |

- **Build test (the agent reader).** Two agents, each given the page alone, write the
  component list, the stack, the data model, the API and the build order, and list every
  decision the page left open. Pass: the two builds agree and neither lists an open decision.
- **Follow test (the human reader).** One agent, given the page alone, answers for each
  component: which requirement forces it, what was rejected and why, what breaks without it.
  Pass: every answer is on the page, and a second agent confirms it against the text.

## Decisions for the owner

1. **Two new blocks, as chosen before**, now placed by the process: `build`, "Build it"
   (stack, cost, team and upkeep), after `deepdives`; `growth`, "How it grows" (the build
   order), after `build`. Optional until every page has them, then required.
2. **Stack rule.** AWS service first, one well-known open alternative, the reason in one line.
   Names appear only in `build`; sizing, architecture and deep dives stay at capabilities, so
   the reasoning holds for any vendor.
3. **One statement per fact.** A decision, a figure or an example lives in one block; any
   other block that needs it points to it. `examples`, `usecases` and `levels` stay as study
   aids but may not restate a figure or contradict a decision.
4. **A length budget.** Proposed: 20,000 characters of CLI text for the whole page (median
   today 21,281, largest 104,749), with the new blocks inside it.
5. **Cost is computed, not typed.** A dated price file and the sizing rows give the figure.
6. **In-process designs** (parking-lot, elevator, connect-four, amazon-locker and the like):
   the stack is the language and libraries, cost reads "nothing to run".
7. **Tradeoffs headings:** "What it buys / What it gives up" on all pages (4 differ today).
8. **The persona pair:** retire v1, keep v2 under the plain id.

## Items, in order

Items 1 and 2 can start at once. Items 3 and 4 are tooling and can run beside them. Nothing
is rewritten across the fleet until the pilot in item 5 reaches 5.

### 1. Fix the four critical findings

| Page | Fault | The fix decides |
|---|---|---|
| gopuff | The hold sweeper frees a confirmed order's units after two hours | What the sweeper does to the owning order, or move the hold before the confirm |
| file-system | Two parent locks do not freeze the ancestors the cycle check walks | A tree-wide lock for moves between folders, or locking the ancestor path |
| online-auction | `end_date > now()` runs when a queued bid is judged | Judge against the arrival time stamped at ingest |
| persona-identification-v2 | One per-region key behind the email hash, destroyed on erasure | A per-person key, or a tombstone that keeps duplicate detection |

- **Measure:** critical findings open. **Baseline:** 4. **Done:** 0, each fix confirmed by a
  fresh refute agent shown only the page.
- **Lanes:** Opus plans the fix, Sonnet (`kb-author`) writes it, Fable judges the diff.

### 2. Shared data the pages will stand on

- **`docs/data/capacity.json`** — for each anchor (relational primary writes/s, connections
  per host, cache node operations/s, log partition throughput, peak factors) a **comfort
  line**, a **ceiling**, the unit, the assumption and a source URL. Today one primary is
  "untroubled below ~100 writes/s" on two pages and good for "~10k writes/s" on four.
- **`docs/data/prices.json`** — the AWS list prices the cost figures use, each with its date
  and URL. One script refreshes it; pages never type a price.
- **Stack mapping** — check `docs/data/stack.json` and `docs/data/products.json` cover every
  component the 40 boards use; add what is missing.
- **Measure:** capacity anchors with a sourced comfort line and ceiling; board components with
  an AWS mapping. **Baseline:** 0; unknown. **Done:** every anchor the pages use; 100%.
- **Lanes:** Opus with web search gathers and sources; Sonnet checks each URL says what is
  claimed; Fable judges.

### 3. The contract: the page is the whole process

Model: the two commits that added `examples` and `usecases` (`e28f45d`, `ab767a5`).

- **`build` — "Build it".** Three groups, at most 300 words. **Stack:** one row per component
  on the board — AWS service, open alternative, why, sized at. **Cost:** the monthly figure
  with its three largest drivers, computed from the sizing rows and `prices.json`, dated.
  **Team and upkeep:** people and weeks to build step 1, people to run it, alarms, the three
  failures that page someone.
- **`growth` — "How it grows".** Three to five steps, at most 250 words. Step 1 is the
  smallest design that meets the FRs at the stated load. Each later step: what breaks (the
  figure), what is added, what it costs. The last step is the board in `architecture`.
- **Facts the gates can check**, as section facts or suffixes, never as prose only:
  a sizing row carries its formula; a component, a decision and a build step each cite the
  requirement ids they serve; a stack row cites a product id.
- **New gate checks:** every sizing formula recomputes to its stated value; no requirement
  without a citation and no component without a requirement; every capacity figure and price
  resolves to the data files; every product resolves; the page is inside the length budget;
  a sentence-length ceiling per page that only falls.
- **Files:** `docs/data/content-model.json`, `docs/data/glossary.json`,
  `docs/reference/page-rules.md`, `.claude/rules/markdown-authoring.md`;
  `tools/src/gates/check-kb-shape.ts`, two shape modules beside
  `tools/src/lib/examples-shape.ts`, `kb-attrs.ts`, `dialect.md`, `tools/src/kb/validate.ts`,
  `blocks.ts`, `write.ts`, `page.ts`, `render.ts`, `spec.ts`, the kb-record and kb-cli schema
  and golden files; `tools/src/gates/check-docs-style.ts`; `site/src/styles/layout.css`.
- **Skills:** one page-level skill that writes a case study as a whole from a **decision
  ledger** (every decision once, with its id, the requirement it serves and what it rejected),
  with the block skills as its parts; "Done means" lists for the two new blocks; one line in
  `kb-design-sizing` and `kb-design-architecture` sending product names to `build`; the
  `sys-design` skill's delivered document takes the same shape, so a new design and a case
  study read alike.
- **Measure:** new checks registered and green on a fixture page. **Baseline:** 0.
  **Done:** all registered, `make validate` exits 0, each check has a clean and a planted
  fixture.
- **Lanes:** code and harness work in one lane, reviewed with the code-review skill.

### 4. The review as a repeatable eval

- Move the working files from `tmp/case-study-review/` into the repo: the rubric (now v2), the
  lane and refute instructions, the quote gate, the roll-up, and the two workflows, with an
  allow row for the scratch path (the harness-routes gate refuses a committed workflow that
  names `tmp/`).
- Add the build test and the follow test as two more stages.
- **Measure:** one command re-scores one page end to end. **Baseline:** hand-run.
  **Done:** `make` target or workflow that takes page ids and writes the scorecard.

### 5. Pilot: three pages to 5

`chatgpt` (the AI system: 2 high and 4 confirmed faults, recipe score 2.7), `bitly` (the most
worked page, still at D 2), `parking-lot` (in-process). For each page:

1. **Ledger.** Opus reads the page and the baseline findings and writes the decision ledger,
   settling every contradiction (which block is right).
2. **Rewrite.** Opus rewrites the whole page from the ledger: every confirmed finding fixed,
   each fact stated once, the two new blocks written, unforced parts moved to a later build
   step with their trigger, text cut to the budget.
3. **Plain English.** Sonnet splits long sentences, removes idioms and repeats; a second
   Sonnet agent confirms no figure, component or decision changed.
4. **Gates**, then the three review lanes, the refute pass, the build test, the follow test.
5. **Judge.** Fable accepts the page at 5, or sends the open findings back to step 2. At most
   three loops; a page that does not reach 5 is recorded with what blocks it.

- **Measure:** pilot pages at 5 on every dimension. **Baseline:** 0 of 3. **Done:** 3 of 3,
  and the owner has read one of them and agrees it is the target.
- The pilot also fixes the real cost of a page (agents, tokens, loops) before the fleet.

### 6. The persona pair

- Retire `persona-identification` (v1): re-point its 5 unique inbound links, drop the README
  row, remove the page and its structure row.
- Rename v2 to the plain id; drop "(V2)" from the title and the `alternative-to` edge.
- Size the numbers at the stated load (under 100 flows a day); what only 10,000 a day forces
  moves into "How it grows". Then the page goes through item 7 like any other, inside the
  budget.
- **Measure:** pages describing this system; characters. **Baseline:** 2; 104,749.
  **Done:** 1; inside the budget.

### 7. The fleet: 37 pages through the pilot's loop

- Order: the pages with a critical or high finding first (27 pages), by D score, then the rest.
- Waves of 4 pages. After each wave the orchestrator runs `make gen` and `make validate`,
  commits exact paths with no lane running, and writes a checkpoint.
- When every page carries both new blocks, make them required in `content-model.json`.
- **Measure:** pages at 5 on every dimension. **Baseline:** 0 of 40. **Done:** 40 of 40, or
  each miss recorded with its reason.

### 8. Re-score and close

- Rerun the full eval on all pages with fresh agents that never saw the old findings.
- For each baseline finding, check whether its quote is still on the page.
- Write the results below and a new baseline file.

## How the work is run

- **Roles.** Fable 5.2 orchestrates and judges every ledger and every rewritten page. Opus
  writes ledgers and rewrites, gathers stack and price facts, reviews accuracy and recipe, and
  refutes. Sonnet does the plain-English pass, the change check, the English lane, the build
  test and the follow test.
- **Pages are written through `kb.mjs`** and the `kb-author` path. Each agent owns one page.
  Edits to `docs/data/relations.json` run one at a time.
- **`solves` and essences are left alone** unless a finding names them; after any such edit
  run `make gate G=check-search-oracle`. A blind oracle case is never the target of an edit.
- **Size.** The review cost about 85k tokens an agent. A page through the loop is about 10
  agents on the first pass and about 5 for each repeat: roughly 1M tokens a page, 40M to 50M
  for the fleet. The pilot gives the real figure. Waves of 4 pages are about 40 agents, sized
  to finish inside one usage window, with a checkpoint after each.

## Results

Written 2026-11-24. "At 5" means the pipeline's score closed every gap its own reviewers found.
The fresh re-score (item 8) shows that is not the same as a reviewer finding nothing.

| Item | Measure | Baseline | Result | Date |
|---|---|--:|--:|---|
| 1 | critical findings open | 4 | 0 by the pipeline: gopuff, file-system, online-auction and persona-identification were rewritten and closed in waves 1, 2 and 10 | 2026-11-16, 2026-11-23 |
| 2 | capacity anchors sourced; board components mapped to AWS | 0; – | sourced figures and AWS prices exist as `ref/capacity.md` and `ref/prices.md` in the tooling folder; not yet moved to `docs/data/` | open |
| 3 | new gate checks green | 0 | contract done: `build` and `growth` are required on every design page (KB-019, KB-020, content model, validator), 46 of 46 gates green; truth gates (recomputed sums, requirement citations, product and price resolution) not written | partly, 2026-11-24 |
| 4 | one-command re-score | no | one workflow call, `page-pipeline.js`, re-scores a page; it lives in the gitignored `tmp/case-study-review/`, not in the repo | partly, 2026-11-24 |
| 5 | pilot pages at 5 | 0 of 3 | 3 of 3 by the pipeline (chatgpt, bitly, parking-lot); 9 agents, 1.08M tokens for the fix stage | 2026-11-13 |
| 6 | persona pages; characters | 2; 104,749 | 1; 19,988; v1 retired, v2 took the plain id | 2026-11-23 |
| 7 | pages at 5 | 0 of 40 | 40 of 40 by the pipeline, waves 0 to 10, with no miss left open; a fresh re-score of six of them did not hold (item 8) | 2026-11-23 |
| 8 | high / confirmed-medium findings open; sentences over 35 words | 36 / 91; 537 | full re-score not run. Sample of six pages (bitly, instagram, logging-service, robinhood, design-distributed-cache, dropbox), fresh reviewers: first pass 13 to 31 open gaps each, 46 high. After a fix pass and note alignment, second pass: high gaps 46 to 25, contradictions and findings 22 to 12, all open 135 to 132. L stays 3 and K stays 1 on every page | 2026-11-24 |

### What the results say

- **"0 open gaps" means one reviewer's gaps were closed.** A new reviewer finds new ones at about
  the rate the old ones closed, and the builder questions (kind "blocking") are open-ended: a
  builder can always ask one more thing.
- **The 5-everywhere target is not reachable by more fix rounds alone.** The bar (rubric
  dimensions L and K) or the review method needs a look before more tokens are spent.
- **Left to do:** decide the bar for L and K; optionally fix the 12 high contradictions and
  findings from the second re-score (`tmp/case-study-review/rounds/recheck2/<id>/final.json`);
  the truth gates; move the reference files into `docs/data/`; move the tooling into the repo.
