# Software Design Atlas

A cross-linked reference of **255 software design patterns, 40 design case studies, 51
themes, 45 hazards, 36 principles, 10 cloud capabilities and 10 product comparisons — 447
pages in all**, written to be learned from: every page answers the same questions in the
same order, and every page says how it relates to its neighbours.

Live at **https://odere-pro.github.io/software-design-atlas/**. Formerly `patterns-kb`.

## What you'll find

| Kind | What it is |
|---|---|
| **Patterns** | the mechanisms — GoF, concurrency, caching, distributed systems, enterprise integration |
| **Designs** | worked case studies: system-design and low-level-design katas, arguing the hard sub-problems |
| **Themes** | narratives that cut across patterns (CAP, streaming, traffic spikes, auth) |
| **Hazards** | anti-patterns, and what they cost |
| **Principles** | design maxims (SOLID, DRY, KISS, YAGNI) — including how each fails when overapplied |
| **Capabilities** | categories of managed cloud service, mapped across AWS/Azure/Google Cloud and back to the patterns they package |
| **Comparisons** | one product decision each: the managed services and open-source contenders side by side, and the conditions that decide |

Every page of a kind carries the same blocks in the same order — a pattern is always
`description → explain → structure → variations → tradeoffs → usage → examples → usecases →
sketch → relationships`, with "In the wild", "Operating it", "Where it shows up" and a
self-check before the last when it has them.
Same question, same place, on every page: that is what makes it readable as a course rather
than a pile of articles.

## Three ways to use it

- **Browse the site.** Build it with `make site-build` and open `site/dist/index.html`, or
  read it live: one hub per area, each row with a one-line essence, a practiced mark and a
  favourite star. The built site works offline from its folder; no server needed.
- **Search by name or tag.** Type a page's name or a tag — "circuit breaker", "resilience" —
  and the search box lists the pages that carry it. To search by symptom ("one slow
  dependency blocks my threads"), use `kb.mjs find`, below.
- **Follow the relationships.** Every page ends with typed neighbours — `combines-with`,
  `alternative-to`, `prevents-hazard` — each with a note saying why. The sidebar's
  **From Pattern to Product** link (`map/stack.html` on the site) lists every pattern beside
  the cloud product that sells it.

## From a terminal

`scripts/kb.mjs` searches the full prose of every page and returns clean text, so you never
have to open a page whole. The pages themselves are markdown under [`docs/`](docs/README.md).
On a fresh clone run `make install` once first: `kb.mjs` exits 2 without it.

```bash
node scripts/kb.mjs find "one slow dependency blocks my threads"   # symptom → pattern
node scripts/kb.mjs get circuit-breaker --block usage              # one block, ~180 tokens
node scripts/kb.mjs related circuit-breaker                        # typed neighbours + notes
```

Every claim has an id, so it can be cited precisely: `…/circuit-breaker.md#tradeoffs-con-2`.
Programs read a page as JSON, with `node scripts/kb.mjs record circuit-breaker` or the site's
`<page>.json`; what they can rely on is in the
[retrieval contract](docs/concepts/retrieval-contract.md).

An agent that speaks MCP gets the same answers as tools: `make mcp` serves them over stdio and
`.mcp.json` registers the server. `make rag-ready` builds the vector store (`tmp/rag.sqlite`) with a
local embedder, Ollama's `qwen3-embedding:8b` by default (run `ollama pull qwen3-embedding:8b` first, 4.7 GB;
on a GPU the first sync takes about 20 minutes, on a CPU hours), `nomic-embed-text` as the light
alternative (`EMBED=ollama:nomic-embed-text` on any target, 274 MB), or any OpenAI-compatible server such as
llama.cpp or LM Studio at `ATLAS_EMBED_URL`, and `make mcp` picks it up when present, opening the
hybrid lane. Nothing leaves the machine. A program that speaks HTTP calls the same tools as JSON
routes with `make http`, on `127.0.0.1:8787` by default; `/openapi.json` describes the routes
and `/docs` opens them in Swagger UI. The same server speaks MCP at `/mcp`, for a client that
takes a URL. The [tools reference](docs/reference/tools.md) shows every operation with one call
on each surface and what it answers, `node scripts/kb.mjs <op> --help` prints one operation's
flags, `node scripts/kb.mjs spec --json` the whole table, and
`make mcp-inspect` opens the MCP server in the MCP Inspector. `make mcp-dev` serves MCP at
`http://127.0.0.1:8788/mcp` and restarts when you save a source file. After you change a page,
`node scripts/kb.mjs reindex <id>` (or `atlas_reindex`, or a writer's `--reindex`) re-embeds
only what changed, so the hybrid lane answers from the change.

## The retrieval system, in brief

Retrieval:

- A hybrid search lane: keyword plus vector, confidence-gated fusion, a case-study slot.
- Vector stores in sqlite or a JSON file, synced incrementally by document hash.
- Local embedders: Ollama models and any OpenAI-compatible server; nothing leaves the machine.
- Default embedder `qwen3-embedding:8b`; `nomic-embed-text` as the light option and the nightly's.
- One summary document per page in the corpus; a long document splits at paragraphs.
- A store records its embedder and model digest; a mismatch refuses or falls back to keywords.
- `reindex` brings the store level with the pages from any surface; every writer takes `--reindex`.
- `make rag-ready`: probe, corpus, sync and eval in one idempotent target.
- Embedder requests time out and retry; `ATLAS_EMBED_TIMEOUT_MS` sets the wait.
- A reindex lock with pid liveness, shared by sync and fetch.

Surfaces:

- One operation table serves the CLI, HTTP (`kb-http/1`) and MCP (`kb-mcp/1`), over stdio or by
  URL at `/mcp`, with one payload and one error table, held by a parity test.
- HTTP: OpenAPI 3.1, Swagger UI with subresource integrity, a bearer token off loopback,
  request limits (400, 401, 403, 413, 414, 429).
- MCP: instructions in the handshake, tool annotations, a compact `atlas_find` envelope with
  typed output, a size ceiling per tool and per path through them, calls side by side with
  cancel and progress, the store reloaded after a sync without a restart.
- A generated tools reference whose examples run on every surface.
- Every tool argument bounded; every tool answer budgeted.

Measurement:

- A search oracle of 157 cases: 41 core, 16 paraphrases and five blind sets of 20.
- Recall floors per lane and set, with a per-embedder key (`hybrid@<embedder>`); floors only rise.
- Blind sets are append-only, held by the search-oracle gate against HEAD.
- Budgets for latency, store size and MCP memory, measured by `make rag-bench`.
- A bake-off of ten local embedders on all seven sets, with sync time and store size.
- Four fusion and vocabulary rules judged on a blind set and recorded; one kept.

Content:

- Examples and use-case blocks on all 397 non-theme pages, with a sceptic review pass over each.
- A gate against items shared across pages.
- System-design requests reach the case studies.

Operations:

- A nightly workflow syncs with Ollama in a service container, judges the floors, and publishes
  the store with its sha256 to the release; an `embed` dispatch input.
- `make rag-fetch` pulls the published store by corpus fingerprint and verifies its hash.
- A release workflow on `v*` tags; the deploy smoke check validates the corpus header.
- Workflow pins and an install policy, gated.
- The MCP server compacts its heap after a load, about 640 MB resident with the light embedder.
- A retrieval contract page, a runbook, an environment-variable table and by-hand test rows for
  every surface.

## Licence

The code is under the [MIT licence](LICENSE): `tools/`, `site/`, `scripts/`, `.claude/`,
`.githooks/` and `.github/`. The content, meaning the pages and data under `docs/` with their
diagrams, is under [Creative Commons Attribution 4.0](LICENSE-CC-BY-4.0) (CC BY 4.0). You may
copy, adapt and share it, commercially too, as long as you give credit:

> [Software Design Atlas](https://odere-pro.github.io/software-design-atlas/) by Oleksandr
> Derechei, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

A code sketch inside a page may also be used under the MIT licence.

---

Your practiced and favourite marks stay in `localStorage`; nothing leaves your machine.
Contributing — the page format, the build, how to add a page — is covered in
[.claude/rules/markdown-authoring.md](.claude/rules/markdown-authoring.md); `make gen` and
`make validate` are the loop.
