# Completing the retrieval system: 0.1.0 to 0.2.0

Status: approved 2026-11-09 and done: every phase landed that day, the bake-off's last row
(`qwen3-embedding:8b`) was measured on 2026-11-10, and the last 20% is
[completion-0.2.0-final.md](completion-0.2.0-final.md), also done. As planned: phases 0, 1, 2, 4 (gates, fetch) and 5 landed the same day, the
bake-off ran; phases 3b (one interface on three surfaces) and 3c (reindex on demand)
and 3d (live documentation: OpenAPI, Swagger UI, MCP annotations, a generated tools
reference whose examples are tests) were added at the owner's request the same day. The plan is executed in order of its phases; each phase ends with a
commit and a fast-forward of local `main`. Owner decisions are recorded in Context.

## Context

The Atlas is 448 KB pages that render to a site and index into a retrieval system: a
12,102-document corpus (`make rag`), a sqlite vector store synced by an embedder, a
keyword lane, a vector lane, a confidence-gated hybrid, a 137-case oracle with four blind
sets and floors, and an MCP stdio server with a frozen `kb-mcp/1` contract. Version 0.1.0
is tagged locally. Hybrid holds 41/16/16/17/18/20 across core/paraphrase/blind-1..4.

What is unfinished: the only consumer surface is MCP stdio; two embedder adapters call cloud
providers (Voyage, OpenAI) that the owner does not want; nine hybrid misses remain; no
latency, memory, sync or store metrics exist; a security pass found four medium and seven
low findings; several records (HANDOVER, KICKOFF, backlog, testing page) are stale.

Owner decisions, fixed: (1) three first-class surfaces, **CLI** for local setup, **HTTP**
for application calls, **MCP stdio** for agents; (2) remove `voyage:` and `openai:`, add
one **OpenAI-compatible adapter with a configurable base URL** so llama.cpp, LM Studio, vLLM
and Ollama's `/v1` all work; (3) local embedding models **up to 8B** may be measured.
Everything runs fully local; the only network steps are `npm ci` and the optional
`make rag-fetch`.

Outcome: a 0.2.0 that an owner can clone, run locally with one command sequence, call from
CLI, HTTP and MCP, with measured and gated quality, performance and security, and records
that say only what is true.

## Standing rules for every phase

- Work in the worktree; commit exact paths; the pre-commit hook judges every commit and is
  never bypassed; ff local `main` at each phase end; no PR, no push.
- A blind oracle case (58 to 157 after phase 0) is never the target of a `solves` or synonym
  edit; a rule or vocabulary change that moves a blind set is judged on a set it never saw;
  a change is kept only if no set loses; floors then rise to counts minus one.
- Every new module has a sibling test; a new gate is five pieces (`tools/CLAUDE.md`);
  coverage floors in `tools/vitest.config.ts` only rise; no runtime dependency.
- Code comments carry no history, dates or first person. Every renamed flag, target, env
  var or path is swept with `git grep` and fixed in the same change (`.claude/rules/claims.md`).
- Fan out Opus and Sonnet subagents for independent pieces (blind set authoring, bake-off
  runs, adapter tests, doc sweeps); judge every result in the main session. Agent worktrees
  that share `node_modules` must not run `make` or `npm`.
- Checkpoint after each phase: `make validate`, `make tools-test`, `make site-build` green.

## Phase 0: the judge and the honest records (first, before any rule changes)

1. **Fifth blind set.** A Sonnet agent with the brief at `plans/retrieval-quality.md`
   (blind-set section: target ids excluded, no title word, never run `find`, never open the
   oracle, synonyms or scorer, 12–25 words, kind mix 6 patterns / 4 hazards / 7 case studies
   / 3 principles) writes 20 cases over pages no case targets. Append as cases 138–157,
   shape `{ "q", "within": { "<id>": 3 }, "via": "hybrid", "set": "blind-5" }`.
   Code: `SETS` in `tools/src/gates/check-search-oracle.ts` (+ header comment),
   `check-search-oracle.test.ts` (list appears four times), `tools/src/rag/eval.test.ts`
   if it names sets, `docs/data/gates.json` protects text "blind-1 to blind-5", then
   `make gates`; `docs/reference/triage.md` rag-eval section; `docs/data/search-oracle.json`
   note and `updated`. Measure once with committed code (`make rag-eval` all lanes), record
   "Fifth blind set" in `plans/retrieval-quality.md`, set `blind-5` floors to counts minus one.
2. **Stale counts now.** `HANDOVER.md:21` says "117-case"; the oracle holds 137 (157 after
   step 1). Recount every "137", "four blind sets", "58 to 137" in HANDOVER.md, plans/*.md,
   `plans/handover/KICKOFF.md`.

## Phase 1: local-only embedders and the one-command local run

Files: `tools/src/rag/embed.ts`, `embed.test.ts`, `fetch.ts`, `fetch.test.ts`, `sync.ts`,
`eval.ts`, `Makefile`, `.github/workflows/rag-nightly.yml`, new `tools/src/rag/probe.ts`.

1. **Adapter swap** in `embed.ts`: delete `voyageEmbedder` and `openaiEmbedder` (lines
   ~255–267) and their `SCHEMES` rows; add `compatibleEmbedder(model, env)` over the existing
   `hostedEmbedder` with batching at 32 like `ollamaEmbedder`. Spec stays
   `openai-compatible:<model>`; the URL never rides in the spec because `embedderOf` splits
   on the first colon and Ollama tags contain colons. Base URL from `ATLAS_EMBED_URL`
   (default `http://localhost:11434/v1`), optional bearer from `ATLAS_EMBED_KEY`. **Keep the
   native `ollama:` adapter**: `/v1/embeddings` has no `options.num_ctx`, and losing the
   8192 window reintroduces silent truncation of ~3,700-token documents. Document that a
   llama.cpp or LM Studio server needs a context of at least 4,096.
2. **One default**: `export const DEFAULT_EMBED = 'ollama:nomic-embed-text'` and
   `DEFAULT_MODEL` in `embed.ts`; `fetch.ts` default, `server.ts` help text, `embed.test.ts`
   `SMOKE_MODEL`, `fetch.test.ts` read it. Makefile gains `RAG_EMBED ?=` and `RAG_STORE ?=`
   used by `rag-fetch`, `rag-ready`, `mcp`, `http`. A test asserts the Makefile line equals
   the constant. `rag-nightly.yml` pulls `"${EMBED#*:}"` instead of the literal.
3. **`make rag-probe`** (`probe.ts`, GateSpec): embeds one query and one document, prints
   dims, ms and URL; exit 1 with the remedy (`ollama pull <model>`, or `ATLAS_EMBED_URL`
   points at a server that answers); exit 2 on a bad spec. `rag-ready` runs it first so a
   missing model fails in seconds, not after `make rag`.
4. **Sync timing**: `sync.ts` summary gains ` in <s>s (<docs/s>)`; `sync.test.ts` updated.
5. **Claims sweep** for voyage/openai/VOYAGE_API_KEY/OPENAI_API_KEY (from `git grep -n -i
   "voyage\|openai"`): `HANDOVER.md`, `Makefile:174`, `docs/concepts/retrieval-contract.md`,
   `docs/reference/triage.md` env table (two rows become `ATLAS_EMBED_URL`,
   `ATLAS_EMBED_KEY`), `plans/handover/KICKOFF.md`, `plans/rag-corpus.md`,
   `plans/retrieval-quality.md`, usage lines in `eval.ts` and `sync.ts`. KB content pages that
   mention OpenAI as a product stay.
6. **Documented fresh-clone path** in `retrieval-contract.md` "From kb.mjs" and README:

   ```bash
   ollama pull nomic-embed-text   # or start llama.cpp / LM Studio and set ATLAS_EMBED_URL
   make install
   make rag-ready                 # rag-probe → rag → rag-sync → rag-eval into tmp/rag.sqlite
   ATLAS_RAG_STORE=sqlite:tmp/rag.sqlite node scripts/kb.mjs find "one slow dependency blocks my threads"
   ```

   `make rag-fetch` becomes the shortcut when a release exists; `rag-ready` is the offline path.

## Phase 2: the hybrid lane behind the CLI

Today `scripts/kb.mjs` and `tools/src/kb/cli.ts` never read `ATLAS_RAG_STORE`; `cmdFind` is
keyword-only; the hybrid lane lives in `Atlas.hybridFind` (`tools/src/mcp/server.ts`
~598–643) with `Atlas.vectors`, `storeInfo`, `defaultLane`, `rag`.

1. **Extract `tools/src/rag/lane.ts`**: `class HybridLane { vectors(storeArg); storeInfo();
   rank(q, session: SessionLike, filters, limit) → { store, fallback, settings, pages } }`.
   `server.ts` keeps `hitOf`, the envelope, `citeFooter`; `Atlas` owns a `HybridLane`.
   Behaviour-preserving: `golden-output/kb-mcp-1.json` must not change. Move the stale-store,
   embedder-mismatch and timeout-fallback cases from `server.test.ts` to `lane.test.ts`.
2. **CLI flags** in `tools/src/kb/spec.ts` for `find`: `--lane <keyword|hybrid>`,
   `--store <spec>`, `--embed <spec>`, with env fallback `ATLAS_RAG_STORE`/`ATLAS_RAG_EMBED`;
   a store present makes hybrid the default lane. `RunOptions` gains `env`; `main` passes
   `process.env`; `cmdFind` loads the lane by dynamic `await import('../rag/lane.js')` so
   `node:sqlite` stays out of every plain `kb.mjs get` and no import cycle with `eval.ts`
   forms. Text mode prints one trailing `lane: hybrid — store …, fresh` or `lane: keyword —
   fallback: <why>` line; `--json` prints the `kb-mcp/1` find envelope.
3. **Contract**: `kb-cli-1.json` `$defs.find` gains a third `anyOf` branch `$ref`'ing
   `kb-mcp-1.json#/$defs/find` (allowed within the major); `KB_GOLDEN=update make tools-test
   T=evolution`; `json-contract.test.ts` covers the branch.
4. Tests in `cli.test.ts` (hybrid over a `file:` store synced with `hashEmbedder`, as
   `mcp-surface.test.ts` does; `--lane hybrid` without a store falls back and says why;
   `--lane x` exits 2; env precedence). Docs: `retrieval-contract.md`, `triage.md` "Read by",
   `.claude/skills/kb-find/SKILL.md`, README, `scripts/CLAUDE.md`.

## Phase 3: the HTTP surface (`kb-http/1`)

Plain REST per tool, JSON in and out, on `127.0.0.1`. MCP Streamable HTTP is not built:
agents have stdio; a stateless `POST /mcp` JSON-RPC route is a twenty-line optional last step
over the same dispatcher. New `tools/src/mcp/http.ts` + `http.test.ts`, Node built-ins only.

- `createHandler(atlas, opts)` testable on port 0; `serveHttp(argv, io, env)`; `main`.
  Extract shared `--root` parsing from `server.ts` into `rootOf()`.
- Routes: `GET /` info `{ name, version, contract: 'kb-http/1', tools: 'kb-mcp/1' }`;
  `GET /tools` (= `tools/list`); `POST /tools/<name>` JSON body → `atlas.call`;
  `GET /tools/<name>?q=…` with schema-driven coercion so `curl` works; `GET /healthz`.
- Statuses: tool `isError` → 422 with the `ToolResult` unchanged; `-32602` → 400; unknown
  tool → 404; non-JSON → 400; other throw → 500 `internal error`; 405 with `Allow`;
  413 over `MAX_BODY_BYTES`; 414 over 8 KiB URL. Error body is the JSON-RPC error object.
  Success body is the `ToolResult`, so `tool-budgets.json` already bounds it.
- **Security checklist (must all hold, each a test)**: loopback bind by default;
  `ATLAS_HTTP_HOST` other than loopback requires `ATLAS_HTTP_TOKEN` or exit 2; bearer compared
  with `timingSafeEqual`, never logged; `Host` header must match the bind or 400; no CORS
  unless `ATLAS_HTTP_CORS` names origins, never `*` by default; `Origin` not listed → 403;
  body cap enforced on `content-length` and on the stream; `requestTimeout` 30 s,
  `headersTimeout` 10 s; JSON depth cap 32; args through the same `checkArgs`
  (`maxLength`, `pattern` from phase 4); concurrency cap on `tools/call` with 429; no store
  or root from the request; one stderr line per request without bodies unless
  `ATLAS_HTTP_LOG=bodies`; graceful `SIGINT`/`SIGTERM` close.
- Contract: add `http: 'kb-http/1'` to `CONTRACTS` and `SCHEMA_BASES`
  (`tools/src/contract/contract.ts`, header says "six contract ids"; fix the count),
  `schema/kb-http-1.json` with `$defs.info`, `error`, `toolResult` and `$ref`s into
  `kb-mcp-1.json`; freeze; `http-surface.test.ts` like `mcp-surface.test.ts`.
- Makefile `http` target beside `mcp` (same store autodetect); `.claude/launch.json`
  `atlas-http` on 8787; docs: `retrieval-contract.md` "Over HTTP", `triage.md` env rows
  `ATLAS_HTTP_*` and failure bullets, README, `tools/CLAUDE.md` "the MCP and HTTP servers".
- Unverified: whether the site build lists schema files explicitly (check `tools/src/site/`).

## Phase 3b: one interface on three surfaces (owner's requirement, 2026-11-09)

CLI, HTTP and MCP expose the same eight read operations with the same names, arguments,
validation, payloads and error semantics; the CLI keeps its authoring and maintenance
commands (`backlinks`, `refs`, `validate`, `graph`, the writers) as a documented superset.

- **One operation table.** `TOOLS` in `tools/src/mcp/server.ts` moves to `tools/src/kb/ops.ts`
  (name, arguments with `minLength`/`maxLength`/`pattern`, description, handler); MCP,
  HTTP and the CLI's `spec.ts` read-command entries are built from it, so a flag and a tool
  argument cannot drift. `atlas_<op>` is the MCP name, `/tools/atlas_<op>` the route,
  `kb.mjs <op>` the command.
- **Same arguments.** The eight operations below plus `reindex` (Phase 3c). The CLI gains `--limit` (`--n` stays as an alias) and `kb.mjs doc <id>`
  (the MCP `atlas_doc` reader moves to a shared module both call). `--lane`, `--store`,
  `--embed` exist on all three (`lane` already does on MCP; the store and embedder stay
  operator-side env on HTTP and MCP, flags on the CLI).
- **Same payloads.** `kb.mjs <op> --json` prints exactly the JSON the MCP tool returns as its
  text and the HTTP body carries: `find --json` prints the `atlas_find` envelope on every
  lane (allowed by the branch `kb-cli/1` gained); the other operations already share bytes
  because the MCP tool runs the CLI in-process.
- **Same errors, one table** in `docs/concepts/retrieval-contract.md`: refused call (CLI exit 2,
  MCP `-32602`, HTTP 400), content refusal (CLI exit 1, MCP `isError`, HTTP 422), crash (CLI
  exit 2 with the message on stderr, MCP `-32603` `internal error`, HTTP 500).
- **Held by** `tools/src/contract/surface-parity.test.ts`: for each operation and a fixed set of
  arguments over the record fixture, the CLI's `--json` stdout, the MCP `content[0].text` and
  the HTTP body parse to deep-equal JSON; each error class maps as the table says; every
  `TOOLS` entry has a CLI command and every CLI read command outside the superset list has a
  tool. The 80% review checks this test exists and passes.

## Phase 3c: reindex on demand (owner's requirement, 2026-11-09)

A ninth shared operation, `reindex`, so an agent or a person who changes a page can bring the
vector store up to date from the same surface they wrote from, without `make`.

- **What it does**, in-process and in this order: cut the corpus again from `docs/` with
  `readRag(root)` and write it with `writeRag` (seconds; the fingerprint changes only if a
  document did), then `sync()` into the configured store with the configured embedder: a
  document whose sha256 is unchanged is skipped, a changed or new one is embedded, a gone one
  is removed. With `ids`, only those pages' documents are cut and synced (their removals
  included); without, the whole corpus. `dry: true` reports the counts and embeds nothing.
- **Parameters** (same on all three surfaces): `ids` (optional list of page ids), `dry`
  (optional boolean). The store and embedder are the operator's (`ATLAS_RAG_STORE`,
  `ATLAS_RAG_EMBED`, or `--store`/`--embed` on the CLI), never a request's.
- **Answer**: `{ fingerprint, store, embedder, added, changed, removed, unchanged, seconds,
  fresh: true }`, the `countsLine` numbers the sync already prints; a refusal names the page
  that could not be cut (the corpus's own finding) or the embedder that did not answer.
- **Surfaces**: `kb.mjs reindex [<id>…] [--dry]`; `atlas_reindex`; `POST /tools/atlas_reindex`.
  It is the first operation that writes, so: on HTTP it requires `ATLAS_HTTP_TOKEN` even on
  loopback and is refused (403) without one; it runs single-flight (a second call while one
  runs answers 409 on HTTP, a refusal on MCP and the CLI) through a lock file beside the
  store; its HTTP request timeout is its own (`ATLAS_HTTP_REINDEX_TIMEOUT`, default 600 s),
  not the 30 s of a read; the `tool-budget` gate budgets its answer like any other.
- **Closing the loop for writers**: every `kb.mjs` writer (`set`, `explain`, `examples`,
  `usecases`, `wild`, `production`, `link`, `unlink`, `new`) gains `--reindex`, which runs
  `reindex` for the page(s) it wrote when a store is configured; the after-write hook advises
  `kb.mjs reindex <id>` after an edit under `docs/` when `tmp/rag.sqlite` exists. The hybrid
  lane keeps answering from a stale store and keeps saying so (`fresh`, `staleDocs`); with
  `ATLAS_RAG_REINDEX=auto` it reindexes the stale pages before answering when `staleDocs` is
  at most 200 (one page is about 27 documents), so a single edit costs one call about a
  second, and a wholesale change still waits for an explicit reindex.
- **Store contract**: the store meta records the fingerprint, embedder and, from this phase,
  the embedder model's digest when Ollama reports one (risk 3); `make rag-fetch` and
  `rag-publish` are unchanged. `kb-mcp/1` gains the tool (additive), `kb-cli/1` the
  command's answer, `kb-http/1` nothing. Golden copies regenerate on purpose.
- **Held by**: `reindex.test.ts` (file store, hash embedder: add, change, remove, ids filter,
  dry, lock held, refusal), the parity test of Phase 3b over the new operation, an HTTP test
  for 403 without token and 409 while running, and the budget shape.

## Phase 3d: live documentation for the three surfaces (owner's requirement, 2026-11-09)

Every surface documents itself from the one operation table of Phase 3b, in the form its
readers already know, and every example in the documentation is executed by a test.

- **HTTP: OpenAPI 3.1.** `GET /openapi.json` is generated at request time from the operation
  table: one path per operation (`/tools/atlas_<op>`) with `get` (query parameters) and
  `post` (JSON body), each parameter carrying the same JSON Schema the MCP tool declares
  (`minLength`, `maxLength`, `pattern`, `description`), responses 200 (the ToolResult
  schema, `$ref` into `kb-mcp-1.json`), 400, 404, 413, 422, 429 and 500 with the
  `kb-http/1` error schema, `securitySchemes.bearer` and the `info` block with the version
  and the contract names. `GET /docs` serves a small HTML page that loads Swagger UI from a
  pinned CDN version (the server stays dependency-free; the browser loads the UI) with "Try
  it out" against the same origin; `GET /docs` is listed in `/` and the OpenAPI document is
  also written by the site build to `site/dist/openapi.json`, so the hosted site documents
  the API a local `make http` serves. Held by `openapi.test.ts`: the document validates
  against the OpenAPI 3.1 schema (vendored under `tools/src/contract/schema/` like the other
  schemas, fetched once and pinned by hash), every operation appears exactly once, every
  parameter name equals the tool argument, and the examples below answer as recorded.
- **MCP: the tool list is the document.** `tools/list` already carries every tool's
  description and `inputSchema`; this phase adds `annotations` (`readOnlyHint`,
  `destructiveHint: false`, `idempotentHint`) per the MCP specification and a documented way
  to try it: `make mcp-inspect` runs the MCP Inspector (`npx @modelcontextprotocol/inspector
  make mcp`, pinned version, a dev dependency, not a runtime one) and the reference page
  shows the raw JSON-RPC lines for a call so `make mcp` plus a pasted line is a test too.
- **CLI: generated reference and help.** `kb.mjs <op> --help` prints the operation's
  description, every flag with its rule and one example, from the table; `kb.mjs spec --json`
  prints the whole operation table (the same object the OpenAPI document and the MCP list are
  built from). A new generator, `tools/src/gen/gen-tools-reference.ts`, writes
  `docs/reference/tools.md` (stamped, `make gen`, `--check`): one section per operation
  with the parameters table, then the same call on the three surfaces in `bash` fences
  (`node scripts/kb.mjs find "…" --json`, `curl … /tools/atlas_find …`, the JSON-RPC line
  for `make mcp`) and the answer it gives over the record fixture, so the page is also the
  test oracle. A gate, `check-tools-reference` (five pieces), runs every example on every
  surface and fails on a byte that differs from the recorded answer, the way the golden
  outputs are held; `KB_GOLDEN=update` regenerates the answers on purpose.
- **Where it is linked from.** `docs/concepts/retrieval-contract.md` "The surfaces" points at
  `tools.md`, `/docs` and `/openapi.json`; the README's retrieval paragraph names them; the
  triage runbook gains "The OpenAPI document and the tool list disagree" (impossible by
  construction; the bullet says to rerun `make gen`).
- **Done when**: `curl localhost:8787/openapi.json` validates; `/docs` renders and a "Try it
  out" on `atlas_find` answers; `docs/reference/tools.md` is generated and its gate green;
  `kb.mjs find --help` shows the example; `make mcp-inspect` opens the Inspector on the
  server.

## Phase 4: security and quality hardening

Verified findings, in fix order:

1. **M4 install scripts not denied**: `package.json` `allowScripts` is a lavamoat key npm
   never reads; `Makefile:46` runs `npm ci` bare; no `.npmrc`; esbuild and fsevents have
   install scripts. Fix: `npm ci --ignore-scripts` at the stamp recipe (not a repo-wide
   `.npmrc`: `site/package.json` `predev`/`prebuild`/`postbuild` run the generators and
   post-build passes and would be silently skipped). New gate `check-install-policy`
   (five pieces): stamp recipe carries the flag; every lockfile `hasInstallScript` has an
   `allowScripts: false` row with a reason; no `.npmrc` sets `ignore-scripts=false`.
   Fix the `tools/CLAUDE.md` claim.
2. **M3 unpinned actions**: every `uses:` in `validate.yml`, `rag-nightly.yml`,
   `release.yml`, `pages.yml` is `@v4`/`@v5`; `rag-nightly.yml` runs `image: ollama/ollama`
   untagged under `contents: write`. Pin all to 40-hex SHA with `# vX.Y.Z` comment,
   `ollama/ollama:<tag>@sha256:<digest>`. New gate `check-workflow-pins` (five pieces).
   Split the nightly's publish into its own job so `contents: write` is scoped (L6).
3. **M2 fetch**: `fetch.ts` `get()` has no `signal`, no size cap, no checksum, then opens
   the bytes in `node:sqlite`. Add `AbortSignal.timeout`, `MAX_STORE_BYTES` 256 MiB on
   header and stream, fetch `<asset>.sha256` and verify before `renameSync`. New
   `tools/src/rag/publish.ts` names the asset with the existing `assetName`, writes the
   `.sha256`, and the nightly uploads both, removing the duplicated sed. Tests for each.
4. **M1 `atlas_record {id:"--all"}`** passes a flag into `kb()` (server.ts:378) and
   `cli.ts:487` `flag('all')` returns 448 records. **L1 no `maxLength`.** Fix: `Prop` gains
   `maxLength` and `pattern`; `checkArgs` enforces; `kb()` refuses any value starting with
   `-`; `textArgument` in `kb-mcp-1.json` gains the two optional keys (key gain within the
   major; regenerate golden on purpose). Tests: every string prop has `maxLength`; `--all`,
   `--json` ids → `-32602`.
5. **Budgets for every tool**: `check-tool-budget.ts` gains `over: "none"`, shapes for
   `atlas_record`, `atlas_doc`, `atlas_resolve`, unfiltered `atlas_ls`, whole-page
   `atlas_get`, and a finding for any tool no shape names. Measure, write ceilings, update
   `gates.json` protects text.
6. **L2** own line splitter in `protocol.ts` with `MAX_LINE_BYTES` 1 MiB (→ `-32600`);
   **L3** compute the `docs/` stamp once per `handle()`; **L4** fallback carries a
   classified reason, provider bodies and absolute paths go to stderr only, `-32603` answers
   `internal error`; **L5** `sync.ts` confines `row.path` under `ragDir`.
7. **Debt**: `isObject` duplicated nine times → one export in `tools/src/lib/data-json.ts`;
   `helpText` names `OLLAMA_HOST`, `ATLAS_EMBED_URL`, `ATLAS_EMBED_KEY`, HTTP flags.

Verified non-findings, no change: prototype pollution (`Object.hasOwn` + `Map`), concurrency
(stdio awaits each line), store file mode.

## Phase 5: metrics

New `tools/src/rag/bench.ts` + `bench.test.ts` (offline with `file:` store and `hash`),
`make rag-bench STORE= EMBED= [OUT=tmp/rag-bench.json]`. Extract the per-case ranking
closure from `eval.ts` into an exported function both programs call.

- Warm p50/p95/max per lane over the oracle queries; the embed round trip reported
  separately; sync seconds and docs/s (from phase 1); store bytes, vectors, dims; MCP server
  RSS after `initialize` + five `atlas_find` via `ps -o rss=` (no new tool, contract frozen).
- Output `{ version: 1, measured, corpus: { fingerprint, docs }, embedder, store, sync,
  latencyMs: { keyword, vector, embed, hybrid }, mcp: { rssMb } }`.
- `docs/data/rag-budgets.json` with ceilings set from the first measurement (proposed:
  keyword p95 ≤ 200 ms, hybrid p95 ≤ 1,000 ms with the default local embedder, RSS ≤ 1 GB,
  store ≤ 250 MB); `--budgets` fails above; run by the nightly after eval and uploaded as an
  artifact, not in `make validate` (shared-runner timing is noisy).
- Record in a new **"Numbers"** section of `HANDOVER.md` (counts per lane and set, latency,
  store, RSS, sync, date, machine) and beside the bake-off table.

## Phase 6: retrieval quality

1. **Bake-off** (one store per model, named by `assetName`, same fingerprint). Candidates:
   `nomic-embed-text` (baseline), `mxbai-embed-large`, `bge-m3`, `snowflake-arctic-embed`,
   `snowflake-arctic-embed2`, `embeddinggemma`, `qwen3-embedding:0.6b/4b/8b` (verify exact
   tags with `ollama pull`; add a `kind`-aware query prefix in `ollamaEmbedder` only if a
   model card requires one). Per model: `/usr/bin/time -l make rag-sync`, `make rag-eval`
   (keyword line is the control and must be identical), `make rag-bench`, one no-op re-sync
   proving `+0 ~0 -0`. **Decision rule**: highest hybrid total that loses no set versus
   nomic; ties to the smaller model; a model over the hybrid p95 budget is out. Record the
   table in `plans/retrieval-quality.md` and `plans/rag-corpus.md`; propagate the winner
   through `DEFAULT_EMBED` only; floors rise for the default. **Nightly on CPU**: time one
   `workflow_dispatch` with an `EMBED` input; if the sync exceeds 25 min the nightly keeps the
   small default and the larger winner is held by a second floors key
   (`hybrid@<embedder>`, `laneAndSet` in `eval.ts` learns the suffix) judged on the owner's Mac.
2. **Five vocabulary gaps** (leader-election, claim-check, cache-stampede, deadlock,
   backpressure), judged on blind-5, kept only if no set loses, in order: (a) the new
   embedder; (b) generic near-synonym rows in `docs/data/search-synonyms.json` written by an
   agent that has not read blind-1..4 queries, from the pages' own `solves` vocabulary, held
   by the relevance fixture's 0.005 crowding cap; (c) mechanical document expansion: each
   `solves` phrase becomes its own corpus document in `rag.ts` `docsOf` (no agent-written
   questions, which would be a disguised `solves` edit); re-sync, measure vector and hybrid.
3. **Four fusion losses** (chatty-io, god-object, thundering-herd, job-scheduler): a new
   optional `rescue` knob in `hybrid.ts` `Settings` (a page in either lane's top-3 is never
   below rank N, N ∈ {3, 5}) and its mirror (keyword top-3 kept within fused top-5);
   `--rescue` on `eval.ts`, tests, `describe()` prints it. Measure both, keep at most one,
   judged on blind-5 with the six sets holding exactly.
4. **Reranker experiment** (one measured run, then keep or delete the code): no cross-encoder
   without a runtime dep, so `tools/src/rag/rerank.ts` uses Ollama `/api/chat` with a small
   local generative model as a listwise reranker over the hybrid top-10, strict parse,
   fallback to hybrid order; opt-in `--rerank ollama:<model>` on `eval.ts`, never the MCP
   default. Bar: gains on blind-5, loses nothing, hybrid p95 within budget.

## Phase 7: the 80% checkpoint review

Runs when phases 0–5, 3b, 3c, 3d and the bake-off (6.1) are done. Scope: `tools/src/rag`,
`tools/src/mcp` (incl. `http.ts`), `tools/src/kb/cli.ts`, `tools/src/contract`,
`.github/workflows/*.yml`, `Makefile`, `package.json`, `docs/data/tool-budgets.json`,
`rag-floors.json`, `rag-budgets.json`. Method: `/code-review` at high effort on the branch
diff, `/security-review`, `make validate`, `make tools-test` coverage summary,
`make site-build`, `make rag-ready`, `make rag-bench`. Report recorded in
`plans/review-0.2.0.md` (docs/ forbids dated records), one pointer line in HANDOVER.md.

| Area | Metric | Bar |
|---|---|---|
| Performance | keyword `find` p50/p95 ms | ≤ 50 / 200 |
| Performance | hybrid p50/p95 ms, default local embedder | ≤ budget in `rag-budgets.json` |
| Performance | sync docs/s, store MB, server RSS MB | recorded; within budgets |
| Quality | oracle per lane per set vs floors | every floor held, none lowered |
| Quality | unit tests, coverage per metric | ≥ 99, not below current |
| Quality | gate count | +2 (install policy, workflow pins), gates-sync green |
| Quality | surface parity | `surface-parity.test.ts` passes for all nine operations on CLI, HTTP and MCP |
| Quality | live docs | `/openapi.json` validates against OpenAPI 3.1; `docs/reference/tools.md` generated and its gate green; every documented example executes |
| Quality | reindex | add, change, remove, ids filter, dry and lock covered; one page reindexes in about a second |
| Security | open findings by severity | 0 medium or high |
| Security | pinned `uses:`/`image:` over total | all |
| Security | install scripts denied; fetch checksum verified; HTTP checklist | yes / yes / all |

Pass bar: all rows meet their bar; golden regenerated on purpose only; `make gate
G=check-claims` green on every touched doc. Findings that fail the bar are fixed before
phase 8.

## Phase 8: records, docs, release 0.2.0

Phases 6.2 to 6.4, the deferred risk controls and this phase are written out as their own
plan, [completion-0.2.0-final.md](completion-0.2.0-final.md), so a fresh session can run the
last 20% from that file and the review report alone.

- `plans/handover/KICKOFF.md` (three blind sets → five; 58 to 117; voyage/openai task; HTTP
  "only if a host"), `HANDOVER.md` (adapters line, item 5 HTTP deferral, item 4 hosted
  embedder, Open decisions 2–4 in `plans/rag-corpus.md` recorded as settled),
  `plans/backlog.md` (threshold sweep entry, `pages.yml` dispatch, `--block solves`; verify
  then delete), `docs/concepts/testing-the-site.md` by-hand rows for CLI `find`, `make mcp`
  `tools/list`, `make rag-eval`, `make rag-fetch`, HTTP `curl`, and a re-run date.
- Run the docs-sweep skill once (a whole-behaviour change).
- Bump to 0.2.0 in `package.json`, contract header counts, `HANDOVER.md`; commit; ff main.
  Owner pushes tags `v0.1.0` and `v0.2.0` and dispatches `rag-nightly` once.

## Risk register

| # | Risk | L | I | Control today | Control added by this plan |
|---|---|---|---|---|---|
| 1 | Keyword regression from a `solves`/synonym edit | M | H | `rag-eval` gate on keyword floors, relevance fixture | blind-5 floors; mechanical-only expansion |
| 2 | Hybrid regression unseen for a day | M | M | nightly + "recall below floor" issue | bench artifact nightly; `rag-ready` in pre-tag checklist |
| 3 | Ollama retags a model, vectors drift silently | M | H | store records embedder name only | record model digest (`/api/show`) in store meta; eval refuses a mismatch |
| 4 | Store/corpus fingerprint mismatch | L | M | `fetch.ts` refuses; `fresh`/`staleDocs` in envelope | nightly fails if not fresh after sync |
| 5 | Nightly too slow with a large embedder | H if 8B | M | 60-min timeout | per-embedder floors; small default in CI |
| 6 | 8B model resource use locally | M | L | retries, 30 s batch timeout | bench records RSS; `OLLAMA_BATCH` tunable |
| 7 | Blind-set contamination by an agent that saw rules | M | H | written brief and rule | agent never sees oracle/scorer; blind sets append-only (gate compares to previous commit) |
| 8 | Single maintainer | H | H | HANDOVER, triage runbook, KICKOFF | "Numbers" section; `rag-probe` diagnoses in seconds |
| 9 | GitHub release dependency | L | M | `rag-fetch` falls back to keyword | `rag-ready` documented as primary offline path; checksum beside asset |
| 10 | HTTP surface exposure | L | H | none (stdio only) | loopback default, token on other binds, caps, checklist tests, `/security-review` |
| 11 | Supply chain: install scripts, unpinned actions, unchecked asset | M | H | none enforced | `--ignore-scripts` + gate; SHA pins + gate; sha256 verify |
| 12 | Counted claims drift (117 vs 137 already) | H | L | review | recount in phase 0 and 8; docs-sweep |

## Definition of done

- **80%** (triggers phase 7): phases 0–5, 3b, 3c and 3d landed (nine operations on three surfaces, one table, parity test green, writers carry `--reindex`, OpenAPI and the generated tools reference live and tested); bake-off table complete for ≥ 5 models and
  the default decided; hybrid ≥ 41/16/16/17/18/20 and blind-5 ≥ its first measurement;
  `make rag-bench` exists and "Numbers" is written; validate, tools-test, site-build green.
- **100%**: review passed with 0 medium/high; phase 6.2–6.4 measured and recorded (kept or
  deleted); hybrid gains ≥ 3 of the nine misses with no set lost; all records true; 0.2.0
  committed and ff'd to main; owner's tag push and first nightly done.

## Verification

- Each phase: `make validate`, `make tools-test`, `make site-build`.
- Phase 1: `make rag-probe`, `make rag-ready` by hand (time recorded); `make rag-probe
  EMBED=openai-compatible:nomic-embed-text ATLAS_EMBED_URL=http://localhost:11434/v1`.
- Phase 2: `ATLAS_RAG_STORE=sqlite:tmp/rag.sqlite node scripts/kb.mjs find "<symptom>"`
  prints the `lane: hybrid` line; `--json` validates against `kb-cli/1`.
- Phase 3b/3c: `node scripts/kb.mjs reindex circuit-breaker --json` and the same call through `atlas_reindex` and `POST /tools/atlas_reindex` answer the same counts; `kb.mjs find --json` equals the `atlas_find` text byte for byte.
- Phase 3: `make http`, then `curl -s localhost:8787/tools/atlas_find -d '{"q":"..."}'`;
  `curl -H 'Origin: http://evil' …` → 403; a 2 MiB body → 413; `ATLAS_HTTP_HOST=0.0.0.0
  make http` without token → exit 2.
- Phase 4: `make gate G=check-install-policy`, `G=check-workflow-pins`; `atlas_record
  {id:"--all"}` → `-32602`; `fetch.test.ts` checksum and cap cases.
- Phase 5/6: `make rag-eval --floors` all lanes; `make rag-bench --budgets`; the MCP tool
  `atlas_find` from this session's `software-design-atlas` server returns the hybrid envelope.
