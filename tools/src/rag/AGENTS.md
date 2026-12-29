---
description: "The rules for the retrieval corpus, the vector store and the hybrid search."
tags: [agents, tools, rag]
timestamp: 2026-12-29T16:40:00Z
---

# rag

**Bottom line:** This feature builds the corpus kb-rag/1, keeps the vector store and runs the hybrid search.

## Why

A keyword search misses a page that uses other words. The hybrid lane adds vectors, and it falls back to keywords when a part is absent.

## How

- **Read [DESIGN.md](DESIGN.md) before you change a rule here.** It gives the reason for each one.
- **The keyword lane always answers.** `failure.ts` names each reason for a fallback.
- **Hold the lock of `lock.ts` before a write to the store.**
- **Measure a change of the ranking** with `eval.ts` and `golden.ts` before you keep it.

| File | What it holds |
|---|---|
| `DESIGN.md` | The reasons behind the code, and the traps |
| `RANKING.md` | The measurements behind the hybrid ranking |
| `rag.ts`, `docs.ts`, `cut.ts` | The corpus kb-rag/1, the documents of one page, and the part that a search needs |
| `embed.ts`, `probe.ts`, `query-cache.ts` | The embedders, the check that one answers, and the cache of question vectors |
| `store.ts`, `sync.ts`, `reindex.ts`, `lock.ts` | The vector store, its update and its lock |
| `fetch.ts`, `publish.ts` | The published store: get it and publish it |
| `hybrid.ts`, `lane.ts`, `lanes.ts`, `rerank.ts`, `failure.ts` | The hybrid search, the shared pipeline, the reranker and the fallback reasons |
| `eval.ts`, `golden.ts`, `metrics.ts`, `bench.ts` | The recall eval, the golden eval, the metrics and the benchmark |
| `setup.ts` | The program setup that the RAG tools share |
| `*.test.ts` | The tests |
