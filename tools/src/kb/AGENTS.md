---
description: "The rules for the program behind kb.mjs."
tags: [agents, tools, kb]
timestamp: 2026-12-29T16:40:00Z
---

# kb

**Bottom line:** This feature reads, ranks, checks and writes the pages for `scripts/kb.mjs` and for the servers.

## Why

One program reads the pages for the command line, for MCP and for HTTP, so the three surfaces give the same answer.

## How

- **Read [DESIGN.md](DESIGN.md) before you change a rule here.** It gives the reason for each one.
- **A command is one entry in `spec.ts`**, or in `ops.ts` when the servers also serve it.
- The exit codes are in [the scripts layer](../../../scripts/AGENTS.md).
- **A writer checks the whole page before it writes.** It refuses a page that fails a gate.

| File | What it holds |
|---|---|
| `DESIGN.md` | The reasons behind the code, and the traps |
| `WRITERS.md` | The reasons behind the writers, the text edits and the lint of one page |
| `args.ts` | The argument rules and the refusals of a malformed call |
| `blocks.ts`, `inline.ts` | The blocks and the inline markdown that the writers print |
| `cli.ts` | The program |
| `corpus.ts`, `page.ts`, `scan.ts` | The pages read as a corpus, one page, and the facts of each page without a full parse |
| `data.ts` | The data files that the writers change |
| `disk-cache.ts` | The cache on disk of what one page gives |
| `edit.ts`, `write.ts`, `scaffold.ts` | The text edits, the writers and the page that `new` writes |
| `ops.ts` | The operations of the three surfaces, as data |
| `rank.ts` | The ranking of `find` and `brief` |
| `record.ts`, `render.ts` | The page record kb-record/1, and a block as text |
| `spec.ts` | The commands and their flags, as data |
| `tags.ts`, `validate.ts` | The rules of a tag list, and `kb.mjs validate` |
| `*.test.ts` | The tests |
| `golden` | The recorded outputs that the tests compare with |
