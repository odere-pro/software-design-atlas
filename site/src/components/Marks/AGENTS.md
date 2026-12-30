---
description: "The rules for the page of the marks."
tags: [agents, site, Marks]
timestamp: 2026-12-29T17:45:00Z
---

# Marks

**Bottom line:** This folder makes the page of the marks.

## Why

The marks stay in the browser, so the reader needs a way to see them, to move them and to clear them.

## How

- The list of pages comes from `search-index.json`. The page says so when the file does not load.
- Each list is a `Card` in one grid, so the lists are side by side and the page is short. The counts are on the page **My progress**.
- A mark for a page that left the site shows under **No longer in the site**.
- The file format is in `src/lib/store.ts`. Keep version 1 readable.

| File | What it holds |
|---|---|
| `MarksPage.astro` | The page, and the templates of its rows |
| `marks.client.ts` | Draws the lists, and does the export, the import and the reset |
| `*.test.ts` | The tests |
