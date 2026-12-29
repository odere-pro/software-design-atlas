---
description: "The rules for the knowledge base pages and the data files that are its single sources."
tags: [agents, docs]
timestamp: 2026-12-29T16:40:00Z
---

# docs

**Bottom line:** This folder is the knowledge base: the pages in the kind folders, and the single sources in `data/`.

## Why

Each program and the site read these files, so a fact here has one home and all copies come from it.

## How

A person edits the pages in `patterns/`, `hazards/`, `themes/`, `principles/`, `designs/`, `capabilities/` and `comparisons/`, or uses `node scripts/kb.mjs`. A person also writes `concepts/`, the [trap inbox](inbox.md) and the other pages in `reference/`.

`make gen` writes these, and no person edits them:

- the marked blocks in a page (relationships, tour, fluency), from `data/relations.json` and `data/learning-paths.json`
- `data/prerequisites.json`
- the stamped pages in `reference/`: `gates.md`, `glossary.md`, `tags.md`, `prerequisites.md`, `search-synonyms.md`, `tools.md`
- the generated blocks in [triage.md](reference/triage.md) and in the [docs map](README.md)

Rules:

- **A data file starts with `version`, `updated` and `note`.** The note names what reads the file and the command to run after an edit. Commit the file with what that command wrote.
- **An allowlist is `data/allow/<gate>.json`**, with entries of `name`, `match` and `reason`. An entry that excuses a failure also has `owner` and `since`. Its gate fails an entry that excuses nothing.
- **A page starts with `title`, `description`, `area`, `owner`, `tags` and `status`**, in the [dialect](../tools/src/lib/dialect.md). Its row is in `data/site-structure.json`, and `kb.mjs new` writes both.
- **Do not keep dated records.** Findings go to the chat or to the issue that a skill opens. The front matter gate fails a file under `docs/records/`.
- **Do not write the start or end marker of a block in a page**, not even in a code span. The generator then treats the page as a holder of that block.
- **Do not move a page without its row.** Its `area:`, its row in `data/site-structure.json` and its stages in `learning-paths.json` change together (the kb-move skill).
