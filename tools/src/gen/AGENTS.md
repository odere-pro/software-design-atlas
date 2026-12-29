---
description: "The rules for the generators."
tags: [agents, tools, gen]
timestamp: 2026-12-29T16:40:00Z
---

# gen

**Bottom line:** Each `gen-*.ts` file writes one generated page, block or data file from its source.

## Why

A copy that a person keeps goes stale. A generator writes the copy, and its `--check` run fails when the copy is old.

## How

- **Read [DESIGN.md](DESIGN.md) before you change a rule here.** It gives the reason for each one.
- **Write through [generated.ts](../lib/generated.ts).** It writes, compares and puts the stamp.
- `make gen` runs all of them. `make gates` runs `gen-gates.ts` alone.

| File | What it holds |
|---|---|
| `DESIGN.md` | The reasons behind the code, and the traps |
| `blocks.ts` | What gen-relations and gen-tours share |
| `gen-*.ts` | One generator, or the test beside it |
| `*.test.ts` | The tests |
