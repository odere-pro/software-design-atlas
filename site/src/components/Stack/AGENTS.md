---
description: "The rules for the table of patterns and products."
tags: [agents, site, Stack]
timestamp: 2026-12-29T17:45:00Z
---

# Stack

**Bottom line:** This folder makes the table of patterns and products.

## Why

A design choice ends in a product. This page puts the 2 side by side.

## How

- A table has only the rows with a product. A row of dashes is not in a table: the pattern goes to a short list under the table.
- `sameProductRows` puts the patterns that the same products of the same capability answer in 1 row. The products then show 1 time, not 5.
- Each pattern keeps its `id`, such as `stack-embeddings`, in a table or in a list, so a link can go to it.
- An area with no product at all has no table. It is 1 paragraph in **Not for sale**.
- The rows come from `stackData` in `tools/src/lib/site-map.ts`. This folder holds no product name.

| File | What it holds |
|---|---|
| `StackPage.astro` | The page, with the tables of the areas that have products |
| `cell.ts` | The links of a cell with the base of the site |
| `rows.ts` | The rows with the same products as 1 row |
| `*.test.ts` | The tests |
