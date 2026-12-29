---
title: Retrieval contract
description: What a program can rely on when it reads the KB from kb.mjs or the site, how the contract changes and which test holds each promise.
area: reference
owner: Oleksandr Derechei
tags: [api-design, testability]
status: stable
---

# Retrieval contract

This page is for whoever builds a reader of the KB: a crawler that collects pages from the site,
or an agent that calls `kb.mjs`. It says what you can count on, where each file is, how a call
fails, how the contract changes and which test holds each promise. The contract has seven parts:
`kb-record/1` for a page, `kb-graph/1` for the link graph, `kb-index/1` for the site's
`index.json`, `kb-cli/1` for the `--json` output of the other `kb.mjs` read commands,
`kb-rag/1` for the retrieval corpus, the pages cut into small markdown documents, `kb-mcp/1`
for the MCP server's tool list and its `atlas_find` envelope, and `kb-http/1` for the HTTP
server's routes around those tools.

## What you can rely on

A page has one JSON shape, the record, and five things hold for it.

- **One record, two ways to get it.** `kb.mjs record <id>` prints the same bytes as the site's
  `<page>.json`, so what you test on the command line is what a crawler downloads.
- **Every key is there.** A key that does not apply holds `null`, `[]` or `false`, so you read
  a key without asking whether it exists.
- **Every output fits its schema.** The record of every page and the `--json` output of every
  read command are checked against a published JSON Schema on every commit, and the check
  refuses a key the schema does not list.
- **The same pages give the same bytes.** Keys come in the order the schema lists them, lists
  come in page order, and a record holds no date: `source.sha256` changes when the page does.
- **Element ids follow position.** `tradeoffs-con-2` is the second con today, and another item
  if someone adds one above it. Cite `circuit-breaker#tradeoffs-con-2@<fp>`, where `fp` is a
  hash of the element's words, and ask `kb.mjs resolve` later whether the citation still holds.

## The surfaces

The site is at `https://odere-pro.github.io/software-design-atlas/`. Each page's files sit beside its
`.html`: `circuit-breaker.html` has `circuit-breaker.md` and `circuit-breaker.json` next to it.

| What | Get it with | Schema | Notes |
| --- | --- | --- | --- |
| A page as data | `kb.mjs record <id>`, or the site's `<page>.json` | `kb-record-1.json` | The same bytes both ways. `--block a,b` keeps only those blocks and names them in `scope`. |
| Every page as data | `kb.mjs record --all` | `kb-record-1.json`, once per line | One compact record to a line (JSON Lines), in `ls` order. On the site, fetch the records `index.json` lists. |
| A page as markdown | the site's `<page>.md` | none | The file under `docs/`, byte for byte. The record's `source.sha256` is its hash. |
| The link graph | `kb.mjs graph`, or the site's `graph.json` | `kb-graph-1.json` | Every page and every typed edge once, with both sides' notes, then the tours and the prose mentions. |
| The page list | the site's `index.json` | `kb-index-1.json` | Every built page. A page of the KB names its `record`; a hub or a map holds `null` in `id`, `kind`, `band`, `group` and `record`. |
| Search and lookup | `kb.mjs find`, `brief`, `get`, `related`, `backlinks`, `refs`, `ls`, `validate` and `doc`, each with `--json` | `kb-cli-1.json`, one definition per command | On a relation row read `verb`; `type` (and `rel` in `refs`) is an old alias. `find --json` prints the `atlas_find` envelope of `kb-mcp-1.json` on either lane. |
| A citation check | `kb.mjs resolve <ref>…` | `kb-cli-1.json`, the `resolve` definition | Command line only. Each ref comes back ok, moved, changed, ambiguous or gone. |
| A list of the site | the site's `llms.txt` | none | The llmstxt.org shape: a list of `index.json`, `graph.json`, the schemas, `openapi.json` and `llms-full.txt`, then one line per page, grouped by kind, linking its `.md`. |
| All the markdown | the site's `llms-full.txt` | none | Every page's markdown in `ls` order, each after a `<!-- kb:page id=<id> route=<route> -->` line. |
| The corpus as documents | the site's `rag/<path>.md`, or `make rag` | `kb-rag-1.json`, the frontmatter | One small markdown document per block, group or `###` section of a page, one `card.md` per page, one `summary.md` per page with its title, description and `solves` alone, and one `ask-<n>.md` per question a page lists under `asks`, with its title and the question alone. Its frontmatter names the page, block, `cite` list, `sha256` and `page_sha256`. A page's `examples` and `usecases` blocks give one document per item. |
| The corpus manifest | the site's `rag/docs.jsonl` | `kb-rag-1.json`, `#/$defs/row`, once per line | One row per document in path order, with the document's `sha256`. |
| The corpus header | the site's `rag/rag.json` | `kb-rag-1.json` | The page and document counts, the pages per kind and a `fingerprint` that changes exactly when a document does. |
| The tools over HTTP | `make http`, then `GET /tools` and `POST /tools/<name>` on `127.0.0.1:8787` | `kb-http-1.json`; a call's answer is the `kb-mcp-1.json` tool result | Local by default. The body of a 200 or 422 is the MCP tool result unchanged; any other failure is `{ "error": { "code", "message" } }`. |
| The tools over MCP by URL | `make http`, then `POST /mcp` on `127.0.0.1:8787` | `kb-mcp-1.json`, as over stdio | For an MCP client that takes a URL and starts no process: [Over MCP by URL](#over-mcp-by-url). |
| The HTTP routes, described | `GET /openapi.json` on `make http`, or the site's `openapi.json`; `GET /docs` shows it in Swagger UI | OpenAPI 3.1 | Built from the operation table when asked: one path per tool, a GET with query parameters and a POST with a JSON body, every status the server answers. The site's copy names `http://127.0.0.1:8787`, the address `make http` serves. |
| The operation table | `kb.mjs spec --json`; `kb.mjs <op> --help` for one operation | `kb-cli-1.json`, the `spec` definition | The object the MCP tool list and the OpenAPI document are built from: each operation's tool, title, description, input schema, annotations and an example. |
| The vector store brought level | `kb.mjs reindex`, `atlas_reindex`, `POST /tools/atlas_reindex` | `kb-cli-1.json`, the `reindex` definition | The one operation that writes: [Reindex](#reindex). |
| The schemas | the site's `schema/<name>.json` | the file itself | Byte copies of `tools/src/contract/schema/`. A record, `index.json` and `graph.json` each name theirs in `$schema`. |

## One interface on three surfaces

The command line, MCP and HTTP serve the same operations, built from one table,
[ops.ts](../../tools/src/kb/ops.ts): the same names, arguments, limits, payloads and errors.
`kb.mjs <op>` is the command, `atlas_<op>` the MCP tool and `/tools/atlas_<op>` the route; a
tool argument is the command's `--<arg>` flag, and the one the command reads as words
(`q`, `id`, `cite`, `doc`, `ids`) is positional.

| Operation | Arguments | Answers |
| --- | --- | --- |
| `find` | `q`, `kind`, `band`, `tag`, `limit` (5, at most 50), `lane`, `fields` | the envelope `{ lane, store, fallback, settings, hits }`, JSON always |
| `brief` | `q`, `kind`, `band`, `tag`, `theme`, `limit` (3, at most 10), `json` | the scout bundle |
| `get` | `id`, `block`, `json`, `full` | a page, or the blocks named |
| `record` | `id`, `block`, `full` | `kb-record/1`, JSON always |
| `related` | `id`, `json` | the typed neighbours |
| `resolve` | `cite` | the citation's status, JSON always |
| `doc` | `doc`, `json` | one `kb-rag/1` document |
| `ls` | `kind`, `band`, `tag`, `json`, `full` | the catalog |
| `reindex` | `ids`, `dry` | the counts of bringing the store level, JSON always |

- **The JSON is the shared payload.** `kb.mjs <op> --json` prints exactly the JSON the tool
  returns as its text, which is also the `content[0].text` of the HTTP body. A tool answers
  JSON when the call sets `json`, and always for `find`, `record`, `resolve` and `reindex`.
- **The text is each surface's own.** As text, `atlas_get` ends the blocks it returns with their
  citations, and `atlas_brief` stays under 4,000 characters; `kb.mjs` prints both in full.
- **A long answer is an outline on the servers.** An outline says what the answer holds and what
  to ask for next, and it is a result, not a refusal. It stands in for a whole page over 8,000
  characters of text or 20,000 of JSON, a whole record over 40,000, and a listing over 10,000 of
  text or 100,000 of JSON. In JSON it is `{ outline, next }`, so a program tells it from the
  document by the `outline` key. **A program that reads whole records or pages passes `full`**,
  which asks for the bytes `kb.mjs` prints. The command line always prints them, so it has no
  such flag.
- **The command line keeps a superset.** `backlinks`, `refs`, `validate`, `graph` and `spec`,
  and the writers, are `kb.mjs` alone. So are `--store` and `--embed`, which the servers take from the
  operator's `ATLAS_RAG_STORE` and `ATLAS_RAG_EMBED` and never from a request, `record --all`,
  `resolve` with several refs, `get --diagrams`, and `--n`, the old name of `--limit`.

- **Each surface documents itself from the table.** The [tools reference](../reference/tools.md)
  shows every operation's arguments and one call on all three surfaces with what it answers, made
  over the record fixture and held by **Tools reference in sync**. `kb.mjs <op> --help` prints
  one operation, `kb.mjs spec --json` the table, `GET /openapi.json` the HTTP routes and `GET
  /docs` the same in Swagger UI. Over MCP, `tools/list` carries each tool's schema and its
  `annotations` (title, `readOnlyHint` false for `atlas_reindex` alone, `destructiveHint` false,
  `idempotentHint` true, `openWorldHint` false), the `title` again beside them, and `make mcp-inspect` opens the server in the
  MCP Inspector.

A failure falls in one of three classes, and each surface says it its own way:

| Class | Command line | MCP | HTTP |
| --- | --- | --- | --- |
| A refused call: arguments that do not fit, or that `kb.mjs` reads as malformed | exit 2, the reason on stderr | `isError: true` with the reason | 400 `{ error }` |
| A content refusal: an unknown id, block or document, a citation not ok, a reindex refused | exit 1, the message on stderr | `isError: true` with the message | 422 with the tool result |
| A crash | exit 2, the message on stderr | JSON-RPC `-32603` `internal error` | 500 `internal error` |

On MCP the first two classes are both results, because a client shows its model a result and may
keep a JSON-RPC error to itself, and the model is the one that can mend the call. A tool the
server does not have stays a JSON-RPC `-32602`, as the protocol asks. Every refusal says what
would work: a wrong id names the pages it may stand for (a typo, a title, an alias), a `kind`,
`band` or `tag` no page could match names the values there are, and a stray argument names the
ones the tool takes.

A held reindex lock is a content refusal, and HTTP answers it 409 instead of 422.
[surface-parity.test.ts](../../tools/src/contract/surface-parity.test.ts) runs every operation
on all three and holds the payloads and the classes equal.

Adding an operation touches these:

- [ops.ts](../../tools/src/kb/ops.ts), the table: the operation, its arguments, bounds and handler.
- [cli.ts](../../tools/src/kb/cli.ts), the command's handler; [spec.ts](../../tools/src/kb/spec.ts),
  its row in the spec; [args.ts](../../tools/src/kb/args.ts), when it takes a boolean flag.
- [kb-mcp-1.json](../../tools/src/contract/schema/kb-mcp-1.json) and
  [kb-cli-1.json](../../tools/src/contract/schema/kb-cli-1.json), then
  `KB_GOLDEN=update make tools-test T=evolution` and `KB_GOLDEN=update make tools-test T=mcp-surface`
  to freeze them.
- [tool-budgets.json](../data/tool-budgets.json), one shape for the tool.
- The `CASES` of [surface-parity.test.ts](../../tools/src/contract/surface-parity.test.ts).
- `make tools-reference`, which regenerates the [tools reference](../reference/tools.md), and the
  operation table above, by hand.

## How to read it

### From the site

1. Fetch `index.json`, or `llms.txt` for a list written for a language model. Both list every
   page of the KB.
2. For a page of the KB, `index.json` gives its `record`: fetch it. A hub or a map has none, and
   its `record` is `null`.
3. Read the page from `blocks`, which hold typed nodes. `anchors` maps every element id to the
   JSON Pointer of its node, such as `/blocks/4/content/1/content/0/items/1`, so you reach an
   element without walking the tree.
4. Cite `id#element@fp`, taking `fp` from the node. The schema's description gives the exact
   rule, so you can compute an `fp` yourself from words you read elsewhere.
5. Treat any answer but 200 as not there. A record exists exactly when `index.json` lists it,
   and a missing path answers 404.

### The corpus, from the site

1. Fetch `rag/docs.jsonl`. It lists every document with its `path` and `sha256`.
2. Diff it against what you hold, on `sha256`: a new `doc` is added, a `doc` with another hash
   changed, a `doc` you hold that the file no longer lists is gone.
3. Fetch the changed documents at `rag/<path>`, and drop the gone ones. `rag/rag.json` holds the
   counts and a `fingerprint`: if it is the one you last synced, nothing changed.

The nightly run also publishes the embedded store, so a consumer need not embed the corpus. It
embeds with `ollama:nomic-embed-text`, the nightly's embedder, not the default. The asset is
`rag-<embedder slug>-<first 12 hex of the fingerprint>.sqlite` on the latest GitHub release, for
example `rag-ollama-nomic-embed-text-0123456789ab.sqlite`. `rag/rag.json`'s
`fingerprint` is the join key: `make rag-fetch` reads it, downloads the asset that carries it and
checks that the store records the same embedder and fingerprint. The asset's `sha256` sits beside
it as `<asset>.sha256`, written by `make rag-publish`, the program the nightly run publishes
through; the fetch verifies it before opening the file, gives each request 60 seconds and refuses
a body over 256 MiB. The consumer then embeds only its
queries, with the same model: the lane takes the embedder the store records, so the fetched store
serves under the `qwen3-embedding:8b` default without a resync. When no asset carries the
fingerprint, the keyword lane answers.

A document opens with frontmatter, then a title line and a one-line blockquote that places the page,
so it reads on its own outside its page.

Each page's head also links its files: `<link rel="alternate" type="text/markdown">` to the
`.md` and, for a page of the KB, `type="application/json"` to the record. A crawler that holds
only a page can follow them.

### From kb.mjs

Find the page, then read only the blocks you need:

```bash
node scripts/kb.mjs brief "one slow dependency blocks my threads" --json
node scripts/kb.mjs record circuit-breaker --block usage,tradeoffs
node scripts/kb.mjs resolve circuit-breaker#tradeoffs-con-2@<fp>
make rag    # the corpus under site/dist/rag, with no site build
```

`find` ranks pages for a symptom, and `brief` adds the theme that governs them and the
neighbours of the best hits. `record --block` returns the blocks as typed nodes with ids and
fingerprints. `get <id> --block usage` returns the same block as clean text, about 180 tokens,
for a prompt. Before you hand an answer on, run `resolve` on every citation: exit 0 means each
one still says what you cited.

From a fresh clone to a hybrid `find` takes four commands, and nothing leaves the machine:

```bash
ollama pull qwen3-embedding:8b   # 4.7 GB; or nomic-embed-text with EMBED=, or llama.cpp / LM Studio at ATLAS_EMBED_URL
make install
make rag-ready                   # rag-probe → rag → rag-sync → rag-eval into tmp/rag.sqlite
ATLAS_RAG_STORE=sqlite:tmp/rag.sqlite node scripts/kb.mjs find "one slow dependency blocks my threads"
```

`find` takes the hybrid lane when `--lane hybrid` asks for it or a store is named, by `--store` or
`ATLAS_RAG_STORE`; `--embed` or `ATLAS_RAG_EMBED` names the embedder, else the store's own. It is
the MCP server's lane ([lane.ts](../../tools/src/rag/lane.ts)). Text ends with one line naming
the lane: the store and whether it is fresh, or why it fell back to keywords. With `--json` it
prints the `atlas_find` envelope, on either lane. `--lane keyword` keeps the keyword ranking when
a store is set.

`make rag-ready` is the offline path: `rag-probe` embeds one query and one document first, so a
stopped server or a model never pulled fails in a second with the command that fixes it, before
the sync spends minutes. With the default, the first sync takes about 21 minutes on a GPU and
hours on a CPU; a store synced with another embedder is re-embedded whole. `make rag-fetch` is
the shortcut when a release asset exists: it downloads the nightly's `nomic-embed-text` store
for the corpus the site serves, and only the queries are embedded on your machine. `EMBED=` and `STORE=` move the embedder and the store for
every one of these targets, over the Makefile's `RAG_EMBED` and `RAG_STORE` defaults. A llama.cpp or LM Studio server sets its context window when it starts; give it at
least 4,096 tokens, or it cuts the tail off the longest documents, which run to about 3,700.

To feed a vector store, sync the corpus into it and measure what it answers. `--embed` names the
embedder and `--store` the store. The targets default to `RAG_EMBED` and `RAG_STORE`
(`ollama:qwen3-embedding:8b`, `sqlite:tmp/rag.sqlite`); the programs run directly default to `hash`:

```bash
make rag-sync STORE=sqlite:tmp/rag.sqlite EMBED=ollama:qwen3-embedding:8b   # embed only what changed
make rag-eval STORE=sqlite:tmp/rag.sqlite EMBED=ollama:qwen3-embedding:8b   # recall on the search oracle
make rag-eval LANE=keyword                                               # one lane; keyword needs no store
make rag-eval STORE=sqlite:tmp/rag.sqlite EMBED=ollama:qwen3-embedding:8b LANE=hybrid STRATEGY=rrf   # one hybrid strategy
```

The eval prints one line per lane. **keyword** is the ranking `kb.mjs find` gives: it scores the
words of the question without the punctuation around them, so `duty,` and `duty` are one word and
`c++` and `.net` keep their marks. **vector** is
cosine over the store, each page counted at its best document, and **hybrid** combines the two
([hybrid.ts](../../tools/src/rag/hybrid.ts)) by the strategy `STRATEGY=` names. The default,
`confidence-gated`, keeps the keyword ranking when the keyword lane is sure of its first page and
fuses the vector ranking in by reciprocal rank fusion when it is not. How sure it must be depends
on the question's length and the embedder: a question of six scored words or fewer needs a first
score 1.025 times the second, a longer one 1.1 times, or 1.2 times over `qwen3-embedding:8b`,
whose ranking also counts for more in the fusion. Where the keyword lane damped
every case study and the vector lane names one first, it places a case study second: among the
vector lane's three best, the first the keyword lane ranks within ten, else the vector lane's
first. A description whose first scored word is `design` asks for a system, and the keyword lane
damps no case study on it. Last, a page that the vector lane ranks within its first three and the
keyword lane within its first ten moves up to rank 2, because two lanes that agree are better
evidence than one. `rrf`,
`weighted` and `keyword-first` are the others, and `K=`, `WEIGHT=`, `THRESHOLD=` and `SLOT=` move
a strategy's setting.
The hybrid line names the strategy and its settings. Each line counts the
oracle's own cases apart from its `via: hybrid` cases. Those are paraphrases worded the way a
reader who cannot name the page asks, and the keyword lane missed each one when it was added.

The oracle counts cases that hold. The golden set, `docs/data/search-golden.json`, measures how
well: its queries were written by authors who never saw how search ranks, and a second reader
graded the pages each one should find. `make rag-golden` ranks them on the same three lanes and
prints hit@1, hit@3, hit@10, MRR and nDCG per lane:

```bash
make rag-golden STORE=sqlite:tmp/rag.sqlite EMBED=ollama:qwen3-embedding:8b OUT=tmp/golden-before.json   # the tune half, saved
make rag-golden STORE=sqlite:tmp/rag.sqlite EMBED=ollama:qwen3-embedding:8b AGAINST=tmp/golden-before.json   # the same half after a change, compared
make rag-golden SPLIT=holdout LANE=keyword                                                            # the half no change is tuned on
```

Part of the set is `tune`, which a change may be tuned on and which `make rag-golden` runs by
default. The larger part is `holdout`: it runs only with `SPLIT=holdout`, once per change, the
eval prints none of its queries, and no setting, synonym or `solves` phrase is chosen by reading
one. `AGAINST=` pairs this run with a saved one case by case and prints, for each lane, a sign
test on the hits and the change in MRR and nDCG with its 95% interval. A change whose interval
holds zero is not shown to be a gain.

The bench measures what those answers cost: `make rag-bench` asks every oracle question twice,
dropping the warm-up pass, and reports p50, p95 and max milliseconds for the keyword, embed,
vector and hybrid steps, with the store's size and vector count. It writes the report to
`tmp/rag-bench.json` and prints one line. `BUDGETS=docs/data/rag-budgets.json` turns a
measurement above its ceiling into a finding, and `MCP=1` starts the MCP server on the same
store to read its memory. `COLD=1` also times what one `kb.mjs find` costs in a fresh process,
on the keyword lane and on the hybrid lane: the corpus load, the store and the query embedding
that a warm measurement leaves out. It never runs in `make validate`, because a shared runner's timing is
noisy.

The embedders are `hash` (a deterministic bag of words, offline, no server, the default of
`sync.ts`, `eval.ts` and `bench.ts` run directly),
`ollama:<model>` (a local Ollama server's native API at `OLLAMA_HOST`, which also sets the context
window to 8,192 tokens; `ollama:qwen3-embedding:8b` is the default of every make target but
`make rag-fetch`, which takes `ollama:nomic-embed-text`, and of `probe.ts`, `fetch.ts` and
`publish.ts` run directly) and
`openai-compatible:<model>` (any server that answers the OpenAI-shaped `/embeddings`, such as
llama.cpp's `llama-server`, LM Studio, vLLM or Ollama's own `/v1`, at `ATLAS_EMBED_URL`, with a
bearer `ATLAS_EMBED_KEY` only when one is set). The stores are `file:<path>` (one JSON file) and
`sqlite:<path>` (one SQLite database). A store records its embedder's name and refuses another,
so a sync with a new model re-embeds every document. `make rag` first writes the corpus these
read.

Two embedders are supported side by side. `RAG_EMBED`, `ollama:qwen3-embedding:8b`, is the
default: it holds three more oracle cases than nomic and loses none, for a 4.7 GB model and a
207 MB store. `NIGHTLY_EMBED`, `ollama:nomic-embed-text`, is the nightly's, because a CI runner
cannot embed the corpus with the 8b model inside 25 minutes, so the published store is nomic's.
Plain `hybrid` in [rag-floors.json](../data/rag-floors.json) holds the nightly's floors and
`hybrid@ollama:qwen3-embedding:8b` the default's, and a run is judged by the key of its embedder.

The environment variables each program reads, and what a failure of each means, are in
[RAG and MCP](../reference/triage.md#rag-and-mcp).

### As tools, over MCP

An agent that speaks the Model Context Protocol reaches the Atlas without a shell. The server
runs over stdio, reads `docs/` itself and answers from the same code as `kb.mjs`, in-process
over one warm corpus, so an answer matches the command line's. `make mcp` starts it, and the
repository's `.mcp.json` registers it as `software-design-atlas` for a client opened here.

- **The surface is a contract.** `kb-mcp/1`, published as `schema/kb-mcp-1.json`, describes the
  `tools/list` result and the `atlas_find` envelope and hit; the handshake's `serverInfo` names
  it as `contract` beside the release `version`.
- **The handshake says how the tools go together.** Its `instructions`, under 700 characters,
  tell the client's model which tool to start with, how to read a few blocks and how to cite.
- **The pages are read ahead.** Once the client says it is ready, the server reads every page's
  search text, one page at a time so no request waits, and the first keyword search then
  answers as fast as the next. The store's vectors wait for the first hybrid search, because
  they hold several hundred megabytes that a session without a search should not pay for.
- **Calls run side by side.** Up to four tool calls run at once and a further one waits its
  turn, so match an answer to its request by `id`, not by order. A ping or `tools/list` is
  answered while calls run, a long reindex included. Reading the pages and cutting the corpus
  still hold the one thread, for a second or two at a time.
- **A call can be cancelled, and a reindex reports.** `notifications/cancelled` drops the
  request to the embedder, stops a reindex before its next batch and sends no answer. The store
  keeps the batches already written and reads as not fresh until the next reindex finishes. A
  call that carries `_meta.progressToken` gets `notifications/progress` after each batch, with
  the documents done and their total.
- **Nine tools, one per operation:** `atlas_find`, `atlas_brief`, `atlas_get`, `atlas_record`,
  `atlas_related`, `atlas_resolve`, `atlas_doc`, `atlas_ls` and `atlas_reindex` each answer from
  the `kb.mjs` command of that name. `atlas_doc` returns one retrieval document, a `kb-rag/1`
  markdown file with its frontmatter, by its id such as `circuit-breaker/card`.
  `atlas_reindex` is the one that writes ([Reindex](#reindex)), and `tools/list` leaves it out
  when the server has no store, because a call could only be refused. Four of them shorten a long
  answer to fit an agent's context, as the next items say.
- **Two tools answer typed data.** `atlas_find` and `atlas_reindex` publish an `outputSchema`,
  and their results carry the object as `structuredContent` beside the same JSON as text. The
  other tools answer text, a list or a document of a contract of its own.
- **Each string argument publishes its limits.** `maxLength`, and a `pattern` where it names a
  page, a block, a citation or a document, sit in the tool's `inputSchema`, and a call outside
  either is refused before `kb.mjs` runs.
- **`atlas_find` answers one JSON object.** Read it as
  `{ lane, store, fallback, settings, hits }`: `lane` is `keyword` or `hybrid`, `store` describes
  the vector store or is `null`, `fallback` says why a hybrid call was answered by keywords or is
  `null`, and `settings` names the hybrid strategy and what it did or is `null`.
- **A hit is compact.** Each hit holds `id`, `kind`, `essence`, `why` and `doc`. `why` is the
  line of the page that matched, cut at 150 characters, or `null` for a page only vector search
  reached. On the hybrid lane `doc` is the stored document nearest the question,
  `{ id, path, cite }`, where `cite` is its citation as `<page id>#<element>@<fp>`; it is `null`
  on the keyword lane. Eight hits come to about 2,200 characters on the keyword lane and about
  3,500 on the hybrid lane, whose hits carry a document each.
- **Ask for more with `fields`.** Name any of `name`, `band`, `path`, `tags`, `aliases`,
  `solves` and `passage` to add them to every hit. An unknown field is refused with the names
  there are. `limit` defaults to 5 and takes 1 to 50.
- **`passage` saves the second call.** On the hybrid lane it is what the hit's document says, up
  to 600 characters, so an agent quotes it under `doc.cite` with no `atlas_get`. It is `null` on
  the keyword lane, which ranks pages and reaches no document.
- **A hybrid lane, the default with a store.** Start the server with `ATLAS_RAG_STORE` naming a
  synced store, such as `sqlite:tmp/rag.sqlite`, and `atlas_find` takes the hybrid lane unless
  the call passes `lane: "keyword"`. `make mcp` and `make http` set `ATLAS_RAG_STORE` to
  `sqlite:tmp/rag.sqlite` themselves when that file exists and the environment names no store.
  They set `ATLAS_RAG_EMBED` only when `EMBED=` is given on the command line, so a fetched
  nomic store serves with the embedder it records. The keyword ranking stands where the keyword lane is sure of
  its first page, and is fused with cosine over the store where it is not.
  `ATLAS_RAG_EMBED` defaults to the embedder the store records. The question is embedded as you
  wrote it and scored lower-cased, so case reaches the model and never the keyword match.
- **Freshness is reported, not enforced.** `store` holds `path`, `embedder`, `fingerprint`,
  `fresh` and `staleDocs`. `kb.mjs reindex` brings the stale pages level, and with
  `ATLAS_RAG_REINDEX=auto` the lane reindexes them itself before it answers when they hold at
  most 200 documents. `make rag-sync` writes the corpus fingerprint from `rag.json` into the
  store when it finishes, and clears it when a batch fails, so a part-done store never reads as
  fresh. `fresh` is true when the store's fingerprint is the corpus's, and `staleDocs` counts the
  corpus's documents the store lacks or holds at another hash. A stale store still answers,
  because its vectors are close enough to rank by; sync again to make it fresh.
- **The hybrid lane falls back to keywords.** No store set; a store named in a form this program
  cannot open, that cannot be read or that holds no vectors; a store that records another
  embedder than the one asked for, vectors of another width, another build of the model (its
  Ollama digest is not the live one's), or an embedder this program does not know; an embedder
  that does not answer, refuses the question, fails or answers in a shape this program cannot
  read; or any unexpected error: each answers the keyword ranking with `lane: "keyword"`,
  `fallback` saying why, and one line on stderr.
- **A hosted embedder is retried.** Each request times out after 30 seconds, or after
  `ATLAS_EMBED_TIMEOUT_MS` when that names a whole number of milliseconds of at least 1,000. A request that
  does not answer, times out, or answers HTTP 429 or 5xx is sent again after 1, 2 and 4
  seconds, four tries in all. Any other 4xx fails at once, because the server refuses it however
  often it is sent.
- **A reranker can choose the first page.** With `ATLAS_RAG_RERANK=ollama:gemma4:e4b-mlx` a local
  model reads the question beside the first six pages and names the best one. At least 90% sure,
  its pick moves to rank 1 and the other pages keep their order; less sure, nothing moves.
  `settings` says what it did. A model that is missing or fails leaves the order as it was. It is
  off by default, because it adds about a third of a second to a find and keeps a second model in
  memory, about 27 GB for the measured one.
  `make rag-golden RERANK=ollama:gemma4:e4b-mlx` measures it.
- **A repeated find does not repeat its work.** The corpus's fingerprint, document hashes and
  citations are kept under `node_modules/.cache/kb/` until a page, a data file or the code that
  cuts them changes, and the embedding of each of the latest 256 questions until the store's
  model does. So the first find after an edit takes a few seconds longer, and a question asked
  before answers without the embedder. `ATLAS_QUERY_CACHE=off` keeps no question. An Ollama
  server is asked to keep the model loaded for 30 minutes after a question;
  `ATLAS_EMBED_KEEP_ALIVE` sets another time.
- **A running server sees a sync.** Before each hybrid call the server checks the store's file,
  and its WAL beside it, and reads the vectors again when either changed. No restart is needed
  after `make rag-sync`.
- **`atlas_get` cites and has a ceiling.** A block in text ends with a `## cites` footer, one
  `<page id>#<element>@<fp>` per line, so you cite exactly what you read and check it later with
  `atlas_resolve`. A block that pins no element lists the block itself. Name several blocks with
  commas (`usage,tradeoffs`) to read them in one call, in that order. A whole page over 8,000
  characters answers as its outline: the header, the description, then each other block and its
  size in characters. When several blocks together pass 8,000, the ones that do not fit are
  named with their sizes and left out. A block is never cut, `full` returns everything, and
  JSON output carries no footer.
- **`atlas_brief` stays under 4,000 characters.** It covers the three best pages with their
  matched lines, the rows of the governing theme's decide table that name them, and the
  relations of the first page. A section that would cross the ceiling ends with the tool that
  has the rest. `kb.mjs brief` on the command line prints in full.
- **`atlas_record` is for programs.** It returns the site's `kb-record/1`, about 70 KB for a
  median page, so a whole record over 40,000 characters answers as the list of its blocks and
  their sizes unless the call sets `full`. To read and cite, call `atlas_get` for a block, quote
  a line of its footer, and check it with `atlas_resolve`.
- **Refusals are results.** A call the KB refuses (an unknown id, block or citation) comes back
  with `isError: true` and the CLI's own message, and so does an argument that does not fit a
  tool's schema or that `kb.mjs` reads as malformed
  ([the error classes](#one-interface-on-three-surfaces)).
- **Edits show.** The server re-reads the corpus when a file under `docs/` changes, so a page
  edited while it runs is answered as it now stands. It writes nothing to the tree but what
  `atlas_reindex` writes, and nothing to stdout but JSON-RPC.

### Over HTTP

A program that speaks HTTP and not MCP calls the same tools as JSON routes. The server answers
from the same in-process `Atlas` as the MCP server, so a route answers what the tool answers,
and it reads the same `ATLAS_RAG_STORE` and `ATLAS_RAG_EMBED`. It speaks MCP itself too, at
[`/mcp`](#over-mcp-by-url).

```bash
make http
curl -s localhost:8787/tools/atlas_find -H 'content-type: application/json' -d '{"q":"one slow dependency blocks my threads"}'
```

- **The surface is a contract.** `kb-http/1`, published as `schema/kb-http-1.json`, describes
  `GET /` (the name, `version`, `contract: "kb-http/1"`, `tools: "kb-mcp/1"` and the routes),
  `GET /healthz`, `GET /tools` (the `tools/list` result of `kb-mcp/1`), a tool's answer and the
  error object.
- **A call is a POST or a GET.** `POST /tools/<name>` takes the arguments as one JSON object,
  with `content-type: application/json`. `GET /tools/<name>?q=…&limit=5` reads them from the
  query, each value typed as the tool's `inputSchema` types it: an integer as a number, a boolean
  as `true` or `false`, an array split at commas.
- **The answer is the tool's result.** A 200 carries the MCP tool result unchanged, so the tool
  budgets bound it; a call the KB refuses is 422 with `isError: true` and the CLI's message.
- **Every other failure is a status and a JSON-RPC error object.** 400 for arguments that do not
  fit, a body that is not one JSON object or nests deeper than 32, or a `Host` that is not the
  server's; 401 without the token; 403 for an `Origin` not listed; 404 for an unknown path or
  tool; 405 with `Allow`; 413 for a body over 1 MiB; 414 for a target over 8 KiB; 415 for a
  POST that is not JSON; 429 with `Retry-After: 1` past four calls at once; 500 with the bare
  message `internal error`, whose cause goes to stderr.
- **Local and closed by default.** It binds `127.0.0.1:8787`; `--host` or `ATLAS_HTTP_HOST`
  beyond loopback needs `ATLAS_HTTP_TOKEN`, sent as `Authorization: Bearer <token>`. CORS is off
  until `ATLAS_HTTP_CORS` lists origins, and no request picks the root or the store. Each
  request logs one stderr line without its query or body unless `ATLAS_HTTP_LOG=bodies`.
- **`atlas_reindex` is guarded.** It is POST only (405 on GET), needs `ATLAS_HTTP_TOKEN` even on
  loopback (403 without one), answers 409 while another reindex holds the lock, and has
  `ATLAS_HTTP_REINDEX_TIMEOUT` seconds, 600 by default, before the client gets 503 while it runs
  on.

### Over MCP by URL

The HTTP server speaks the Model Context Protocol too, at `POST /mcp`, so a client that takes a
URL reaches the same nine tools without starting a process. The transport is the protocol's
Streamable HTTP in its smallest form.

```bash
make http
claude mcp add --transport http atlas http://127.0.0.1:8787/mcp
```

- **One message in, one response out.** The body is one JSON-RPC message and the answer is JSON
  with status 200, an error or an `isError` result included, so `kb-mcp/1` holds unchanged. A
  notification answers 202 with no body.
- **It keeps no session.** The server gives no session id and opens no event stream: `GET` and
  `DELETE` are 405, a call reports no progress, and `notifications/cancelled` is accepted and
  changes nothing. Use stdio when you need either.
- **Every HTTP guard holds.** The `Host`, `Origin`, token, body and depth rules above apply, and
  a fifth call at once is 429. A body that is no message is 400, and so is an
  `MCP-Protocol-Version` header this server does not know.
- **A write needs the token.** Without `ATLAS_HTTP_TOKEN` the tool list leaves out
  `atlas_reindex`, here and in `GET /tools`, and a call of it is an error result that says why.

To work on the server itself, run `make mcp-dev`: the same server on port 8788, started again
whenever a source file it imports is saved. A client added by URL reaches the new code on its
next call. It reads the tool list when it connects, so reconnect it after you change a tool's
description or arguments.

```bash
make mcp-dev
claude mcp add --transport http atlas-dev http://127.0.0.1:8788/mcp
```

### Reindex

A page you changed reaches the hybrid lane after one reindex, from whichever surface you wrote
from, without `make`. It cuts the corpus again from `docs/`, writes it to `site/dist/rag`, then
embeds only the documents whose hash changed, adds the new ones and removes the gone ones. With
page ids, only those pages are synced and every other page's vectors are left alone.

```bash
ATLAS_RAG_STORE=sqlite:tmp/rag.sqlite node scripts/kb.mjs reindex circuit-breaker --json
```

```bash
make http   # with ATLAS_HTTP_TOKEN set in its environment
curl -s localhost:8787/tools/atlas_reindex -H "authorization: Bearer $ATLAS_HTTP_TOKEN" -H 'content-type: application/json' -d '{"ids":["circuit-breaker"]}'
```

```bash
make mcp    # then send: {"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"atlas_reindex","arguments":{"ids":["circuit-breaker"]}}}
```

- **The answer is the counts.** `{ fingerprint, store, embedder, added, changed, removed,
  unchanged, seconds, fresh }`: `fresh` says whether the store is level with the whole corpus
  after the call, so a scoped reindex beside other stale pages answers `false`. `dry` (`--dry`)
  counts and writes nothing.
- **The store is the operator's.** `ATLAS_RAG_STORE`, or `--store` on the command line, and the
  embedder the store records. A reindex never changes the embedder: another one, or another
  build of the model, is refused, and `make rag-sync` re-embeds a whole store.
- **One at a time.** A lock file beside the store, `<store file>.lock`, holds the pid of the
  reindex or `make rag-sync` that runs, since both take it; a second call is refused naming it.
  A lock whose pid names no live process is taken over at once, and any lock older than an hour
  is taken over whatever its pid, since a pid can be reused.
- **Writers close the loop.** Every `kb.mjs` writer takes `--reindex`, which reindexes the
  pages it wrote into `ATLAS_RAG_STORE` and is refused before writing when no store is set.

## Exit codes and errors

| Code | Meaning | For example |
| --- | --- | --- |
| `0` | Done, including a search that found nothing. | |
| `1` | A well-formed call the KB refuses. Fix the content. | An unknown id or block; `validate` found problems; `resolve` found a citation that is not ok. |
| `2` | A malformed call, or a crash. Fix the command. | An unknown command or flag, `-n` for `--n`, a flag with no value, a missing id or query, a value of the wrong form. |

How the same three classes read over MCP and HTTP is the
[error table](#one-interface-on-three-surfaces).

A call that fails writes one line to stderr and nothing to stdout, with or without `--json`.
The exceptions are the commands whose findings are the answer: `validate --json` and `resolve`
print them and still exit 1, and `validate` without `--json` writes one stderr line per problem.
A call that works with `--json` prints one JSON document and a newline, and `record --all`
prints one record to a line.

The site has no error body to read: any status but 200 means the file is not there.

## How the contract changes

The version is the number after the slash: `kb-record/1` in a record's `contract` key,
`schema/kb-record-1.json` for its schema. Inside one version a schema only gains.

- **Stays in `/1`:** a new key, a new entry in `required`, a new value in an `enum`, a new
  definition, a new branch after the last of a `oneOf` or `anyOf`, `null` added to a `type`, and
  any change to words in a `title` or `description`. A new key may sit anywhere among the
  others; the keys you know keep their order.
- **Needs `/2`:** a key renamed or removed, a type changed or narrowed, an `enum` value or a
  `required` entry removed, a changed `const`, `pattern` or bound, a key moved before one it
  followed.

A new major is a new file, `kb-record-2.json`, beside the old one. The old schema stays
published and frozen, so a reader that knows only `/1` keeps working. What this asks of you:
ignore keys you do not know, expect a new value in a list of allowed values and refuse a
`contract` value you do not know.

The guard is [evolution.test.ts](../../tools/src/contract/evolution.test.ts). Each published
schema has a frozen copy in the [golden folder](../../tools/src/contract/golden/), a byte copy of
the schema as it was last frozen, and any edit of a schema fails the guard until its copy is
current. A break is named with its JSON Pointer. An edit that lost nothing reads "gained only",
and `KB_GOLDEN=update make tools-test T=evolution` refreshes the copy, so the new keys are held
from then on. Update refuses a break, so a break is never frozen by accident. A copy with no
schema file means a published schema was deleted, and a schema with no copy was never frozen:
both fail too.

## What proves each guarantee

Each promise has a test or a gate that fails when it breaks. **Commit** means `make validate`,
the pre-commit hook on the files you staged, and CI. **Site build** means `make site-build` and
the CI `site` job. **Deploy** means the run after each deploy to GitHub Pages.

| Promise | Held by | Runs |
| --- | --- | --- |
| Every record and every `--json` output fits its schema, with no extra key and keys in schema order, for every page | gate `kb-record-schema`, [check-kb-records.ts](../../tools/src/gates/check-kb-records.ts) | Commit |
| The same, plus the error shape and the exit codes, on a fixture tree | [json-contract.test.ts](../../tools/src/kb/json-contract.test.ts) | Commit |
| The same pages give the same bytes: twice, on a cold and a warm cache, on two dates, with LF and one newline at the end | [determinism.test.ts](../../tools/src/kb/determinism.test.ts) | Commit |
| A record's bytes change only on purpose | [record-golden.test.ts](../../tools/src/kb/record-golden.test.ts), with its files in the [golden folder](../../tools/src/kb/golden/) | Commit |
| A record holds what the page says: its elements, ids and words equal what the site's own markdown pipeline renders | [kb-record.test.ts](../../tools/src/lib/kb-record.test.ts) | Commit |
| A schema only gains inside its version, and its frozen copy is kept current | [evolution.test.ts](../../tools/src/contract/evolution.test.ts) | Commit |
| The MCP tool list and the `atlas_find` envelope fit `kb-mcp-1.json` and change only on purpose | [mcp-surface.test.ts](../../tools/src/contract/mcp-surface.test.ts), golden in [golden-output](../../tools/src/contract/golden-output/) | Commit |
| The HTTP routes' bodies fit `kb-http-1.json`, and every status and security check holds | [http-surface.test.ts](../../tools/src/contract/http-surface.test.ts), [http.test.ts](../../tools/src/mcp/http.test.ts) | Commit |
| The command line, MCP and HTTP answer every operation with one JSON payload and fail it in one class | [surface-parity.test.ts](../../tools/src/contract/surface-parity.test.ts) | Commit |
| Retrieval finds the right pages | the `covers` cases of [search-oracle.json](../../docs/data/search-oracle.json) and the floors of [relevance.test.ts](../../tools/src/kb/relevance.test.ts) | Commit |
| The site serves what `kb.mjs` prints: records byte for byte, `graph.json`, `schema/`, `llms.txt`, `llms-full.txt`, `index.json` and the links in each head | gate `site-portable`, check 8, [check-site-portable.ts](../../tools/src/gates/check-site-portable.ts) | Site build |
| The corpus holds what the pages say: every document, `docs.jsonl` and `rag.json` equal what the builder writes from the records, no file under `rag/` is unlisted, and each fits `kb-rag-1.json` | gate `site-rag`, [check-site-rag.ts](../../tools/src/gates/check-site-rag.ts) | Site build |
| The HTML data layer says what the record says | gate site-parity, [check-site-parity.ts](../../tools/src/gates/check-site-parity.ts) | Site build |
| The live site answers as the contract says | [site-smoke.ts](../../tools/src/site/site-smoke.ts), the `smoke` job of [pages.yml](../../.github/workflows/pages.yml) | Deploy |

## Known limits

- **Diagram source is in the `.md` and the record, not in the HTML.** The HTML holds the drawn
  diagram. A crawler that needs the source reads a figure's `code` in the record, or the `.md`.
- **Three theme pages have two kinds.** `harmful-content`, `bot-detection` and
  `video-recommendations` are themes filed under case-study areas. The search payload the site's
  search box loads takes a page's kind from its top area, so it calls them case studies. The
  record takes the kind from the folder and says theme. The record wins, and `index.json`
  agrees with it.
- **Search is a way in, not a full answer.** Use each case study's non-functional requirements
  and `solves` lines as queries. `find` returns 0.40 of the patterns the case study
  demonstrates in its first five hits, and `brief` reaches 0.83 of them with its matches, the
  edges it lists and its theme's tour together (measured 2026-10-08). The floors in
  [relevance.test.ts](../../tools/src/kb/relevance.test.ts) are 0.38 and 0.80. For the rest, read
  the case study's `demonstrates` edges.
