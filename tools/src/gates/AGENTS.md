---
description: "The rules for the check gates."
tags: [agents, tools, gates]
timestamp: 2026-12-29T16:40:00Z
---

# gates

**Bottom line:** Each `check-*.ts` file is one gate. The list of the gates is [gates.json](../../../docs/data/gates.json).

## Why

A rule that only a review holds stops being true. A gate holds it on each commit.

## How

- What each gate protects and how to repair it: [triage.md](../../../docs/reference/triage.md).
- The contract of a gate and its five parts: [the tools layer](../../AGENTS.md).
- **A finding names a file and the repair.** A person must know what to do from the line alone.
- **A gate that finds nothing to read fails.** A wrong path must not look like a clean tree.

| File | What it holds |
|---|---|
| `check-*.ts` | One gate, or the test beside it |
