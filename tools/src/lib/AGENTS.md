---
description: "The rules for the modules that the other features share."
tags: [agents, tools, lib]
timestamp: 2026-12-29T16:40:00Z
---

# lib

**Bottom line:** This feature holds the readers and the rules that two or more features need.

## Why

One reader for front matter, links, tags and records keeps two gates from a different answer for the same page.

## How

- **The markdown dialect of the pages is [dialect.md](dialect.md).** `kb-attrs.ts` is the program form of it.
- **A module here has no command line.**
- **Add a module only when a second feature needs it.**
- **Read the section of the module in [DESIGN.md](DESIGN.md) before you change it.** It holds the reasons and the traps.
- **Only `json-schema.ts` imports `ajv`, and only `frontmatter.ts` starts the front matter parser.**
- **A `*-shape.ts` or `render-*.ts` module reads no file.** The caller gives it the nodes or the data.

| File | What it holds |
|---|---|
| `allowlist.ts`, `exec.ts`, `gate.ts`, `generated.ts`, `glob.ts`, `git-env.ts` | The gate contract, the allowlists, subprocesses, globs and the write-or-check step |
| `comments.ts` | The reader that finds each comment of a code file |
| `context-docs.ts` | The shape of the AGENTS.md and TODO.md files |
| `data-json.ts`, `json-schema.ts`, `schema-order.ts` | The readers of data files and JSON Schemas |
| `frontmatter.ts`, `page-block.ts`, `published.ts`, `tags.ts` | Front matter, the page block, the published lists and the tag list |
| `*-shape.ts` | The shape of one block of a page, one file for each block |
| `kb-attrs.ts`, `kb-place.ts`, `kb-record.ts` | The attribute grammar, the place of a page and the body of a record |
| `links.ts`, `link-target.ts`, `md-lines.ts`, `md-text.ts`, `map-rows.ts` | The readers of links and markdown lines |
| `page-refs.ts`, `tracks.ts`, `runs-as.ts` | The published pages, the tracks and the tour stages |
| `permissions.ts`, `rules.ts` | The shell commands and the rules that the harness files name |
| `ratchet.ts` | The counts of the kb-shape gate that can only go down |
| `render-*.ts` | The relationships block and the tour blocks as markdown |
| `search-*.ts` | The ranking, the page tree and the golden set of the search |
| `site-*.ts` | The routes, the stack index, the mentions, the prerequisite cards and the search box rule |
| `built-page.ts`, `serve-dist.ts` | The reader and the local server of a built site |
| `fixtures.ts`, `sandbox.ts`, `e2e-console.ts`, `require-browser.ts` | The help for tests |
| `*.test.ts` | The tests |
