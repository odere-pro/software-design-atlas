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

| File | What it holds |
|---|---|
| `PageBody.astro`, `Fence.astro` | The body, and one diagram or code block |
| `page-body.ts`, `page-tree.ts` | The record as Markdown, and the tree that the kit renders |
| `diagrams.ts`, `diagram-theme.ts`, `drawn.ts` | The drawing with its cache, the colours, and the diagrams of each page |
| `*.test.ts` | The tests |
