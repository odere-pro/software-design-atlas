---
description: "The rules for the steps of the site build before and after Astro."
tags: [agents, tools, site]
timestamp: 2026-12-29T16:40:00Z
---

# site

**Bottom line:** This feature completes the built site. It adds the search file and the files that machines read.

## Why

Astro renders the pages. The records, the corpus and the search file need the knowledge base, so they are steps here.

## How

- The `postbuild` script of `site/package.json` gives the order of the steps.
- **A step that finds a fault writes nothing.**
- **Read the section of the program in [DESIGN.md](DESIGN.md) before you change it.** It holds the reasons and the traps.
- Each file that a step writes has a gate. [triage.md](../../../docs/reference/triage.md) names it.

| File | What it holds |
|---|---|
| `site-publish.ts` | The first step: `index.json`, the records, the markdown beside each page, the sitemap and the removal of assets that no page loads |
| `page-facts.ts`, `site-sitemap.ts`, `built-assets.ts` | The parts of the first step: the facts of a page, the sitemap and the assets |
| `gen-search-index.ts` | The search file |
| `site-records.ts` | The records, the graph, the schemas, the OpenAPI document and the `llms` files |
| `site-rag.ts` | The retrieval corpus |
| `site-folder-stubs.ts` | The last step: the address of each folder of pages |
| `site-output.ts` | The public address, the output folder and the structure file, for each step and gate |
| `page-record-read.ts` | The reader of a built page that the `site-parity` gate uses |
| `site-smoke.ts` | The check of the deployed site |
| `*-fixtures.ts`, `site-sandbox.ts` | The help for tests |
| `*.test.ts` | The tests |
