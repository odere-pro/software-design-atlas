# Handover: the Atlas as a retrieval system

What exists, what is left, the next step, and how to run each piece with the workflows and
make targets this repo already has. Written 2026-11-06, checkpointed later that day, on 2026-11-07, twice on 2026-11-08, twice
on 2026-11-09 and on 2026-11-10; update it in the change that changes what it says.

## Where it stands

- **Every page cuts into embed-ready documents.** `make rag` writes one markdown document per
  block, polarity or requirement group, `###` section, example and use case of every page under
  `site/dist/rag/`, with `docs.jsonl` (one hashed row per document) and `rag.json` (the
  `kb-rag/1` header). The `site-rag` gate holds the folder to the builder and the schema; the
  site build runs it last.
- **Every non-theme page carries examples and use cases.** The `examples` block (Good and Bad,
  2–4 items each, rules KB-017) and the `usecases` block (3–6 items, KB-018) were written on all
  397 non-theme pages by the `kb-examples-batch` workflow: a kb-author drafts from the page's
  own blocks, a persona reviews, the author fixes, the page validates.
- **Sync and measure.** `make rag-sync STORE=sqlite:tmp/rag.sqlite EMBED=ollama:qwen3-embedding:8b`
  embeds only new and changed documents (stores: `file:<path>`, `sqlite:<path>`; embedders:
  `hash`, `ollama:<model>`, `openai-compatible:<model>` at `ATLAS_EMBED_URL`; `make rag-probe`
  checks one answers first). `make rag-eval` with the same
  `STORE` and `EMBED` scores three lanes, keyword, vector and hybrid, on the 157-case search
  oracle (`LANE=` runs one, `STRATEGY=` picks how the hybrid lane combines the other two).
- **A golden set proves a retrieval change.** `docs/data/search-golden.json` holds 420 queries
  with graded answers and 8 no page answers, written blind and judged independently on
  2026-12-28: 125 `tune` and 303 `holdout`. `make rag-golden` prints hit@1, hit@3, hit@10, MRR
  and nDCG per lane and, with `AGAINST=`, a paired comparison of two runs; the search-oracle
  gate keeps every committed case frozen. `make rag-bench COLD=1` times a cold `kb.mjs find`.
  The baseline, the saved runs under `plans/golden/`, the accuracy and speed rounds measured
  against them and what is left are in `plans/retrieval-quality.md`, from "Golden set and rank
  metrics" on. The hybrid lane on the default embedder answers 74.6% of the first 59 holdout cases first,
  from 54.2%, and 73.9% of all 299; a cold hybrid `find` takes about a fifth of the time it did.
  With `ATLAS_RAG_RERANK=ollama:gemma4:e4b-mlx` a local model reads the first six pages and moves
  its pick to rank 1 (`tools/src/rag/rerank.ts`): 90.6% of the 299 first, and 82.3% on the
  nightly's `nomic-embed-text` store from 60.5%, every oracle floor met.
  Every page lists four questions a reader types under `asks`; the keyword lane scores them and
  the corpus holds one document a question. With them the keyword lane answers 70.2% of the 299
  first, from 55.9%, the hybrid lane 82.6% and 91.3% reranked, and the nomic store 74.9% and
  89.6% reranked. Six `core` oracle cases were re-baselined for it, by the owner's word.
  The reranker is off by default, at about a third of a second a question and about 27 GB of memory. No gate runs the hybrid lane: its
  floors hold only when `make rag-eval` is run by hand.
- **One interface on three surfaces.** `tools/src/kb/ops.ts` holds nine operations (`find`,
  `brief`, `get`, `record`, `related`, `resolve`, `doc`, `ls`, `reindex`) with their arguments,
  bounds and handlers; `make mcp` serves them over MCP on stdio as `atlas_<op>` (`.mcp.json`
  registers it), `make http` as JSON routes on 127.0.0.1:8787 (`kb-http/1`, with
  `/openapi.json` and Swagger UI at `/docs`) and as MCP itself at `/mcp`, and `kb.mjs <op>` on
  the command line, with the same payload (`--json`) and one error table; `tools/src/contract/surface-parity.test.ts`
  holds it. `find` takes the hybrid lane by default when `ATLAS_RAG_STORE` is set, the keyword
  lane otherwise or with `lane: "keyword"`. `reindex` brings the store level with `docs/` from
  any surface, per page or whole; every writer takes `--reindex`. `docs/reference/tools.md` is
  generated from the table and its examples are run on every surface by the
  `tools-reference-fresh` gate.
- **Sceptic pass, every band.** `kb-examples-batch` with `reviewer: "sceptic"`,
  `maxFindings: 3` and `redraft: false` (a new switch: the page keeps its blocks, only the
  review and the fix run, on `claude-sonnet-5-5`) went over all 397 non-theme pages, every
  band of `plans/handover/waves.json`; 272 pages took fixes, one commit per band
  (`git log --oneline` from `kb: sceptic pass over`). Measured cost: about 40k agent tokens
  per page, one band of 30 pages in under 90 seconds with the runs in parallel; about 7
  points of a 5-hour usage window per 90 pages.
- **Audited and repaired.** A 30-page sample of the sceptic fixes (48 changed items) judged
  30 improvements, 10 neutral and 8 regressions, all of one kind: the fixer cut words by
  dropping an in-page link and the sentence that carried the cross-page idea. A diff over all
  17 sceptic commits found 37 such items on 32 pages; 35 are restored with the reviewer's
  qualification kept (commit `dc8c875`), 2 left because the reviewer replaced the whole item
  with a scenario the link no longer fits. The signature to grep for after any future fix
  pass: a changed `- **lead**` bullet whose old text had a `](../` link the new one lacks.
- **Rebuilt and re-measured after the pass** (2026-11-07): `make validate` 46 gates green,
  `make site-build` green with its 9 site gates, `make rag` 11,541 documents for 448 pages,
  a fresh `sqlite:tmp/rag.sqlite` synced with `ollama:nomic-embed-text`, `make rag-eval`
  23 of 41, the same as before the pass.
- **Refactored** (2026-11-09): a pass over `tools/src/rag`, `tools/src/mcp` and `tools/src/kb`
  landed with the same golden output, corpus fingerprint and recall floors.
- **Measured.** The keyword lane (`node scripts/kb.mjs find`, `make gate G=check-search-oracle`)
  holds 41 of 41 oracle cases. Pure vector search over the local models holds 23 of 41
  (`nomic-embed-text`) and 17 of 41 (`bge-m3`): a vector store alone is not a better retriever
  than the scorer for these queries. On the 16 `via: hybrid` paraphrases the keyword lane
  holds 16 since one `solves` phrase was added on each of 16 pages, and on the 20 held-out cases
  (58 to 77, written blind) it holds 11. The hybrid lane's default, `confidence-gated`, holds 41,
  16 and 15: it keeps the keyword ranking when the query is a lookup or the first page scores far
  enough above the second (1.025 times for a short question, 1.1 for a longer one, 1.2 on
  `qwen3-embedding:8b`), fuses the vector ranking in (k=10) when not,
  and puts the vector lane's first case study at rank 2 where the scorer damped every case study
  (`SLOT=0` turns that off). The corpus carries one `summary.md` per page (title, description,
  `solves`), 11,989 documents then (12,102 since a document over 800 tokens splits at paragraph
  boundaries), which lifts the vector lane to 23, 11 and 10. Every row is
  under "Measured" in `plans/rag-corpus.md`.
- **Three blind sets, two rules judged on the third** (2026-11-08). Cases 78 to 97 and 98 to
  117 were each written blind by a Sonnet agent before the rules they judge existed. The scorer
  no longer damps case studies on a description whose first scored word is `design`
  (`SYSTEM_VERBS` in `tools/src/lib/search-score.ts`): the keyword lane answers six of the nine
  such oracle queries at rank 1 where it answered none. The case-study slot takes, among the
  vector lane's three best case studies, the first the keyword lane ranks within 10
  (`slotCandidate` in `tools/src/rag/hybrid.ts`). Per set (old 41 / 16 / blind 1 / blind 2 /
  blind 3): keyword 41 / 16 / 11 / 15 / 15 (was 11 / 9 / 13 on the blind sets), hybrid
  41 / 16 / 15 / 16 / 16 (was 15 / 14 / 16), vector 23 / 11 / 10 / 14 / 17. Every rule family
  that was measured and rejected, and the diagnosis of each remaining miss, is under "After the
  system-request rule and the agreed slot" in `plans/rag-corpus.md`.
- **Production hardening** (2026-11-08, version `0.1.0`). What a consumer can now rely on:
  `make rag-ready` builds the corpus, syncs `sqlite:tmp/rag.sqlite` with
  `ollama:nomic-embed-text` and judges recall against `docs/data/rag-floors.json` in one
  idempotent target; `make mcp` (and `.mcp.json`) installs on a bare worktree and sets the store
  itself when that file exists. `atlas_find` answers one envelope (`lane`, `store` with the
  corpus fingerprint and `fresh`, `fallback`, `settings`, compact `hits` each with the matched
  line and its document's cite); `atlas_get` ends a block with its element cites and answers a
  whole page over 8,000 characters as its outline; `atlas_brief` stays under 4,000; the store reloads after a
  sync without a restart; embedder calls time out and retry. The surface is `kb-mcp/1`
  (`tools/src/contract/schema/kb-mcp-1.json`, a golden under `golden-output/`), named in the
  handshake beside the version. Two new gates in `make validate` and CI: `rag-eval` (the keyword
  lane's per-set recall against the floors, no store) and `tool-budget` (every tool's answer
  under its ceiling in `docs/data/tool-budgets.json`). `.github/workflows/rag-nightly.yml` syncs
  a store with Ollama in a service container, judges the hybrid lane against the floors, keeps
  the store and summary as artifacts, uploads the store to the latest release as
  `rag-<embedder>-<fingerprint12>.sqlite`, and opens one issue on a lost floor;
  `make rag-fetch` pulls that asset for the published corpus's fingerprint. `release.yml`
  creates the release on a `v*` tag; the deploy smoke check now validates `rag/rag.json`,
  compares its fingerprint with the build's and parses the first `docs.jsonl` row. The runbook
  is "RAG and MCP" on `docs/reference/triage.md`. Node 22.13 is the floor.
- **A fourth blind set, the widened verb set, and two hybrid rules** (2026-11-08, later).
  Cases 118 to 137 were written blind by a Sonnet agent with the openings of the system
  requests varied; `SYSTEM_VERBS` is now `design`, `build`, `architect`, `sketch` (`need`
  measured and rejected: 68 pattern symptoms open with "I need" and the relevance fixture's
  case-study crowding rate doubled past its cap; `put` only the judging set uses). Three agents
  in parallel then swept the hybrid lane's settings, designed fusion rules and diagnosed the
  shared misses: the fusion's keyword weight is 0.6 (was 0.5) and the case-study slot opens on
  a fused ranking whatever the lanes' agreement (`slotWhenFused` in `tools/src/rag/hybrid.ts`).
  Per set (old 41 / 16 / blind 1 / 2 / 3 / 4): keyword 41 / 16 / 12 / 15 / 17 / 18 (was
  11 / 15 / 15 / 14), hybrid 41 / 16 / 16 / 17 / 18 / 20 (was 15 / 16 / 16 / 19), vector
  23 / 11 / 10 / 14 / 17 / 17; nothing lost on any set by any kept change, and the floors in
  `docs/data/rag-floors.json` are the new counts minus one. Every rejected rule, with its
  measurement, and the diagnosis of each of the nine remaining hybrid misses is under "After
  the weight and the fused slot" in `plans/rag-corpus.md`; the numbers are in rows 6 and 7 of
  `plans/retrieval-quality.md`. `make validate` and `make site-build` green after.
- **The 80% completion plan** (2026-11-09, `plans/completion-0.2.0.md`, reviewed in
  `plans/review-0.2.0.md`). A fifth blind set (cases 138 to 157) judges the next round; the
  `voyage:` and `openai:` embedders are gone and `openai-compatible:<model>` at
  `ATLAS_EMBED_URL` serves any local server; nine Ollama embedders were measured on all seven
  sets and `nomic-embed-text` stays the default (`plans/bake-off-2026-11-09.md`); the supply
  chain is gated (`workflow-pins`, `install-policy`), `make rag-fetch` verifies a sha256 the
  nightly publishes through `make rag-publish`, every tool argument is bounded and every tool
  budgeted; `make rag-bench` measures latency, store and memory against
  `docs/data/rag-budgets.json`. The review passed its bar with seven low or medium findings,
  all fixed, and no security finding.

- **The last 20%** (2026-11-09, version `0.2.0`, `plans/completion-0.2.0-final.md`). F8 is
  closed: the server's resident set was V8's garbage from parsing every page once (about 430 MB
  of a 900 MB warm set; the vectors are 37 MB), and `compactHeap` in `tools/src/mcp/server.ts`
  runs one compacting collection after a call that read the store or cut the retrieval set,
  so `make rag-bench MCP=1` measures 643 MB with byte-identical answers. Four mechanical
  changes were judged on blind-5 (measured on the nomic store, the rescue rule and the
  expansion confirmed on the `qwen3-embedding:4b` and `embeddinggemma` stores): forty generic
  synonym rows kept (no set moved on either lane), the rescue rule, one document per `solves`
  phrase and a `qwen3:4b` listwise reranker rejected, each with its numbers under "The nine
  misses, four rules judged on blind-5" in `plans/retrieval-quality.md`; the hybrid lane stays
  at 41/16/16/17/18/20/17, so the plan's bar of three more misses is not met and the next
  round's two roads are in `plans/handover/KICKOFF.md`. The three risk controls landed: the
  model digest in the store verified on every surface (read from `/api/tags`, since `/api/show`
  carries none); the check-search-oracle gate holds every blind case byte-identical to HEAD
  (the pre-commit hook passes `KB_HEAD_REPO` to the extract); `rag-nightly.yml` takes an
  `embed` dispatch input and `rag-floors.json` a `hybrid@<embedder>` key that judges a run with
  that embedder. `ATLAS_EMBED_TIMEOUT_MS` sets the embedder's request timeout. With it at 180 s,
  `qwen3-embedding:8b` was synced and measured on 2026-11-10: it passes the bake-off rule
  (hybrid total 148 against 145, no set lost) and is the floored second embedder, not the
  default, for its store, model size and sync. `docs/concepts/testing-the-site.md` has by-hand rows for every
  retrieval surface, each run once. The docs sweep that closed the plan covered the six
  concept pages, the two hand-written reference pages, the top-level files and every
  directory layer (the 440 knowledge pages describe software design, not this tree, and the
  six generated reference pages belong to their freshness gates); it found 28 stale or
  incomplete claims on `docs/reference/triage.md`, three concept pages, `README.md`,
  `HANDOVER.md` and one component layer, every one fixed in the same change and none dropped.
- **The default embedder is `qwen3-embedding:8b`** (2026-11-10, version `0.3.0`). The owner switched `RAG_EMBED`
  from `ollama:nomic-embed-text` to `ollama:qwen3-embedding:8b` for every rag target, `make
  rag-ready`, `make mcp` and `make http`, because it holds three more oracle cases (hybrid 148
  against 145) and loses none. The costs accepted: a 4.7 GB model to pull, a first sync of
  about 21 minutes on a GPU and hours on a CPU (a store synced with another embedder is
  re-embedded whole), a 207,044,608-byte store and a 48.0 ms hybrid p95, so the budgets rose to
  420,000,000 bytes and 100 ms. Two embedders run side by side: `NIGHTLY_EMBED`,
  `ollama:nomic-embed-text`, is the one the nightly syncs, judges and publishes with, since no
  CI runner syncs 8b inside 25 minutes, and `make rag-fetch`'s default; plain `hybrid` in
  `docs/data/rag-floors.json` keeps nomic's floors and `hybrid@ollama:qwen3-embedding:8b` the
  default's, by which `make rag-ready` is judged. `make mcp` and `make http` set
  `ATLAS_RAG_EMBED` only when `EMBED=` is given, so a fetched nomic store serves with the
  embedder it records, and nomic stays the light alternative through
  `EMBED=ollama:nomic-embed-text` (274 MB). The change touched the Makefile, `tools/src`,
  `rag-nightly.yml`, `rag-floors.json` and `rag-budgets.json`, `docs/reference/tools.md`,
  `README.md`, the retrieval contract, testing-the-site, the triage runbook, this file, the
  kickoff and three plans (`retrieval-quality.md` row 11, `rag-corpus.md`, `backlog.md`).

## Numbers

Measured 2026-11-10 with the default, `ollama:qwen3-embedding:8b` (4096 dims), over Ollama
0.24.0 on a GPU box through the `spark-ollama` SSH tunnel, corpus fingerprint `9cd9bccaafd1`,
12,102 documents. The nightly's `nomic-embed-text` row was measured 2026-11-09 on an Apple M4
Pro.

| Measure | Value |
| --- | --- |
| Keyword lane, per set (core/paraphrase/blind-1..5) | 41/16/12/15/17/18/15 |
| Vector lane | 19/14/17/19/19/20/19 |
| Hybrid lane, confidence-gated, weight 0.6, slot 2 | 41/16/17/18/18/20/18 |
| Hybrid lane, `nomic-embed-text` (the nightly's embedder) | 41/16/16/17/18/20/17 |
| Keyword `find` p50 / p95 | 6.9 / 9.4 ms |
| Embed round trip p50 / p95 | 110.2 / 148.8 ms |
| Vector p50 / p95 | 35.9 / 38.9 ms |
| Hybrid p50 / p95 | 43.0 / 48.0 ms |
| Sync, whole corpus | about 21 minutes, 9.6 docs/s |
| Store | 207,044,608 bytes, 12,102 vectors of 4096 dims |
| MCP server RSS after five finds | 910.3 MB |
| Budgets, `docs/data/rag-budgets.json` | keyword p95 25 ms, hybrid p95 100 ms, store 420,000,000 bytes, MCP 2,100 MB |
| Gates: validate, site-build | 46, 9, all green |
| Tests | 4,090 in 175 files (4 more skipped behind `KB_EMBED_LIVE=1`), coverage floors 99% held |

## What is left

1. **Done, with a fitted threshold: the hybrid retrieval lane.** 16 `via: hybrid` paraphrases
   in `docs/data/search-oracle.json` (the search-oracle gate checks the shape of every
   `via: hybrid` case, these 16 and the 100 blind ones, and skips their ranking), four strategies in `tools/src/rag/hybrid.ts` (`rrf`, `weighted`, `keyword-first`,
   `confidence-gated`), `make rag-eval STRATEGY=` with `K=`, `WEIGHT=`, `THRESHOLD=` and `SLOT=`,
   and the hybrid lane as the MCP `atlas_find` default when `ATLAS_RAG_STORE` is set. Over
   `ollama:nomic-embed-text` `confidence-gated` holds 41 of 41, 16 of 16 and 15 of the 20
   held-out cases, with its case-study slot and the corpus's summary documents. The gate's
   settings per question length and embedder were tuned on the golden set's `tune` half and
   proved on its holdout. Remeasure with `make rag-eval` after any oracle or scorer change; a lost case
   means moving the threshold or setting the default back to keyword in `atlas_find`.
2. **Done: a gate against cross-page contamination.** The batch run once put one page's items
   on another through a shared temp file. `make gate G=check-kb-examples` (in `make validate`
   and CI) now fails two pages sharing an item lead, or a block whose words barely overlap the
   page's own prose; `plans/handover/contamination.mjs` is retired.
3. **Done: the sceptic pass** over every band, rebuilt and re-measured; see "Where it stands".
4. **Done: the embedder bake-off, and the default switched.** Nine Ollama models on all seven
   sets (`plans/retrieval-quality.md`, "Local embedder bake-off"). `qwen3-embedding:8b`,
   measured on 2026-11-10 on a GPU box, is the one model that passes the rule: hybrid
   41/16/17/18/18/20/18, total 148 against nomic's 145, no set lost, winning `job-scheduler`,
   `cache-stampede` and `resource-leak`. The owner made it the default the same day ("Where it
   stands"); its floors are under `hybrid@ollama:qwen3-embedding:8b` in
   `docs/data/rag-floors.json`, and nomic's stay under plain `hybrid` for the nightly. A
   complete 8b store is
   `.claude/worktrees/local-config-worktrees-36de9b/tmp/bake/rag-qwen3-embedding-8b-9cd9bccaafd1.sqlite`;
   clone it into `tmp/rag.sqlite` with `cp -c` instead of a 21-minute sync, measure it with
   `make rag-eval`, and judge it against its floors with `--floors` through
   `tools/src/rag/eval.ts`. It needs an Ollama that serves the model on port 11434, the
   `spark-ollama` SSH tunnel in `~/.ssh/config`.
5. **Judged: the remaining blind misses.** Nine in the hybrid lane; four mechanical changes
   measured against blind-5 in the last 20% moved none of them without a loss (the rescue
   rule, one document per `solves` phrase, a listwise reranker; forty generic synonyms kept
   without effect on the oracle). Five are vocabulary the pages lack (`leader-election`,
   `claim-check`, `cache-stampede`, `deadlock`, `backpressure`), four sit on the confident path
   where the gate keeps the keyword ranking and no post-fusion rule reaches them (`chatty-io`,
   `god-object`, `thundering-herd`, `job-scheduler`). The two roads left, a blind `solves` pass
   over the pages and an embedder the nightly can afford, are the next session's task in
   `plans/handover/KICKOFF.md`, judged on a sixth blind set.
6. **The owner's two actions, deferred by the owner's choice on 2026-11-09 (the repository
   stays local for now)**: push the tags `v0.1.0`, `v0.2.0` and `v0.3.0` (all on local `main`;
   `git push origin v0.1.0 v0.2.0 v0.3.0`), which `release.yml` turns into the releases the nightly's
   store asset attaches to, and run `rag-nightly.yml` once by hand (its `embed` input defaults
   to `ollama:nomic-embed-text`) so the first asset and its `.sha256` exist; until then
   `make rag-fetch` reports no published store and the keyword lane answers.
7. **Done: the HTTP surface.** `make http` on 127.0.0.1:8787, `kb-http/1`, a bearer token
   required on any other bind and on `reindex`, with `/openapi.json` and `/docs`.
8. **Keeping it true.** After any batch authoring: `make gate G=check-kb-examples`, the link fixer
   (`plans/handover/link-fix.mjs`, which rewrites a broken relative page link by its id), then
   `make validate` and `make site-build`.
9. **The nightly stays on `nomic-embed-text` until a runner can sync 8b.** The default
   switched on 2026-11-10, but no hosted CI runner syncs the 8b corpus within the 25-minute
   rule, so `NIGHTLY_EMBED` syncs, judges and publishes nomic's store, and `make rag-fetch`
   pulls it; it serves under the default with the embedder it records. A self-hosted or GPU
   runner would let the nightly publish the 8b store (`plans/backlog.md`).

10. **A new page needs its questions.** The 1,788 questions on the pages were written blind,
    four a page: a how-to, a name hunt, a beginner's wording and an engineer's. A page added
    since has none until `kb.mjs set <id> --asks` writes them; the shape gate allows a page
    without. The measurements are under "Question lines on every page" in
    `plans/retrieval-quality.md`.

## The next step

`plans/handover/KICKOFF.md`, all of it local: a sixth blind set, a blind `solves` pass over
the pattern and hazard pages, judged on the `qwen3-embedding:8b` default and confirmed on the
nightly's `nomic-embed-text` store, and `embeddinggemma` synced, measured and floored under
`hybrid@ollama:embeddinggemma` so the nightly's `embed` input has floors to be judged by on
the day the owner dispatches it. Item 6 waits on the owner. The corpus, the gates and the site are green as committed;
every number is in "Numbers" above and in `plans/retrieval-quality.md`.

## How to run the workflows

- **Author or redo the two blocks on a set of pages.** Resolve ids with
  `node scripts/kb.mjs ls --kind pattern --json` (themes never carry the blocks), then the
  `Workflow` tool with `scriptPath: .claude/workflows/kb-examples-batch.mjs` and
  `args: { ids: [...], label: "<band>", reviewer: "practitioner" | "sceptic", maxFindings: 6,
  model: "claude-opus-5-5", redraft: true }`. With `redraft: false` the page keeps its blocks
  and only the review and the fix run: the sceptic pass, about half the cost. One run per band keeps a run under 100 pages; the runs may go
  in parallel. A stopped run resumes with `resumeFromRunId` and the same args; finished agents
  replay from cache. Cost: about 80k agent tokens per page.
- **After every run**, in this order: `make gate G=check-kb-examples` (repair any page it
  names with a fresh run), `make gate G=check-repo-links 2>&1 | node
  plans/handover/link-fix.mjs "$PWD"` until the gate is green, `make gate G=check-vocabulary`
  (rewrite a banned word with the gate's suggestion), `make gate G=check-search-oracle`, then
  `make validate`, one commit of exact paths, `make site-build`.
- **Improve pages by persona review.** `.claude/workflows/kb-improve-batch.mjs` with the same
  `args.ids` shape runs six reader reviews and one merged edit plan per page.
- **Refresh the corpus and the store.** `make rag-ready` (or `make rag && make rag-sync
  STORE=… EMBED=… && make rag-eval STORE=… EMBED=…`); a rerun over an unchanged corpus embeds
  nothing. Without Ollama for the documents, `make rag-fetch` pulls the published store for the
  live corpus's fingerprint.
- **Try the hybrid lane from an agent.** `ATLAS_RAG_STORE=sqlite:tmp/rag.sqlite make mcp`, then
  `atlas_find`, which takes the hybrid lane by default with a store set and reloads the vectors
  when the store file changes, so a sync needs no restart; `make mcp` sets the store itself when
  `tmp/rag.sqlite` exists. The same from a shell: `make http`, then `curl -s -H 'content-type:
  application/json' localhost:8787/tools/atlas_find -d '{"q":"one slow dependency blocks my threads"}'`;
  or `node scripts/kb.mjs find "…" --json`. After editing a page: `node scripts/kb.mjs reindex <id>`.
- **Work on the MCP server.** `make mcp-dev` serves it at `http://127.0.0.1:8788/mcp` and restarts
  on a source change; `make mcp-eval` measures what a model pays to answer through the tools.
- **Measure.** `make rag-eval` for recall per lane and set, `make rag-bench MCP=1
  BUDGETS=docs/data/rag-budgets.json` for latency, store and memory against their ceilings.

## Rules this work follows

Stage exact paths, never `git add -A`; the pre-commit hook judges the staged tree and is never
bypassed; no pull requests, local `main` is fast-forwarded from the branch; every new module
under `tools/src/` has a sibling test at the coverage floors; the root `CLAUDE.md`,
`tools/CLAUDE.md` and `scripts/CLAUDE.md` are at their word caps, so a new fact goes in a page,
not a layer; a blind oracle case (58 to 157) is never the target of a `solves` or synonym edit.
