---
description: "The rules for the steps of the site build before and after Astro."
tags: [agents, tools, site]
timestamp: 2026-12-29T16:40:00Z
---

# site

**Bottom line:** This feature writes the build input of the site, and it completes the built pages.

## Why

Astro renders pages. The records, the corpus and the search payload for machine readers need the knowledge base, so they are steps here.

## How

- `site/package.json` gives the order of the steps in its `prebuild` and `postbuild` scripts.
- **A step changes the built files through `site-output.ts`.**

| File | What it holds |
|---|---|
| `gen-site-docs.ts`, `gen-site-hubs.ts`, `gen-map-pages.ts` | The build input: the copied pages, the hubs and the map page |
| `gen-search-index.ts` | The search payload |
| `site-records.ts`, `site-rag.ts` | The records and the retrieval corpus beside the pages |
| `site-assets.ts`, `site-diagram-styles.ts`, `site-folder-stubs.ts`, `site-format.ts`, `site-not-found.ts`, `site-portable.ts`, `site-output.ts` | The passes over the built files, and what they share |
| `page-read.ts`, `page-record-read.ts` | The readers of a built page |
| `site-smoke.ts` | The check of the deployed site |
| `*-fixtures.ts`, `site-sandbox.ts` | The help for tests |
| `*.test.ts` | The tests |
