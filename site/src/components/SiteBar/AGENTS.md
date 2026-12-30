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
- The name of the site is the only link to the home page.
- `AppNav` takes the name as text. Thus `home-name.ts` puts the link into its markup at build time. The build stops if the kit changes that markup.
- The kit hides the name on a phone. `site.css` shows it there and hides the name of the page. Without this rule, a phone has no way home.
- A bar of less than 400 px shows only the last word of the name, **Atlas**. The full name does not fit beside the 3 buttons, and it then breaks in each word. A screen reader still reads the full name.
- A term of the glossary puts its name into the search field.

| File | What it holds |
|---|---|
| `SiteBar.astro` | The bar with its navigation, search and mode switch |
| `HomeName.astro`, `home-name.ts` | The link to the home page in the name of the site |
| `results.ts`, `search.client.ts` | The groups of results, and the code that loads and shows them |
| `*.test.ts` | The tests |
