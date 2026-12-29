# Content review of every non-case-study page, then a fix round

## Context

The Atlas has 407 pages outside `docs/designs/`: 255 patterns, 45 hazards, 51 themes, 36
principles, 10 capabilities, 10 comparisons. The owner wants each one judged as **something a
reader can take value from fast**: easy to understand, plain English, current and well-known
examples and references, a diagram that shows how it works, the modern tech that uses it, and
tags and connections that make the page retrieve well once embedded in the RAG.

What a 19-page hand sample, mechanical counts and a hand transformation of six pages show:

- **The main fault is a point said in three or four blocks.** `genai-scale` describes each of
  seven levers in explain, tradespace, tour and decide; `dry` tells one story three times.
- **No real-world reference outside patterns.** Hazards and principles have no block for a
  known incident, paper or product. 0 of 45 hazards cite a year.
- **The AI-era pages are the least concrete**, and some dated tech is unflagged
  (`microservices`: Ribbon, Hystrix, Eureka).
- **Long sentences.** Share over 30 words: capabilities 24%, principles 16%, themes 14%,
  hazards 14%, patterns 11%, comparisons 8%.
- **Thin connections.** Prose mentions that never became typed edges; 91 pages with only 2
  tags; clear missing pairs (monostate ↔ static-cling, message-brokers ↔ idempotency).
- **Real faults.** A con filed as a pro, a matrix with 4 columns for 6 contenders, a sketch bug.
- **Not faults** (the review must not raise them): TypeScript sketches are contract; a pattern
  with no "Implemented by" edge has a recorded verdict in `docs/data/stack.json`; product names
  are banned by rule in a capability's `description` and `capabilities` blocks.
- **A plan that only adds makes pages worse.** So this plan cuts as well as adds, measures
  page length, and guards every cut with a fact gate.

This branch is 73 commits behind local `main`. On `main` every non-theme page already has
scenario `examples` and `usecases` blocks, and the RAG system lives there. The review runs on
`main`'s pages.

The twelve amendments in
`/Users/oleksandrderechei/git/software-design-atlas/.claude/worktrees/local-config-worktrees-36de9b/plans/content-review-amendments.md`
(A1–A12, uncommitted) are folded in below. Step 1 copies that note into
`tmp/content-review/`, because the rubric takes its "one job per block" table (A2) verbatim.

## Changes since approval (2026-11-13, after the pilot)

- **Scale.** The rubric uses the case-study round's later scale: 5 clean, 4 LOW only,
  3 MEDIUM, 2 HIGH, 1 CRITICAL or absent. The scale written under "The rubric" below was the
  first draft; that round found it put almost every page at 4.
- **Said-twice thresholds are frozen.** A shared run of six words counts (right in 80% of
  judged pairs). Vocabulary overlap alone (right in 41%) is a hint for the lane and does not
  count toward the size budget.
- **One Opus lane stays.** Merged and split Opus lanes each found 3 high faults the other
  missed, so one pass sees about four in five. The fix round's Opus pass re-reads each page.
- **The first-screen test runs inside the Lane R pipeline:** a small agent answers from the
  top two blocks, and Lane R grades the answers after reading the page. About 400 small calls
  in place of 814.
- **Waves are about 40 lane runs**, 38 waves in `plans/content-review/waves.json`, with a
  commit after every fifth wave.
- **The amendments note no longer exists as a file.** Its content is here and in
  `plans/content-review/rubric.md`.
- **Status and resume:** `plans/content-review/README.md` and `plans/content-review/KICKOFF.md`.

## Owner decisions (taken)

- **Round:** review all 407 pages, write the fix spec, **pause once** for approval, then fix
  everything. **Content first, RAG updates after.**
- **Depth:** a pilot freezes the rubric, then **two lanes on every page**, patterns included
  (the lighter pass in A12 is declined).
- **Web:** lanes stay offline; the blind refute pass checks HIGH and CRITICAL currency and
  product claims on the web with generic queries and returns the URL.
- **References, by kind (block id stays `wild` everywhere):**
  - Pattern and hazard: heading **"In production"**.
  - Principle: heading **"Sources and cases"**.
  - Theme: no hand-written block. `make gen` prints a **"Runs as"** line under each tour stage
    from the member pattern's "Implemented by" edges and `wild` names. A stage with no product
    is fixed on the member page.
  - The pattern block that has the heading "In production" today (knobs, signals, failures,
    checklist; block id `production`) is re-headed **"Operating it"** (name open to change at
    approval).
- **Tech stack:** no new block. Refresh `wild` with current named products and add
  "Implemented by" edges.
- **Commits:** fast-forward this branch to `main`, then local commits per area after gates
  pass, exact paths. Nothing pushed, no PR.
- Fable 5.2 (this session) orchestrates and judges; Opus and Sonnet lanes do the reading and
  writing. Subagents do not show in the sidebar; progress is under `/workflows`.

## The rubric

Eight dimensions scored by lanes, one by the judge. Severity ladder, evidence rules and JSON
shape are reused from the case-study round's frozen rubric
(`.claude/worktrees/retrieval-quality-rag-eval-c33859/tmp/case-study-review/rubric.md`).

| # | Dimension | Lane |
|---|---|---|
| A | Accuracy: facts, mechanism, blocks that agree, sketch correct | S · Opus |
| X | Examples and references: real, well-known, current in November 2026 | S · Opus |
| G | Diagram shows how it works (one question, ≤9 nodes, labelled edges) | S · Opus |
| T | Modern tech: named products, sound "Implemented by" edge or `stack.json` verdict | S · Opus |
| V | Value: the first screen says what it is, when to use it, what it costs | R · Sonnet |
| L | English: plain, short, each point said once | R · Sonnet |
| C | Connections: tags, verbs, notes, missing edges | R · Sonnet |
| R | Retrieval: `solves`, aliases and description match how a person asks; each chunk stands alone | R · Sonnet |
| K | Could a reader apply this page in five minutes | Fable |

**Scale:** 4 only LOW or MEDIUM · 3 one HIGH · 2 two HIGH or one CRITICAL · 1 absent or wrong
at the core. **5 is a gate result, not "no findings"** (A-note "What 5 means"). Every kind:

- no open CRITICAL or HIGH, and the fact gate is clean;
- the first-screen test passes 3 of 3;
- no sentence pair flagged as said twice, and the page is inside its size budget;
- every product and currency claim has a source-ledger row with a URL and a checked date.

| Kind | A page scores 5 when, in addition |
|---|---|
| Pattern | `wild` has 3–5 one-line items, none end-of-life without a status note; every number and parameter name lives in `production`; an "Implemented by" edge or a checked `stack.json` verdict |
| Hazard | 2 or 3 dated references; a `causes` figure; every move in `mitigation` has an edge to its pattern |
| Theme | each lever described once; every tour stage names a product; `decide` rows agree with the members; a figure, or a recorded reason for none |
| Principle | the source carries its year; one place tooling enforces it and one published pushback are named; the example is told once |
| Capability | no product name in `description` or `capabilities`; every mapping cell checked; each closing debt in `choosing` is one line with a link |
| Comparison | matrix columns equal contenders; licence and owner checked; the matrix reads at 375 px |

A page that misses 5 stays listed with the reason. Fix order is ranked by weighted finding
counts and the card, not by score.

**What Lane S checks, per kind:**

| Kind | A | X | G | T |
|---|---|---|---|---|
| pattern | mechanism, figure vs prose, sketch, pro/con polarity, knobs | examples; `wild` items real and current | `structure` figure | `wild` names product and feature; edge or verdict |
| hazard | causal chain; mitigation removes the cause | examples; named incident or paper is `contractGap` | `causes` figure | each mitigation reaches a pattern with `wild`, else `na` |
| theme | tradespace axes; `decide` agrees with members | references are `contractGap` | figure, or "would it show what `decide` cannot" | share of tour members with tech |
| principle | canonical statement and attribution; sketch; overreach | examples; source is `contractGap` | `na` + "would help" | mostly `na` |
| capability | every mapping cell real, current, in the right row | examples | `na` + "would help" | mapping current |
| comparison | licence, owner, managed claims; matrix columns | examples; current contenders present | `na` + "would help" | contender set current |

**One job per block (A2).** The amendments note's table for all six kinds goes into the rubric.
A sentence that does another block's job is moved there or cut; the lane names the block that
keeps a repeated point.

**Shape per kind (A1):**

| Kind | Adds | Cuts | Words |
|---|---|---|---|
| Pattern | nothing; `wild` items swapped one for one | `wild` items to one line; long sentences | no growth |
| Hazard | `wild`: 2 or 3 incidents, papers or shipped fixes | the definition said twice | budget |
| Theme | generated "Runs as" per tour stage; a figure only where it shows what `decide` cannot | levers described more than once | no growth |
| Principle | year on the source; `wild`: one enforcement, one pushback | the example retold | budget |
| Capability | nothing; mapping cells checked | closing prose to one-line pointers | falls |
| Comparison | missing matrix columns | explain text that repeats choosing | budget |

**Evidence rules:** quote or drop (8–40 words, verbatim); absence needs proof; a currency claim
from lane memory is capped at medium confidence and goes to the refute pass; at most 12
findings; fix in at most 40 words, never replacement prose. Each finding carries a closed
`class` (about 20 values, among them `said-twice`, `over-budget`, `fact-dropped`,
`long-sentence`, `dated-tech`, `no-real-reference`, `block-contradiction`, `sketch-bug`,
`coy-vendor`), so the fix spec is generated from classes.

**Lane R also returns structured proposals** (`edges`, `tags`, `aliases`, `solves`). A second
gate checks them: ids exist, the verb is legal for the kinds, the edge is absent, the tag is in
`docs/data/tags.json` and keeps 2–5 with a topic first.

## The run

One inline Workflow script, reused per wave with page ids as `args` (load the
`workflow-authoring` skill first). Nothing is committed under `.claude/`: the `harness-routes`
gate fails a harness file that names `tmp/`.

1. **Base.** `git merge --ff-only main`; record the SHA; `node scripts/kb.mjs ls --kind <k>`
   must print 255, 45, 51, 36, 10, 10. Copy the amendments note into `tmp/content-review/`.
2. **Mechanical card** (`tmp/content-review/card.mjs`, no agents). From `kb.mjs record --all`
   and `kb.mjs graph`, per page:
   - **said-twice pairs (A3):** every sentence in a hand-written block against every sentence
     in the page's other blocks (generated blocks skipped); a pair is flagged on a shared run
     of 6 words or 60% of content words; the share of words inside pairs;
   - **words and budget (A4):** `budget = words now − half the words in flagged pairs +
     allowance` (pattern, capability, theme 0; hazard 75; principle 50; comparison 8 × rows ×
     missing matrix columns);
   - long sentences per block, tags, relations by verb, prose mentions without an edge, figure
     presence and node count, `wild` items, years cited, a dated-tech watchlist;
   - at most 15 **candidate edges** (mentions without edges, tour co-members, three shared
     neighbours, title or alias hits, top `find` hits for the page's own description);
   - source-ledger rows that are due (A11).
   
   The card is pasted into lane prompts. It carries nothing from
   `docs/data/search-oracle.json` (blind-set rule).
3. **Pilot: 32 pages (A9).** The 18 hand-sampled pages (circuit-breaker, change-data-capture,
   dead-letter-channel, observer, context-engineering, monostate; cache-stampede,
   metastable-failure, boat-anchor; resilience, genai-scale, health-modeling; dry,
   partition-around-limits; messaging, regions; message-brokers, workflow-orchestrators), 2 the
   card ranks cleanest, and 2 random pages per kind from a seeded shuffle of `kb.mjs ls`.
   - Each page runs Lane S merged, Lane S split in two (A alone; X+G+T) and Lane R: 128 runs.
   - **Pass lines:** known faults (re-checked on `main` first) are re-found; merged S loses no
     CRITICAL or HIGH that split S found; the said-twice measure finds the five cases in the
     amendments note, with false positives counted on the two clean pages.
   - Then freeze: rubric, one quoted exemplar per severity, the said-twice threshold, the
     allowances (changed at most once).
   - **Dry-run fix:** one page per kind fixed in full into `tmp/content-review/dryrun/`,
     uncommitted, with words, budget and the dropped ledger.
4. **Main waves: 375 pages, 750 lane runs**, about 10 at a time, one wave per area (27 areas).
   Small kinds first, then patterns by band. Each lane reads its page in one call,
   `node scripts/kb.mjs get <id> --diagrams`, never opens `docs/**.md`, writes JSON to
   `tmp/content-review/raw/<lane>/<id>.json`, and returns only `{id, lane, scores, counts, path}`.
5. **First-screen test (A8), every page.** One Sonnet agent sees only title, essence,
   `description` and `explain` and answers: what is it, when would you use or suspect it, what
   does it cost. A second grades the answers against the full page. V is 5 only at 3 of 3.
6. **Sentinels.** circuit-breaker, cache-stampede and resilience rerun blind in every wave; a
   move of more than 1 on any dimension pauses the wave.
7. **Mechanical gate** (`check.mjs`, adapted from the case-study round): schema valid, each
   quote a substring of the block, each anchor stamped `id#element@fingerprint` from
   `kb.mjs record`, proposals legal. Failures are dropped and counted.
8. **Edge adjudication.** An edge proposed from both endpoints with the same verb is accepted
   mechanically; the rest go to one Opus adjudicator per area.
9. **Refute pass (Opus, blind).** One agent per page with CRITICAL or HIGH findings: claim,
   quote and anchor only; returns CONFIRMED, PLAUSIBLE or REJECTED. Web search for product and
   currency claims, URL required, written to the source ledger; a CRITICAL product claim with
   no source is capped at HIGH and filed `needs-source`.
10. **Cross-page checks** (script): the same product described two ways, dated tech by page,
    capability mapping against pattern `wild`, tag spread and unused tags.
11. **Judge (Fable).** Reads per-area digests, every CRITICAL, one HIGH in five, every score of
    1 or 5. Accepts a finding that passed the gate, cites a rule or dimension and was not
    REJECTED. The first-screen result feeds V and K.
12. **Checkpoint.** Commit the files under `plans/` in one local commit. Show the owner the
    scorecard, the fix spec and the **six dry-run pages before and after**. Stop for approval.

A lane that fails three times lists its page as `unreviewed`, never a silent skip.

## What comes out

- `tmp/content-review/` — rubric, card, raw lane output, gated findings, refute verdicts,
  digests, dry-run pages, `dropped.jsonl` (gitignored).
- `plans/content-review.md` — method, the 407 × 9 scorecard by kind and area, accepted findings
  by class and severity with anchors, cross-page findings, dropped and rejected counts.
- `plans/content-review-baseline.json` — scores and accepted findings as
  `id#element@fingerprint`, with the rubric version.
- `plans/content-review-sources.json` — the source ledger (A11): page, element id, claim, URL,
  date checked. AI-tagged pages are due again after 6 months, the rest after 12. No new gate.
- `plans/content-fix-spec.md` — below.

## The fix spec — outline (runs after approval)

| # | Item | Measure | Baseline → done |
|---|---|---|---|
| 1 | Contract: `wild` on hazards and principles; headings per kind; "Runs as" generated on theme tours; block jobs into the page rules | `make validate`; themes with a "Runs as" line | green; 0 → 51 |
| 2 | Accuracy, CRITICAL and HIGH | open accepted findings | review count → 0 |
| 3 | `wild` items, format "name, year or status, one clause, 25 words at most": patterns swapped one for one; hazards 2–3; principles one enforcement and one pushback; every new item web-checked into the source ledger | pages at their kind's item count | review count → 336 |
| 4 | Tech edges: `implements` candidates from `wild` names against mapping rows and contenders; re-check the 71 `stack.json` verdicts | patterns with an edge or a checked verdict | review count → 255 |
| 5 | Connections: adjudicated edges; tags to 3 or more where the vocabulary fits | accepted proposals open | review count → 0 |
| 6 | Diagrams (A7): fix misleading ones; add a figure only where it shows what the table cannot, else record `na` with the reason (21 themes, 9 hazards judged) | pages with a figure or a recorded reason | review count → all |
| 7 | Said-twice cuts and the language pass, after items 2–6 | said-twice pairs; words against budget; long-sentence share | → 0; inside budget; under 8% |
| 8 | **RAG updates, last:** `solves`, aliases and descriptions per band, synonyms, reindex, eval | oracle sets on keyword and both embedders | no set loses; floors only rise |
| 9 | Re-score: card deltas on 407 pages; first-screen test rerun; `site-audit` at 375 px on the ten comparisons (A10); blind re-score of every page that had a CRITICAL or HIGH plus 25% of the rest | pages at 5, with reasons for the rest | reported |

**Item 1 touches:** `docs/data/content-model.json`, `docs/data/glossary.json`,
`docs/reference/page-rules.md` (block jobs, A2), `.claude/rules/markdown-authoring.md`, the
heading lookup the `wild` writer uses under `tools/src/kb/`, the tour generator behind the
`tours-fresh` gate ("Runs as"), `tools/src/lib/fixtures.ts` and the tests that name "In the
wild", skills `kb-pattern-blocks`, `kb-hazard-blocks`, `kb-principle-blocks`,
`kb-theme-blocks`, `kb-edit`, and `.claude/agents/kb-author.md`. One commit, before any page.
If the generator change proves out of scope, the fallback is a hand-written theme block, one
product per stage, five at most.

**How fixes run:**

- **One writer per file, two passes per page.** Pass 1, Opus, one page per agent: accuracy,
  `wild`, examples, diagrams, moves between blocks. Pass 2, Sonnet, three pages per agent:
  said-twice cuts, language, tags and aliases through `kb.mjs set`. Writers reused:
  `kb.mjs set`, `wild`, `production`, `explain`, `examples`, `usecases`.
- **Fact gate: move before cut (A5).** A script compares each page before and after: numbers
  with units, product names (from `docs/data/products.json`), backticked identifiers, linked
  page ids, list item counts per block. Each one missing needs a row in
  `tmp/content-review/dropped.jsonl` with a reason: `moved:<block>`, `wrong`, `dated` or
  `duplicate`. A missing fact with no row fails the wave. The Opus review reads the ledger.
- **A page over its budget fails its wave** (A4).
- **Agents never** run `kb.mjs link`, `make`, `--reindex` or `git commit`.
- **The orchestrator serialises** between waves: the `kb.mjs link` loop for adjudicated edges,
  `docs/data/learning-paths.json`, `docs/data/search-synonyms.json`, `docs/data/stack.json`.
- **Per area:** `make gen`, `make validate-changed`, fact gate, keyword eval, then one commit
  (the hook runs every gate, about 6 minutes).
- **Blind-set discipline (item 8):** no `solves` or synonym edit targets a blind oracle case;
  each band is its own commit so it can be reverted; kept only if no set loses on
  `tools/src/rag/eval.ts --lane keyword` and on `make rag-eval` with both embedders. Per-set
  counts are logged per wave, because prose edits move results too.

**Proposed in the spec for the owner's call, not assumed:** hazards as tour stages or
theme-to-hazard edges; splitting a comparison matrix that does not read at 375 px into "run it
yourself" and "rent it" (A10); the stale counts found in four block skills.

## Verification

- **The review is trustworthy if:** the pilot meets its three pass lines; sentinels hold in
  every wave; no finding survives without a matching quote and a resolving anchor; every
  CRITICAL and HIGH passed the refute pass; the judge's spot re-reads are recorded.
- **Coverage:** the scorecard has 407 rows; `jq` parses the baseline and its ids match
  `kb.mjs ls`; `unreviewed` is empty or listed.
- **Repo stays green after the review:** `git status` shows only the new files under `plans/`;
  `make gate G=check-vocabulary` passes on them.
- **After each fix wave:** `make gen && make validate-changed` green; fact gate clean; every
  page inside budget; keyword eval at or above floors; `kb.mjs resolve` over the baseline
  citations shows which anchors changed.
- **At the end:** `make validate`, `make site-build`, `make rag-eval` on both embedders, and
  the re-score table beside the baseline.

## Size and risks

| Phase | Agents | Tokens (rough) |
|---|---|---|
| Review: pilot 128, main 750, first-screen 814 small calls, sentinels 40, refute about 280, adjudicators 25, dry-run 6 | about 2,050 | about 115M input, mostly cache reads; 6M output |
| Fix: pass 1 about 400, pass 2 about 140, web checks about 100, ledger reviews 27 | about 670 | about 80M input; 5M output |
| Re-score, with the first-screen rerun | about 1,300 | about 50M input; 3M output |

- **Another session is reviewing the case studies** and will also change `content-model.json`,
  `relations.json` and golden files. Rebase on `main` before each fix wave; land the contract
  commit when that session is idle.
- **The embedding server** (`localhost:11434`, an SSH tunnel) may be down. Content waves need
  only the keyword lane; the hybrid eval runs in item 8.
- **A past batch fix regressed 37 items on 32 pages.** Hence the fact gate and the budget.
- **Thresholds are starting values.** The said-twice threshold and the allowances are tested
  in the pilot and frozen once.

## If the budget must shrink — cut in this order

The split-lane half of the pilot · sentinel reruns after wave 5 · refute for HIGH findings on
language · the 25% re-score sample (keep the CRITICAL and HIGH pages).
