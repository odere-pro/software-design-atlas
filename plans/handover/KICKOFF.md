# Kickoff prompt for the next session

Paste the block below as the first message of a new session in a worktree of this repository.
Written 2026-11-07, revised 2026-11-08, three times on 2026-11-09 and twice on 2026-11-10; update it in the change
that changes what it says.

```text
Read HANDOVER.md at the repo root first ("Where it stands", "Numbers", "What is left"), then
plans/retrieval-quality.md (its Results table, rows 8 to 11, and the section "The nine misses,
four rules judged on blind-5") and plans/rag-corpus.md ("After the blind-5 round" and "The 8b
row" under "Measured"). Version 0.2.0 is commit 5425754, tagged v0.2.0, and 0.3.0 (the default embedder
`qwen3-embedding:8b`, 2026-11-10) is the commit tagged v0.3.0, both on local main. The owner keeps the
repository local for now: nothing is pushed, no tag is on a remote, the nightly has never run
and no store is published, and that is the owner's decision, not a gap. Never push, never
open a pull request, never dispatch a workflow.

Work in this worktree only; never cd to the main checkout except for the final
`git -C /Users/oleksandrderechei/git/software-design-atlas merge --ff-only <this branch>`.

Rules: stage exact paths, never `git add -A`; the pre-commit hook judges every commit (it
exports the staged index and runs every gate on it, about six minutes) and is never bypassed;
fan out Opus 5.5 and Sonnet 5.5 subagents in parallel on disjoint file sets to speed the
round up (Opus 5.5 for the lanes that design or judge: the `solves` pass per band, the
diagnosis of a miss, the records; Sonnet 5.5 for the mechanical ones: writing blind-6,
syncing and measuring a store, claim audits; steps 1 and 3 below can run at once), each
in a throwaway worktree of HEAD with node_modules symlinked (`git worktree add --detach <scratch>/wt-x HEAD`,
`ln -s $PWD/node_modules <wt>/node_modules`, programs through `node_modules/.bin/tsx`, one
test file through `cd tools && ../node_modules/.bin/vitest run <path>`), and judge every result
yourself (an agent never commits, never runs make, npm or npx, never writes to a shared
store under tmp/, and never touches a file another agent owns); keep your own context small
(agents report numbers, you apply their saved diffs); go autonomous and do not ask; a blind
oracle case (58 to 157 today, and any set appended after them) is never the target of a
`solves` or synonym edit, the check-search-oracle gate holds every blind case byte-identical
to HEAD, an agent that writes vocabulary never reads a query (pipe every eval through
`grep -v MISS`), a change is kept only if no set loses, and floors in docs/data/rag-floors.json
only rise; when you near half your context, write the checkpoint into HANDOVER.md, commit,
fast-forward main, and hand over to a new session with this same prompt.

Stores: the default embedder is ollama:qwen3-embedding:8b since 2026-11-10, and `make
rag-ready` fills sqlite:tmp/rag.sqlite with it, about 21 minutes on a GPU. Do not re-sync it:
the 8b store is complete, 12,102 vectors, under
.claude/worktrees/local-config-worktrees-36de9b/tmp/bake/rag-qwen3-embedding-8b-9cd9bccaafd1.sqlite,
so clone it into your tmp/rag.sqlite with `cp -c`. It needs an Ollama serving the model on
localhost:11434, the `spark-ollama` SSH tunnel, so check `curl -s localhost:11434/api/tags`
first. The nightly stays on ollama:nomic-embed-text (`NIGHTLY_EMBED`); its store is the main
checkout's tmp/rag.sqlite, so clone it into your tmp/rag-nomic.sqlite. The bake-off stores are
under .claude/worktrees/retrieval-quality-rag-eval-c33859/tmp/bake/ (clone the ones you need
into your tmp/bake/).

Task: the round after 0.3.0, judged on a sixth blind set, all of it local.
1. Blind-6 first, cases 158 to 177, by a Sonnet agent under the brief in
   plans/retrieval-quality.md "Third blind set" (target ids to avoid, no title word, the
   reader's own words, never run find or open the oracle, the synonyms or the scorer, the
   kind mix 6/4/7/3, the system requests opening differently). Measure once on the committed
   code on all three lanes, add its floors (counts minus one) to rag-floors.json and a Results
   row; nothing below it is a target afterwards.
2. A blind `solves` pass over the pattern and hazard pages: an agent per band that has read
   no oracle query rewrites or extends each page's `solves` phrases from the page's own
   prose and the kb-vocab and kb-pattern-blocks rules (the search-oracle gate, the synonyms
   gate and the relevance fixture's crowding cap hold it). Judge on blind-6 with the 8b
   store first, the default, then confirm on the nomic store, the nightly's, and on
   embeddinggemma; keep a band only if no set loses on any of them.
3. `embeddinggemma` as a second supported embedder, locally: sync its store, measure all seven
   sets plus blind-6, put its hybrid floors under `hybrid@ollama:embeddinggemma` in
   rag-floors.json (the key `laneAndSet` in tools/src/rag/eval.ts already takes), and record
   its sync time against the 25-minute rule in the nightly's comment, so the day the owner
   dispatches rag-nightly the input `embed: ollama:embeddinggemma` has floors to be judged by.
4. Keep both embedders judged. After every change the round keeps (a `solves` band, a
   blind-6 floor, anything that touches the ranking), run `make rag-eval` on tmp/rag.sqlite
   with the default and judge it with `--floors` through tools/src/rag/eval.ts (the key
   `hybrid@ollama:qwen3-embedding:8b`), then `make rag-eval STORE=sqlite:tmp/rag-nomic.sqlite
   EMBED=ollama:nomic-embed-text`, judged by plain `hybrid`, the nightly's floors. A change is
   kept only if it passes on both stores; raise both keys' floors when a set gains. The
   default switched to qwen3-embedding:8b on 2026-11-10 (HANDOVER.md "Where it stands"); the
   nightly stays on nomic until a runner can sync 8b (HANDOVER.md "What is left", item 9).
5. Records (plans/retrieval-quality.md, plans/rag-corpus.md, HANDOVER.md "Where it stands"
   and "Numbers", this file), `make validate`, `make tools-test`, `make site-build` green,
   commit, fast-forward local main. No version bump unless the hybrid lane or a surface
   changes; the owner's deferred actions (push v0.1.0, v0.2.0 and v0.3.0, dispatch rag-nightly once)
   stay in HANDOVER.md "What is left" as deferred.
```
