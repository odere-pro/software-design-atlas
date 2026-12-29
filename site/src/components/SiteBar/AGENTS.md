---
description: "The rules for the bar at the top."
tags: [agents, site, SiteBar]
timestamp: 2026-12-29T17:45:00Z
---

# SiteBar

**Bottom line:** This folder makes the bar at the top.

## Why

The areas and the search must be 1 step away on each page.

## How

- The search file loads at the first letter, not with the page.
- `results.ts` uses the ranking of `tools/src/lib/site-search.ts`. Change the ranking there.
- A term of the glossary puts its name into the search field.

| File | What it holds |
|---|---|
| `SiteBar.astro` | The bar with its navigation, search and mode switch |
| `results.ts`, `search.client.ts` | The groups of results, and the code that loads and shows them |
| `*.test.ts` | The tests |
