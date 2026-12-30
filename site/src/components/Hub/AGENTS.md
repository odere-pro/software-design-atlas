---
description: "The rules for the page of one area."
tags: [agents, site, Hub]
timestamp: 2026-12-29T17:45:00Z
---

# Hub

**Bottom line:** This folder makes the page of one area.

## Why

A reader who knows the area and not the page needs the list of the pages, in reading order.

## How

- `hub-groups.ts` puts pages with the same topic tag together. A page with a topic of its own goes to the group **More**.
- With more than 2 groups the page shows 1 list and a `FilterBar`. With fewer it shows 1 section for each group.
- The kit shows its filter only after its script starts, and that moves the list. A script in the page shows the filter before the first paint.
- The row shows a mark, and the reader changes the mark on the page itself.
- `ReadCount.astro` is a kit `ProgressBar` with the text "45 / 300 read". The area, each card of an area and each tour have one.
- The marks are in the browser, so the build writes 0. `bindCounts` in `site/src/lib/counts-bar.ts` writes the value, the text and the `aria-valuetext` together.
- A row holds 2 hidden `Badge` parts, **Read** and **Practiced**. `bindCounts` shows the one that applies.

| File | What it holds |
|---|---|
| `HubPage.astro`, `PageRow.astro` | The page and one row of its list |
| `ReadCount.astro` | The count of the read pages, as a bar with numbers |
| `hub-data.ts`, `hub-groups.ts` | The facts of the area, and the groups by topic |
| `*.test.ts` | The tests |
