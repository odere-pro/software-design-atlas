# The last 20%: from the 80% review to the 0.2.0 release

Status: written 2026-11-09, before the 80% review; run 2026-11-09 and 2026-11-10 and done.
Steps 1, 3 and 4 landed as written (F8 closed at 643 MB, the three risk controls, the records,
the docs sweep, version 0.2.0 at commit `5425754`, tag `v0.2.0`). Step 2 kept one of its four
changes (the generic synonyms) and rejected three; on `nomic-embed-text` the hybrid lane did not
move, so the bar "three more of the nine misses" was not met by a rule. The optional 2.6 rerun
then measured `qwen3-embedding:8b`: three more hybrid cases, two of them among the nine
(`job-scheduler`, `cache-stampede`) and one from blind-5 (`resource-leak`), nothing lost on any
set, and the owner made it the default embedder on 2026-11-10, released as 0.3.0 (tag `v0.3.0`)
with the nightly kept on `nomic-embed-text` (`plans/retrieval-quality.md`, rows 9 to 11). The owner's two actions, the
tags and the first nightly run, stay deferred by the owner's choice. This plan started when
[completion-0.2.0.md](completion-0.2.0.md) reached its 80% bar and `plans/review-0.2.0.md`
existed. It is self-contained: a session that has read `HANDOVER.md`, this file and the
review report can run it without the earlier conversation.

## What "done" means here

- The review's open findings are closed: no medium or high open, every floor and budget held.
- The hybrid lane holds at least three more of the nine misses it had at 0.1.0, loses nothing
  on any set, and the fifth blind set judged every change.
- Three deferred risk controls are landed: the model digest in the store, append-only blind
  sets, the nightly timed with the chosen embedder.
- Every record says only what is true, the version is 0.2.0 on local `main`, and the owner's
  two actions are listed in the handover as the only thing left.

## Standing rules (unchanged)

Work in the worktree, commit exact paths, the hook judges every commit, ff local `main` at
each step, no PR, no push. A blind case (58 to 157) is never the target of a `solves` or
synonym edit; a change is kept only if no set loses; floors rise to counts minus one. Every
module has a sibling test; coverage floors only rise; code comments carry no history. Fan out
agents for independent pieces; judge every result in the main session. Checkpoint each step
with `make validate`, `make tools-test`, `make site-build`.

## Step 1: close the review

Read `plans/review-0.2.0.md`. For each finding at medium or high: fix, test, re-run the
gate or review command that found it, record the closure in the report's table. For each
breached budget in `docs/data/rag-budgets.json` or floor in `docs/data/rag-floors.json`: fix
the cause (never the ceiling), re-measure with `make rag-bench` or `make rag-eval`, record.
Low findings are fixed when they take under an hour each; the rest are listed in
`plans/backlog.md` with the reason.

## Step 2: the nine misses, judged on blind-5

Baseline to beat (hybrid, core/paraphrase/blind-1..5): 41/16/16/17/18/20/17 with
`nomic-embed-text`, which the bake-off kept as the default (table in `plans/retrieval-quality.md`).
Judge a rule on the nomic store first and confirm on the `qwen3-embedding:4b` and
`embeddinggemma` stores under `tmp/bake/`, so a rule is not tuned to one embedder's errors. Stores for the measurement: `make rag-ready` (default) and the
bake-off stores under `tmp/bake/`.

1. **Re-diagnose after the embedder.** Run `make rag-eval` on all lanes; list which of
   `leader-election`, `claim-check`, `cache-stampede`, `deadlock`, `backpressure` (both lanes
   missed) and `chatty-io`, `god-object`, `thundering-herd`, `job-scheduler` (fusion lost
   them) still miss. Record the list first.
2. **Rescue rule** (`tools/src/rag/hybrid.ts`): an optional `rescue` knob in `Settings`, off
   by default: a page in either lane's top-3 is never below rank N after fusion (try N=3 and
   N=5), and its mirror (the keyword lane's top-3 kept within the fused top-5). `--rescue` on
   `eval.ts`, `KNOBS`, `describe()`, tests in `hybrid.test.ts` and `eval.test.ts`. Measure
   both on all seven sets; keep at most one; the six older sets must hold exactly and blind-5
   decides. Record the sweep, kept or rejected, in `plans/retrieval-quality.md` (a Results
   row) and `plans/rag-corpus.md` (the measurements).
3. **Generic synonyms** (`docs/data/search-synonyms.json`, `curated`): rows written by an
   agent that has NOT read any blind query, from a general symptom thesaurus against the
   pages' `solves` vocabulary (the kb-vocab skill's rules). Held by `make gate
   G=check-search-synonyms`, the relevance fixture's 0.005 crowding cap (`make tools-test
   T=relevance`) and `make rag-eval` on all sets. Keep a row only if no set loses.
4. **Mechanical document expansion** (`tools/src/site/site-rag.ts`, the per-page cut): each
   `solves` phrase becomes its own corpus document beside the summary, no agent-written text.
   `rag.test.ts`, the `check-site-rag` counts, `make rag` then `make rag-sync` (the store
   re-embeds about 448 × 4 short documents), then `make rag-eval`. Keep only if the hybrid
   lane gains and no set loses; the corpus fingerprint changes, so `make rag-publish` and the
   nightly publish a new asset.
5. **Reranker, one measured run** (`tools/src/rag/rerank.ts`, opt-in `--rerank
   ollama:<model>` on `eval.ts`, never the MCP default): Ollama `/api/chat` with a small local
   generative model as a listwise reranker over the hybrid top-10, strict parse, hybrid order
   on any parse failure. Bar: gains on blind-5, loses nothing, hybrid p95 inside
   `rag-budgets.json`. Keep the code only if it passes the bar; otherwise delete it and
   record the numbers.
6. **Optional: `qwen3-embedding:8b` rerun.** Its sync stopped at batch 8 of 190 with no answer
   within 30 s (`REQUEST_TIMEOUT_MS` in `embed.ts`); make the timeout an env (`ATLAS_EMBED_TIMEOUT_MS`),
   rerun once with 180 s, and record it in the bake-off table. Only a total above 145 that
   loses no set changes anything.
7. After each kept change: floors to counts minus one, `HANDOVER.md` "Numbers" updated.

## Step 3: deferred risk controls

1. **Model digest in the store** (`tools/src/rag/store.ts` meta, `sync.ts`, `embed.ts`):
   the `ollama:` adapter reads the model digest from `/api/show` once per sync and records it
   beside the embedder name; `eval.ts`, `lane.ts` and `fetch.ts` treat a digest that differs
   from the live model's as "the store records another embedder". Tests with `setTransport`.
2. **Append-only blind sets** (`tools/src/gates/check-search-oracle.ts`): a case whose `set`
   is `blind-*` must be byte-identical to the same case in `git show HEAD:docs/data/search-oracle.json`
   when that case exists there; a removed or edited blind case is a finding. Sandbox test
   with a planted edit. Triage section updated.
3. **Nightly timing** (`.github/workflows/rag-nightly.yml`): a `workflow_dispatch` input
   `embed` (default the Makefile's `RAG_EMBED`); the owner dispatches once with the chosen
   embedder; if the sync step exceeds 25 minutes on the runner, the nightly stays on the small
   default and the larger model's floors live under a second key (`hybrid@<embedder>`,
   `laneAndSet` in `eval.ts` learns the suffix) judged on the owner's machine. This step
   needs the owner to run the dispatch; the session prepares the input and the floors key and
   leaves the dispatch in the handover.

## Step 4: records, docs, release

1. `plans/handover/KICKOFF.md`: rewrite for the next session (it still describes the fourth
   blind set and the hosted-embedder task).
2. `HANDOVER.md`: "Where it stands" for 0.2.0, "What is left" = the owner's actions, "Numbers"
   current, item 5 (HTTP) and item 4 (hosted embedder) closed; "Open decisions" in
   `plans/rag-corpus.md` marked settled (sqlite store, agent-drafted blocks, the slot held on
   four more sets, the embedder chosen by the bake-off).
3. `plans/backlog.md`: delete entries now done (the threshold sweep on 57 cases, `pages.yml`
   dispatch if `gh run list -w pages` shows a run, `--block solves` if it works); add the low
   findings from step 1.
4. `docs/concepts/testing-the-site.md`: by-hand rows for `kb.mjs find` (keyword and hybrid),
   `make mcp` + `tools/list`, `make http` + a `curl`, `make rag-eval`, `make rag-bench`,
   `make rag-fetch`, `kb.mjs reindex`; a new re-run date for the table.
5. Run the docs-sweep skill once (a whole-behaviour change landed).
6. Bump 0.1.0 → 0.2.0: `package.json` (root and `tools/`), the version `GET /` and
   `initialize` report, `HANDOVER.md`; `make validate`, `make tools-test`, `make site-build`;
   commit; ff local `main`; tag `v0.2.0` locally.
7. Handover: the owner pushes `v0.1.0` and `v0.2.0`, dispatches `rag-nightly` once (with the
   embedder input), and checks the release holds the store and its `.sha256`.

## Order and parallelism

Step 1 first, alone. Then step 2.1, then 2.2 to 2.5 as four parallel agents, each in a
throwaway worktree of HEAD with `node_modules` symlinked and no `make`/`npm` (run
`node_modules/.bin/tsx` directly), each reporting measurements; the main session applies the
kept change(s) one at a time, re-measures, commits. Step 3 runs in parallel with step 2 (its
files do not overlap: store/sync/embed/fetch, check-search-oracle, the workflow). Step 4 last.

## Verification

- `make validate`, `make tools-test`, `make site-build` green at every commit.
- `make rag-eval STORE=<default> EMBED=<default>`: every set at or above its floor; the kept
  changes' gains visible in the `by set` clause.
- `make rag-bench BUDGETS=docs/data/rag-budgets.json`: no finding.
- `make gate G=check-search-oracle` with a planted edit to a blind case goes red.
- `git -C <main checkout> log --oneline -1 main` shows the 0.2.0 commit; `git tag -l v0.2.0`.
