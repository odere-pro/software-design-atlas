---
description: "The reasons behind the retrieval corpus, the embedders, the vector store, its lock and the hybrid ranking."
tags: [design, tools, rag]
timestamp: 2026-12-29T17:00:00Z
---

# Design of rag

**Bottom line:** The keyword lane always answers, a store never claims a state that it does not have, and a measurement proves each ranking value. The reasons for the ranking are in [RANKING.md](RANKING.md).

## The corpus, `rag.ts`

The module builds the contract `kb-rag/1` from the page records and from nothing else. It is pure: it uses no clock, no random number, no environment and no file write.

### How a page is cut

- A group is a document of its own. A `###` heading opens a section, and the section takes all content up to the next heading. Other content joins the open section or the document of the block.
- In the blocks of `ITEM_SPLIT_BLOCKS`, each top-level item is a document. An example or a use case is one situation, and a search must find it alone. The groups there hold only a list, so they make no document.
- The relationships block is part of the card. The fluency block is left out, because the card states the same facts. No fact is thus in the corpus two times.
- `card.md` holds the intro of a page and its relation to the other pages.
- `summary.md` holds the title, the description and the problems that the page solves. The embedding of a card with twenty relations is mostly the names of its neighbours. The summary gives a search a document that is about the page itself.
- `ask-<n>.md` holds the title and one question from `asks`. The question of a reader is nearer to a question than to a block that answers it. The line that places the page is left out, because it pulls each question toward the description.
- A body over `MAX_TOKENS` is cut at the end of a paragraph, never inside a code fence. Each part keeps the title line, the placing line, the facts and the citations, so it stands alone.
- A paragraph or a fence over the limit stays whole in a part of its own.
- A part of a section has the id `<block>/<part>-part-<n>`, because the schema allows three id segments and no more.

### How a document is written

- A link points where the published page points, as `rewriteTarget` of `tools/src/lib/link-target.ts` writes it. The bytes of a document never depend on `SITE_URL`.
- A fence is one backtick longer than the longest run inside it.
- `renderDoc` does not use `printFrontmatter`. That function promises a block that reads back as written, and a null or a number does not.
- `ragOf` refuses two documents with one id or one path, because a sync uses the two as keys. It sorts by code unit, so the order is the same on each machine.

## The cut that a search needs, `cut.ts`

- A cut of all pages takes seconds. A hybrid `find` needs only the fingerprint and, for each document, the hash, the citation and the passage. `keptCut` keeps those facts on disk.
- The file name is a hash of all inputs: each file under `docs/`, the programs that cut it, and the lockfile that pins the parsers. An edit gives another name, so a kept cut cannot be stale.
- A cut that is kept comes from a corpus read again, between two readings of the hash that must agree. If an edit lands while the cut runs, the old facts do not get the new name.
- The cache keeps `CUTS_KEPT` files, enough to go between two versions of a page. A root with no `node_modules` keeps none.
- `citeOfDoc` gives null for a card or a summary, because the two stand for the whole page.

## The live documents, `docs.ts`

- The documents of a page are kept on the corpus object. A corpus read again after an edit thus builds them again.

## The embedders, `embed.ts`

- The name of an embedder is the whole `--embed` value, with its model. A store that one model filled thus refuses another. The value never holds a URL, because a model tag has colons in it.
- `hash` needs no server and always gives the same vector. It measures shared words, not meaning, and it is the default of the sync, the eval and the benchmark.
- `DEFAULT_EMBED` is the default of the programs that serve. The nightly run publishes with the smaller `NIGHTLY_EMBED` of the Makefile, so `make rag-fetch` names that one.
- The native Ollama path stays beside the OpenAI path. `/api/embed` takes `num_ctx`, and the OpenAI shape has no field for it. Ollama cuts a document past its window and gives no error.
- `OLLAMA_NUM_CTX` can be larger than the window of a model, because Ollama lowers it to the size that the model knows. The largest document of the Atlas is about 3,700 tokens.
- `QUERY_KEEP_ALIVE` keeps the model in memory after a question. The default of Ollama is five minutes, and a new load of an 8b model takes seconds. A document request does not send it, so a sync leaves the server as it is.
- `keepAliveOf` answers null for `server`. The request then has no `keep_alive`, and the value of the server holds.
- A host is read as Ollama reads it: with no scheme it is http, and with no port it is 11434.
- A request is tried again after each delay of `RETRY_DELAYS_MS` when there is no answer, a timeout, a 429 or a 5xx. Another 4xx fails at once, because the server refuses it each time.
- An answer whose body stops early counts as no answer, so it is tried again.
- `LEAST_TIMEOUT_MS` is the lowest value of `ATLAS_EMBED_TIMEOUT_MS`. A shorter wait stops each batch.
- `ollamaDigest` sends one request and never tries again. The digest guards a comparison and is not worth the wait. `/api/show` has no digest, so the function reads the model list.
- `otherDigest` is true only when the two digests are known and differ. A server that reports none proves nothing.
- `indexedVectors` sorts an OpenAI answer by `index`, because a server can answer in another order.
- `SCHEMES` is a Map, so a scheme such as `constructor` finds nothing.
- `dotOf` adds four sums side by side, so no addition waits for the one before it. This is about two times as quick as one sum on wide vectors.
- `setTransport` is for tests only. The default reads the global `fetch` at the time of the call, so a stub of the global reaches it.

## The store, `store.ts`

- A store keeps the vector, the row of `docs.jsonl`, the name of the embedder, the digest of the model and the fingerprint of the corpus. It never decides what is stale: the sync compares the hashes.
- `fileStore` writes its whole file each time. While `more` batches follow, it waits until the new documents pass `HELD_SHARE` of the written ones. A sync of 13,927 documents thus writes 191 megabytes and not 3,488. A process that is killed can lose the documents that wait.
- A null fingerprint says that a sync is part done.
- No adapter keeps the body. The hash of the row says which body the vector came from.
- The `file` adapter writes the whole file through a temporary file and a rename. A crash leaves the last complete write.
- Each write reaches the disk before its call resolves. The sync sets the fingerprint to null before it writes a vector, and that order must also hold after a crash.
- The `sqlite` adapter writes in transactions, with a write-ahead log and `synchronous = NORMAL`. A crash loses at most the last transaction.
- There is no vector index. A cosine over 6,000 to 10,000 vectors takes milliseconds.
- `vectorOfBlob` reads a vector in place, because a second copy of each vector costs more than the ranking. A blob that does not start on a multiple of four is copied.
- `StoredVector.vector` is not an Array: it has no `.map`. `norm` is computed one time, when the vector is read.
- A `StoreError` names the store by its label, never by its absolute path. A message can reach a client of the MCP server.
- Each stored row is checked as it is read. A store file from another place thus cannot bring a path out of the tree.
- A read of a store that does not exist answers empty and creates nothing.
- A file that cannot be read at all is not a finding about its content, so that error goes through.
- `reader` and the statements open late. `close` releases them, and a later call opens them again.

## The lock, `lock.ts`

- A reindex, a sync and an install of a fetched store take the same lock. Two of them never write one store at the same time.
- The lock file holds the pid of its taker. `wx` creates it, so only one of two takers wins.
- `EPERM` from `kill(pid, 0)` is a live process of another user, so the lock is held.
- A lock whose pid is not written yet counts as held until it is stale by age.
- A stale lock is replaced by a rename, never removed and made again. No taker thus sees an empty path.
- A lock that disappears while it is read is tried again `LOCK_TRIES` times.
- `takeOver` works under a guard file, `<lock>.takeover`, and looks at the lock again there. Without the guard, two processes can both take one stale lock.
- The guard is held for less than a millisecond. A guard older than `GUARD_STALE_MS` belongs to a dead process, so the next taker removes it.
- The holder sets the time of its lock each `LOCK_BEAT_MS`. A sync that runs longer than `LOCK_STALE_MS` thus keeps its lock.
- Only a lock that still holds the pid of this process is removed at the end.

## The sync, `sync.ts`

- The program embeds the same bytes that the hash of the row names, so a stored hash says what its vector came from.
- A line that is not JSON, a header with no fingerprint and a body that does not match its row are findings. Nothing is written, because the tree is torn; `make rag` builds it again.
- A store with vectors of another embedder, or of another build of the same model, is reset first. All its documents then count as changed.
- The run sets the fingerprint to null before its first write. Only a finished run sets it to the fingerprint of the corpus. A run that stopped thus never claims to be fresh.
- The batches before a failed one stay in the store, so the next run embeds only the rest.
- The digest goes into the store directly after `reset`, before the first vector. If it goes in last, a rerun after an interruption can mix the vectors of two builds.
- The sync tells `upsert` that `more` batches follow, and it calls `flush` when a batch fails.
- With `pages`, a document of another page is not removed and not counted.
- The summary gives the documents in a second, so a slow embedder shows before the next full run.

## The reindex, `reindex.ts`

- A reindex never changes the embedder of a store. A few pages from another model put two vector spaces in one store. `make rag-sync` embeds the whole store again.
- `docs.jsonl` and `rag.json` always come from the whole corpus, also with `ids`, because the fingerprint covers each page.
- A scoped run records the fingerprint only when each other page was already level.
- The store opens inside the `try`. A store that does not open must also release the lock, or each reindex is refused until the lock is stale.
- A dry run needs no server: its digest reads as unknown.
- The own words of an embedder go to `log` alone. The caller gets one of the fixed reasons.

## The published store, `fetch.ts` and `publish.ts`

- The two programs use one function, `assetName`, so they cannot disagree about the name. The fingerprint in the name joins the store with the corpus of the site.
- The fetch does not trust the network. Each request has a timeout. The size limit holds on `content-length` and again on the bytes, so a false header does not help.
- The body must match the sha256 file before it is written. Nothing without a check is opened as a database.
- The body goes to a temporary file with a random name first, so two fetches never share one. It replaces the store only when it records the correct embedder, fingerprint and digest. A failed fetch thus leaves the store that was there.
- The temporary file is always removed. A store that does not match answers from another corpus or another model.
- `publish.ts` uploads nothing. The workflow does that.

## The live lane, `lane.ts`

- `rank` answers a reason and no pages when a part is absent, and the caller then uses the keyword lane.
- `failure.ts` holds the fixed reasons. The own message of an error can hold an absolute path or the answer of a provider, so only the log gets it.
- A stale store still answers. `fresh` and `staleDocs` say how far it is from the corpus.
- The vectors stay in memory until the store file or its write-ahead log changes. A SQLite write goes to the log first, so the main file alone can look unchanged.
- The embedder gets the question before the vectors are read, and the two run at the same time. A store that fails first leaves the failure of the embedder unheard, so `early.catch` stops an unhandled rejection.
- The cut and the stale pages stay while the corpus object is the same.
- Calls that arrive together share one load of the vectors and one cut. Each load holds about 228 megabytes at 4,096 dimensions. A call that joins a load still embeds its own question at the same time.
- A load that fails fails for each call that shares it. The next call loads again.
- `storeStampOf` reads an empty write-ahead log as no log. Each reader makes an empty one while it is open, and that is no change of the store.
- `ATLAS_RAG_REINDEX=auto` first brings the stale pages level, up to `AUTO_REINDEX_MAX` documents. One edited page costs about a second. A larger change waits for an explicit reindex.
- `loads` counts the reads that walk each document. The MCP server compares it to know when to compact its heap.
- When the reranker fails, the order stays as it was. A search is worth more than the step that improves it.

## The kept questions, `query-cache.ts`

- An embedding depends only on the weights and the text. The file name is a hash of the embedder, the digest and the question, so the text of a question is never written.
- A store with no digest cannot say which weights made it, so its questions are not kept.
- A number is kept as a float64, so a kept embedding ranks exactly as the first answer did.
- `ATLAS_QUERY_CACHE=off` keeps none. A measurement of a first question sets it.

## The shared setup, `setup.ts`

- The module imports no program of this folder, so each program can import it with no cycle. `FINGERPRINT_CHARS` is here for that reason.
- `checkRecorded` asks for the live digest only when the store records one. A caller that already has the digest passes it, and the server gets no second request.

## The programs that measure

- `eval.ts` with floors is the rag-eval gate. Without floors it is a measurement and exits 0.
- A lane that does not run is not judged. The registered gate runs the keyword lane alone and needs no store.
- `hybrid@<embedder>` holds the floors of one embedder. A run with another embedder uses the plain `hybrid` floors.
- A case with `via: hybrid` is a paraphrase that the keyword lane is not expected to find. A case with `via: cli` is a long description that only `find` must answer.
- `ATLAS_RAG_RERANK` does not count in an eval, because a measurement states what it measured.
- `golden.ts` prints no query of the holdout half and tunes on `tune` alone. Measure `holdout` one time for each change.
- `runRecord` refuses a record of another `--top`. The same ranking cut at two depths differs, and the difference reads as a gain.
- `golden.ts` refuses a store that records its embedder and holds no document. Such a store prints each figure as zero.
- `metrics.ts` uses a seeded generator, so a run prints the same figures each time. A p-value of the permutation test is never 0, because the observed order counts as one round.
- `signTest` carries each term as a logarithm. 2^-n is 0 as a double past about 1,000 cases.
- `permutationP` allows a difference of 1e-12, so rounding does not lose a flip that gives the observed sum.
- `bench.ts` is not a gate, because time on a shared machine changes. It can fail a nightly run through `--budgets`.
- `bench.ts` starts the MCP server in one Node process. The tsx launcher runs the server in a child, and `ps` then reads the memory of the launcher.
- `bench.ts` drops an `EPIPE` on the input of the server. The exit that follows gives the reason.
- A cold find that falls back from the hybrid lane is a failure, because its time is not the time of that lane.
- `probe.ts` embeds one question and one document. A stopped server is then a finding in a second, not after minutes of a sync.

## The tests

- The tests of the embedders use a stubbed `fetch` and a sleep that does not wait. Two live tests run only with `KB_EMBED_LIVE=1`.
- `eval.test.ts`, `golden.test.ts` and `hybrid.test.ts` use vectors and scores made by hand, so a reader can compute each figure.
- In `golden.test.ts`, each question embeds as `[1, 0]`. The vector lane thus ranks storm, breaker, retry, boundary, brokers, loop, queue, queues, quick, shortener, steady, validators.
- `metrics.test.ts` compares with exact values: the gains 7, 3 and 1, and the discounts 1, 1/log2(3) and 1/2 make a best order of 9.3927893.
- `reindex.test.ts` writes pid 2^30, because no process runs at that number.
- `store.test.ts` reads `synchronous` from the `exec` calls of the store, because that setting belongs to the connection alone.
