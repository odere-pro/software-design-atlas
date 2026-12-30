---
description: "The rules for the page of the progress of the reader."
tags: [agents, site, Progress]
timestamp: 2026-12-29T23:50:00Z
---

# Progress

**Bottom line:** This folder makes the page **My progress**.

## Why

A reader who comes back wants the last page and the tours in progress. The home page is for a new reader, so it does not hold them.

## How

- The counts are text that `bindTallies` of `src/lib/progress.ts` fills from the marks in this browser.
- The list has the areas of pages only. The area `map` has 1 tool page, so it has no row and no count.
- A tour shows after the reader read 1 of its pages. It stays when it is complete.
- The page is a tool: `TOOL_ROUTES` in `src/lib/routes.ts` lists its address.

| File | What it holds |
|---|---|
| `ProgressPage.astro` | The page: the last page, the counts of each area and the tours |
| `progress.client.ts` | Shows the last page and the started tours |
| `*.test.ts` | The tests |
