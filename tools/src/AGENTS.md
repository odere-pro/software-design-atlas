---
description: "The map of the tools source folder: one row for each feature."
tags: [agents, tools]
timestamp: 2026-12-29T16:40:00Z
---

# src

**Bottom line:** Each folder here is one feature with its code, its tests, its `AGENTS.md` and its `TODO.md`.

## Why

One folder for each job keeps a change local.

## How

`run-gates.ts` is the driver of `make validate`. `site-shots.ts` takes pictures of the built site. `oracle.test.ts` proves the gates together, one defect for each gate.

| Feature | What it does | Imports |
|---|---|---|
| `contract` | Holds the published JSON Schemas of the retrieval contract and the rule that keeps them compatible | `lib`, `site` |
| `gates` | Holds one program for each check of `make validate` and CI | `contract`, `gen`, `kb`, `lib`, `mcp`, `rag`, `site` |
| `gen` | Writes each generated block and reference page | `gates`, `kb`, `lib`, `mcp`, `rag` |
| `kb` | Is the program behind `scripts/kb.mjs`: reads, ranks, checks and writes pages | `contract`, `lib`, `rag` |
| `lib` | Holds the modules that two or more features share | `gates`, `gen`, `site` |
| `mcp` | Serves the knowledge base over MCP and HTTP | `contract`, `gates`, `kb`, `lib`, `rag` |
| `rag` | Builds the retrieval corpus and runs the hybrid search | `contract`, `gates`, `kb`, `lib`, `site` |
| `site` | Holds the steps of the site build before and after Astro | `contract`, `gates`, `kb`, `lib`, `mcp`, `rag` |
