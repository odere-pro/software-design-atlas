---
description: "The rules for the body of a knowledge base page."
tags: [agents, site, PageBody]
timestamp: 2026-12-29T17:45:00Z
---

# PageBody

**Bottom line:** This folder makes the body of a knowledge base page.

## Why

The body comes from the record of the page, so the site and `kb.mjs` cannot disagree.

## How

- `page-body.ts` writes the record as Markdown with the ids of the record. The links of other pages and the corpus point to those ids.
- `page-tree.ts` joins each code block again after the parse. It stops the build when a block has no place.
- `diagrams.ts` draws with Mermaid at build time and keeps the result in `site/.astro/diagrams`. Drawing is the slow part of a build.
- The key of a diagram holds its text, the settings and the version of Mermaid. A new version draws each diagram again.
- A build draws the diagrams of all the pages first. The live server draws the diagrams of one page when you open it, and puts their style in the page.
- Mermaid writes `&gt;` in its style. The browser then drops the rule, so `settle` puts the `>` back.
- A diagram keeps 70% of its natural width at least, and it scrolls inside its box.
- A diagram with a caption opens in the large window of the kit `Figure`.
- `Code.astro` colours a code block at build time with Shiki, so the page gets no script for the colours. Astro brings Shiki, and `site/package.json` pins that version.
- `highlight.ts` gives each token 1 of the 4 code kinds of the kit: `name`, `string`, `option` or `comment`. The kit has their colours for both modes.
- Shiki stops the work on a line after 500 ms. A slow machine then leaves the end of the line with no colour, and 2 builds differ. `tokenizeTimeLimit: 0` removes the limit.
- A code block of 31 lines or more is closed in a `Disclosure`. `folds.client.ts` opens it when a link goes to it. The script of `PageParts/PageMarks.astro` starts it.
- A good or a bad example is a `Callout` with a word, an icon and a line in the colour of its tone. It has no fill, because the code colours do not have enough contrast on a tone fill.
- `page-body.ts` writes such a group as a note, and `page-tree.ts` gives the note its word. The tone is a class, because an element of the body carries no fact.
- The note keeps the heading of the group as a heading that only a screen reader reads. A link to `#good` or `#bad` then lands, and `index.json` lists the heading.
- The `site-parity` gate permits an `id` that the record does not have only on a heading.
- `leads.ts` marks the bold start of each item in a list of long items. `Strong.astro` then puts that start on a line of its own.
- A table of 4 columns or fewer has `stickyHead`. A table of 5 columns or more scrolls sideways and keeps its first column in view. The kit refuses a fixed head on a table that does not fit.

| File | What it holds |
|---|---|
| `PageBody.astro`, `Fence.astro` | The body, and one diagram or code block |
| `Code.astro`, `highlight.ts` | A code block with its colours and its copy button |
| `fold.ts`, `folds.client.ts` | The limit and the label of a closed code block, and the script that opens it |
| `Group.astro`, `tones.ts` | A good or a bad example |
| `Strong.astro`, `leads.ts` | The bold start of a list item |
| `BodyTable.astro`, `Inline.astro`, `body-table.ts` | A table, the text in its cells, and its width rule |
| `page-body.ts`, `page-tree.ts` | The record as Markdown, and the tree that the kit renders |
| `diagrams.ts`, `diagram-theme.ts`, `drawn.ts` | The drawing with its cache, the colours, and the diagrams of each page |
| `*.test.ts` | The tests |
