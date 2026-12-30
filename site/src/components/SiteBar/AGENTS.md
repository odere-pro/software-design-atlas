---
description: "The rules for the left column of a page, which is the bar at the top of a phone."
tags: [agents, site, SiteBar]
timestamp: 2026-12-29T17:45:00Z
---

# SiteBar

**Bottom line:** This folder makes the left column of each page. On a screen of less than 880 px, the kit shows the column as 1 bar at the top.

## Why

The way home, the search, the areas and the pages of the area must be 1 step away on each page. The reader must also see how much of the page is read.

## How

- `Document.astro` puts `SiteBar.astro` in the slot `left` and `SiteSearch.astro` at the end of the main part.
- The search window is in the main part. A collapsed column hides its content, and the keys of a hidden search window do nothing.
- Each search button opens the window with `data-ui-search-open`, as the facts of `SearchDialog` say.
- The search window has no `searchPage`, because the site has no search page. The `site-links` gate also reads each link in the main part of a hub as a page of that hub.
- With no script, `shell.css` hides the search buttons. The areas and the pages are links, so the reader still reaches each page.
- `SiteBar.astro` has the one script of the folder. Astro puts a script that imports nothing of the kit into the page, and the `site-absence` gate refuses an inline script.
- The column has 2 search buttons and 2 mode switches. The kit shows the slot `end` of `AppNav` only in the bar of a phone, and `shell.css` hides the other 2 there.
- The name of the site is the only link to the home page. It is a plain link, because `AppNav` takes its name as text.
- A bar of less than 560 px shows only the last word of the name, **Atlas**. The full name does not fit beside the 3 buttons. A screen reader still reads the full name.
- The bar of a phone has no list of the pages of the area. The kit gives the bar 1 row, and a second menu button does not fit at 320 px. The reader goes up to the hub, which lists the pages.
- After Back, the read progress can be 2 points off until the next scroll. The flow `read-progress` allows 3 points there, in `AFTER_BACK`.
- `shell.css` keeps the read progress and the mode switch at the lower edge of the column. On a phone, the read progress is a line at the lower edge of the bar.
- `current.client.ts` scrolls the column to the open page when the list is longer than the column. Each page change is a full load, so the column does not keep its scroll position.
- The kit keeps the width and the state of each column in the local storage.
- `Page.astro` has the script `sideColumns.prePaint` in the head. A saved width thus shows before the first paint.
- The search file loads at the first letter, not with the page.
- `results.ts` uses the ranking of `tools/src/lib/site-search.ts`. Change the ranking there.
- A term of the glossary puts its name into the search field.

| File | What it holds |
|---|---|
| `SiteBar.astro` | The left column: the name, the search buttons, the areas, the pages of the area, the read progress and the mode switch |
| `SiteSearch.astro` | The search window |
| `current.client.ts` | The scroll of the column to the open page |
| `results.ts`, `search.client.ts` | The groups of results, and the code that loads and shows them |
| `*.test.ts` | The tests |
