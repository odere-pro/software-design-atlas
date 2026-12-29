---
description: "The rules for the home page and the not-found page."
tags: [agents, site, Home]
timestamp: 2026-12-29T17:45:00Z
---

# Home

**Bottom line:** This folder makes the home page and the not-found page.

## Why

The home page sends the reader to a search, an area or a track. The not-found page sends the reader back.

## How

- `home.client.ts` shows the block **Continue** only when this browser has a last page or a started tour.
- The page has 1 seal button: **Search the Atlas**. Do not add a second one.

| File | What it holds |
|---|---|
| `HomePage.astro` | The home page |
| `NotFoundPage.astro` | The page that a host serves for an address that does not exist |
| `home.client.ts` | The search button and the block **Continue** |
| `*.test.ts` | The tests |
