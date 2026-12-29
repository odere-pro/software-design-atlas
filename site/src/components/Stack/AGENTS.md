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

- The rows come from `stackData` in `tools/src/lib/site-map.ts`. This folder holds no product name.

| File | What it holds |
|---|---|
| `StackPage.astro` | The page, with 1 table for each band |
| `cell.ts` | The links of a cell with the base of the site |
| `*.test.ts` | The tests |
