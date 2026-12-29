# The 80% review of the 0.2.0 retrieval system

Reviewed 2026-11-09 on local `main` at `b24da7f`, the commit range `1d0d17e..HEAD` (eight
commits, 119 files, about 13,000 lines added), by the plan's own method
([completion-0.2.0.md](completion-0.2.0.md), phase 7): a correctness review at high effort
over every changed module under `tools/src`, a security review of the same range against the
threat model of a local developer tool with one bound HTTP port, and the measurements the
plan names. What this review opens is closed in [completion-0.2.0-final.md](completion-0.2.0-final.md),
step 1.

## Scope

`tools/src/rag` (embed, sync, store, fetch, publish, probe, bench, lane, reindex, docs,
eval, hybrid), `tools/src/mcp` (server, protocol, http, openapi), `tools/src/kb` (ops, cli,
spec, args, write), `tools/src/contract` (seven contracts, golden copies, the surface and
parity tests, the vendored OpenAPI schema), `tools/src/gates` (workflow-pins, install-policy,
tool-budget, search-oracle), `tools/src/gen/gen-tools-reference.ts`, the four workflows,
`Makefile`, `package.json`, `docs/data/{tool-budgets,rag-budgets,rag-floors,search-oracle}.json`.

## The metrics table

| Area | Metric | Measured | Bar | Holds |
| --- | --- | --- | --- | --- |
| Performance | keyword `find` p50 / p95 | 6.5 / 9.2 ms | ≤ 50 / 200 ms | yes |
| Performance | hybrid p50 / p95, `ollama:nomic-embed-text` | 18.4 / 21.1 ms | ≤ 55 ms p95 (`rag-budgets.json`) | yes |
| Performance | embed round trip p95 | 23.4 ms | recorded | |
| Performance | sync throughput, store size | 39 docs/s (310 s for 12,102), 50,196,480 bytes | ≤ 110 MB | yes |
| Performance | MCP server RSS after five finds | 1,085 MB | ≤ 2,100 MB | yes, and high: see F8, closed below at 643 MB |
| Quality | oracle per lane per set vs floors | keyword 41/16/12/15/17/18/15, hybrid 41/16/16/17/18/20/17 | every floor held | yes |
| Quality | unit tests, coverage | 3,930 tests in 168 files pass; every coverage floor in `tools/vitest.config.ts` (99% statements, branches, functions, lines) holds | ≥ 99, not lowered | yes |
| Quality | gates | 56 registered, `check-gates-sync` green; validate 45 + site-build 9 green | +2 and green | yes |
| Quality | surface parity | `surface-parity.test.ts`: nine operations, three surfaces, payloads deep-equal, error classes map | passes | yes |
| Quality | live docs | `/openapi.json` validates against OpenAPI 3.1; `docs/reference/tools.md` generated, `tools-reference-fresh` green; every example runs on three surfaces | passes | yes |
| Quality | reindex | add, change, remove, ids filter, dry, lock, digest covered; one page about 1 s live | passes | yes |
| Security | open findings by severity | 0 high, 0 medium (see below) | 0 medium or high | yes |
| Security | pinned `uses:` and `image:` | 22 of 22 across 5 workflows | all | yes |
| Security | install scripts denied, fetch checksum verified, HTTP checklist | yes / yes / all 13 items tested | yes | yes |

Numbers from `make rag-eval --floors`, `make rag-bench MCP=1 BUDGETS=…`, `make validate`,
`make tools-test`, `make site-build`, `make gate G=check-workflow-pins` on an Apple M4 Pro.

## Correctness review

Seven findings, none above medium; six fixed in the review's own commit, one by the generator
change the same day.

| # | Where | Finding | Severity | Status |
| --- | --- | --- | --- | --- |
| F1 | `tools/src/rag/reindex.ts` | `openStore` ran after `takeLock` and outside the `try`, so a store that fails to open left the lock file for an hour and every reindex was refused meanwhile | medium | fixed: the store opens inside the `try`, `finally` releases |
| F2 | `tools/src/rag/reindex.ts` | reading the lock's pid after `EEXIST` raced the holder's release; an `ENOENT` surfaced as `internal error` / 500 instead of the lock refusal | low | fixed: the read is tolerant, the refusal stands |
| F3 | `tools/src/mcp/http.ts` | `GET /tools` had no rejection path; a failing `tools/list` left the request unanswered | low | fixed: 500 `internal error`, the reason to stderr |
| F4 | `tools/src/mcp/openapi.ts` | the response-schema definitions were read from disk on every `GET /openapi.json` | low | fixed: read once per process |
| F5 | `tools/src/rag/bench.ts`, `tools/src/lib/json-schema.ts` | `isObject` re-declared after the dedupe | low | fixed: both import `lib/data-json.ts` |
| F6 | `.github/workflows/rag-nightly.yml` | the publish job repeated `EMBED` as its own literal; the two could drift and the nightly would publish nothing | low | fixed: one workflow-level `env` for both jobs |
| F7 | `docs/reference/tools.md` | the examples used the record fixture's ids, so a copied command failed against the real Atlas | low | fixed: the generator runs the examples on the real knowledge base, `reindex` alone on a fixture store, and says so |

Observations that are not defects: `find` answers 5 by default on every surface where the CLI
answered 8 (the shared default is the point; every skill example was updated); the
same-origin `Origin` check compares `http://<Host>` literally, which is right for a loopback
server and documented; `coerce` leaves an untyped query value as a string for `argProblem` to
refuse, which is the intended single path.

## Security review

No vulnerability at medium or high. What was traced: the `Host` check against DNS rebinding,
the token requirement on any non-loopback bind and on every write, the constant-time bearer
comparison, the body, depth and URL caps, the `Origin` rule with and without CORS, argument
bounds and the leading-dash refusal in front of `kb.mjs`, the pattern-bound ids and doc ids
(no path reaches the file system from a request), constant SQL with placeholders in
`store.ts`, the corpus-directory confinement in `sync.ts`, the fingerprint-and-checksum
verification in `fetch.ts`, the fixed fallback texts (no provider body or path in an answer),
`spawn` with argument arrays and no shell, the SHA-pinned actions and the split publish job
with `persist-credentials: false`, and the hook that only prints a page id.

Closest calls, rejected with reasons: a cross-site `GET /tools/<name>` from a page (an `img`
or `script` tag sends no `Origin`) reaches a loopback server with no token, but every GET
reads only and the answer cannot be read back by that page; on a wildcard bind a rebound page
passes the same-origin rule, but the token is mandatory there and the page lacks it; the
`.sha256` beside the asset proves integrity, not origin, which is hardening, not a defect.

## What the review leaves open

Carried into [completion-0.2.0-final.md](completion-0.2.0-final.md):

- F8, informational: the MCP server's RSS after warm-up is about 1.0 GB. The budget holds
  (2.1 GB), the figure is the warm corpus plus the sqlite store's vectors in memory; a
  measurement of where it goes, and whether the vectors can stay in sqlite rather than in
  process, is step 1's one performance item. Closed under "The final plan's closure" below.
- `qwen3-embedding:8b` was never measured (its sync timed out); optional rerun with a longer
  embed timeout.
- `make mcp-inspect` pins the Inspector's v2 line without a run proving it takes `make mcp`
  as the server command.
- The Swagger UI files load from the CDN without subresource-integrity hashes.
- The bash hook suite and the vitest suite each take about six minutes in the pre-commit
  hook; no bar is set on that, and none is proposed.

## Verdict

The 80% bar of the plan is met: the three surfaces share one operation table, one payload
per operation and one error table, held by a parity test; a page edit reaches the vector
store from any surface through `reindex`; the surfaces document themselves in OpenAPI,
Swagger UI, MCP annotations, generated help and a generated reference whose examples are
executed; the supply chain, the fetch and every argument are bounded and gated; recall,
latency, size and memory are measured and floored or budgeted; nothing medium or high is
open. The last 20% is the final plan.

## The refactor pass

Run 2026-11-09 on local `main` after the review above, from `9d99d31`, as three commits
(`b6877d8`, `e132f8e`, `38350e3`; 70 files, about 4,300 lines added and 1,500 removed), by
the plan in `~/.claude/plans/explore-80-plan-implementation-mossy-pike.md`: four waves of
subagent lanes on disjoint files in one checkout, each lane green on its own tests, the
whole suite, the gates, the site build, the corpus fingerprint and the MCP golden checked
between waves, then a read-only correctness and security review of the full diff.

### What the pass held

The same nine operations on three surfaces; `tools/src/contract/golden-output/kb-mcp-1.json`
byte-identical (sha256 `ab74363d…`); the corpus fingerprint `9cd9bcca…` unchanged through every
wave; every value in `hybrid.ts`, `search-score.ts`, `hashVector`, the store layouts, the
asset names, the lock path and the `LOCK_HELD` prefix untouched; every coverage floor and every
oracle floor held; no new dependency. The one golden regenerated on purpose is
`golden/kb-cli-1.json`, for the `brief.matches` text ("5 by default" was never what the code
did; it answers 3), confirmed by a `KB_GOLDEN=update` run that changed nothing else.

### The metrics table, re-measured

| Metric | Before (`9d99d31`) | After | Holds |
| --- | --- | --- | --- |
| keyword `find` p95 | 9.2 ms | 8.8 ms | yes |
| hybrid p95, `ollama:nomic-embed-text` | 21.1 ms | 17.2 ms | yes, under the 55 ms budget |
| embed round trip p95 | 23.4 ms | 20.8 ms | recorded |
| vector lane p95 | not recorded | 8.7 ms | recorded |
| store size | 50,196,480 bytes | 50,196,480 bytes (47.9 MB) | yes |
| oracle, keyword by set | 41/16/12/15/17/18/15 | 41/16/12/15/17/18/15 | every floor |
| oracle, hybrid by set | 41/16/16/17/18/20/17 | 41/16/16/17/18/20/17 | every floor |
| unit tests | 3,930 in 168 files | 4,072 in 175 files, 4 skipped (live Ollama behind `KB_EMBED_LIVE=1`) | yes |
| coverage floors, `tools/vitest.config.ts` | 99 ×4 | 99 ×4, none lowered | yes |
| gates | 46 validate + 9 site | 46 validate + 9 site, `check-gates-sync` green | yes |
| CLI refusal parity | `find --kind Pattern` exits 0 | exits 2 with the MCP refusal text | yes |

Numbers from `make rag-eval STORE=sqlite:tmp/rag.sqlite`, `make rag-bench STORE=sqlite:tmp/rag.sqlite`,
`make tools-test`, `make validate`, `make site-build` on an Apple M4 Pro, the sqlite store
synced before the pass. The hybrid gain is the stored vector norms and the query-embedding
cache; the keyword gain is noise.

### What the pass fixed, by the review's own list

Performance: cosine over `Float32Array` views with stored norms (`store.ts`, `embed.ts`,
`hybrid.ts`); a bounded query-embedding cache and `storeInfo` once per store stamp (`lane.ts`);
`versionOf`, `stampOf` and the OpenAPI schema memoised (`server.ts`, `openapi.ts`); auto
reindex writes only the pages it cut (`reindex.ts`, `site-rag.ts`); `Session.candidates`
not computed for a lane that discards it.

Security: the reindex lock in `rag/lock.ts` (`wx` create, pid liveness, owner-checked
release, no raw `ENOENT`), taken by `rag-sync` and now by `rag-fetch`'s install; `fetch` opens
and validates `.download` as a store before the rename; store rows validated on read
(relative path, no `..`, no NUL, vector width against `dim`); errors name paths relative to
the root; JSON depth capped on stdio as on HTTP (`depthOf`, 32, -32600); the 429 slot
released on the call's `finally`; `GET /tools` rejection handled; Swagger assets pinned with
sha384 `integrity`; the nightly eval step under `shell: bash` so a piped recall miss fails the
job; the publish job never cancelled mid-run. `ATLAS_RAG_REINDEX=auto` is still a write
reachable from a read tool; it stays opt-in and is listed in the env table.

Accuracy: the CLI runs `argProblem` before dispatch, so `maxLength`, `pattern` and `enum`
refuse on every surface with one text; `rankLanes` in `rag/lanes.ts` is the one ranking
pipeline for `lane.rank` and `eval.ts`; `cosine` refuses a width mismatch instead of sorting
NaN, and the lane falls back on it; `brief.matches` says 3.

Smells: `sha256Hex`, `headerFingerprint`, `checkRecorded`, `storeArgOf`/`embedArgOf`,
`wholeOf`/`numberOf`/`oneOf` live once in `rag/setup.ts`; the fallback vocabulary in
`rag/failure.ts`; `isObject` imported from `lib/data-json.ts` everywhere; `failureOf` in
`mcp/errors.ts` is the one map from an error to its RPC code, HTTP status and exit code;
`OpName`, the read order, the boolean and global flag sets and the `--store`/`--embed` flags
built from the operation table; `createHandler` split into guards, route, body and dispatch;
`reindex`, `fetch run` and `docsOf` split into named stages; the lane↔reindex cycle and its
dynamic import gone; dead re-exports and `checkArgs` removed; `Relation` in `kb/record.ts`.

DX: `STORE=` and `EMBED=` read once for every rag target and `rag-probe` honours `EMBED`;
`rag-ready` depends on the install stamp; the limits in `mcp/limits.ts` feed the help, the
OpenAPI page and the tests; `docs/concepts/retrieval-contract.md` names `rag.sqlite`, lists
every environment variable and the files an operation touches; the README installs and pulls
the model before the first `kb.mjs` call; HANDOVER counts the gates from `gates.json`.

### The review of the diff

One read-only Opus pass over `git diff 9d99d31..HEAD`, correctness and security. Nothing high.
Two medium findings, both fixed in `38350e3`:

| # | Where | Finding | Status |
| --- | --- | --- | --- |
| R1 | `tools/src/rag/lane.ts` | `rankLanes` ran outside the lane's `try`, so a store whose vector width differs from the embedder's crashed `atlas_find` (500 / -32603) where the old `cosine` scored it; the lane now falls back to keyword with `the store records another embedder than the one asked for`, the width error on stderr | fixed, with a lane test |
| R2 | `tools/src/rag/fetch.ts` | `install` removed the store and its WAL and renamed the download over it without the reindex lock, so a running reindex or sync could lose writes; install now takes `lockStore` around the swap and a held lock is a refusal with the `LOCK_HELD` text | fixed, with two fetch tests |

Low, fixed in the same commit: `--fields "kind, band"` was refused because the CLI's array
coercion stopped trimming; the CLI and the HTTP query reader now both trim each item. Low and noted, carried to [backlog.md](backlog.md): the lock's
one-hour takeover of a live pid and its pid-only release; `site-rag.ts` trusting the paths in
an existing `docs.jsonl`; a 413 that can wait the full linger when `end` was already queued;
`READ_ORDER` without a completeness check; `callGet` building the whole JSON record under the
ceiling; the lock refusal naming a store outside the tree by a `../` path; and the smells left
(`messageOf`, `normOf`, `NO_STORE` and the query coercion each written twice, re-exports kept
for tests, a digest round trip in `fetch`'s `matchOf`).

### What stays open

F8 (the server's 1.0 GB RSS) is closed in the final plan's step 1, below; the Swagger
SRI item above is closed; `qwen3-embedding:8b`, `make mcp-inspect` and the six-minute hook
stand as listed.

## The final plan's closure

Run 2026-11-09 as step 1 of [completion-0.2.0-final.md](completion-0.2.0-final.md).

| # | Finding | Measurement | Closure |
| --- | --- | --- | --- |
| F8 | MCP server RSS about 1.0 GB after five finds | A warm server holds about 900 MB resident with 695 MB of heap committed and 262 MB of it live. The parsed page trees take 85 MB, the keyword index 74 MB, what cutting the retrieval set leaves cached 73 MB, the vectors 37 MB as `Float32Array` plus 12 MB of row objects, node, compiled code and sqlite about 150 MB; the rest, about 430 MB, is garbage and headroom V8 keeps after the first find, which allocates about 9 GB while parsing 9 MB of markdown (a sampling allocation profile puts 6.4 GB in `parsePage`). Keeping the vectors in sqlite would save 37 MB at most. | `compactHeap` in `tools/src/mcp/server.ts`: one synchronous major last-resort collection, run in `Atlas.call`'s `finally` only when the lane's `loads` counter moved during the call (the store's vectors read or a retrieval set cut), about 65 ms once per load; a collection frees only what nothing references, so the five bench queries' answers are byte-identical before and after. `make rag-bench MCP=1` measures 642.8 MB (the probe alone 633 to 648 over five runs). Peak memory during the first find is unchanged; the budget stays 2,100 MB. |

