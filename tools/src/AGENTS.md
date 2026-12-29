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

- **The driver runs all the gates and then shows each failure.** One run gives all the findings. `FAILFAST=1` stops at the first one.
- **`docs/data/gates.json` is the list.** A row with `local_command` runs in `make validate`. No other file names it.
- **`--changed` compares with the merge base and not with the tip of `main`.** The tip also has the changes of other branches.
- **A gate with no `scans` always runs.** A missing field gives one run too many and never one too few.
- **`--fix` ignores `--changed`.** A repair that skips the gate with the finding helps no one.
- **The output of a gate appears only when it ends, in the order of the list.** Gates run at the same time, and mixed lines are not readable.
- **A line of the driver starts with a rule or three spaces.** The problem matcher of CI then marks only the lines of the gates.
- **The driver decodes a stream and not a chunk.** A chunk can end in the middle of a character.
- **A new gate needs a row in `oracle.test.ts`**: a clean tree and one defect.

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
