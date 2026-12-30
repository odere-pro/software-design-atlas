---
description: "The rules for a page of the knowledge base."
tags: [agents, site, PageParts]
timestamp: 2026-12-29T17:45:00Z
---

# PageParts

**Bottom line:** This folder makes a page of the knowledge base.

## Why

The parts around the body tell the reader what to read first and where to go next.

## How

- A page counts as read when its last section shows on the screen.
- A favourite of the editors is on from the start. The store keeps only a change from that.
- `Glance.astro` shows the cases to use and the cases to avoid directly below the opening. Each case is the bold start of an item, and a link goes to the block with the reasons.
- The link of `Glance.astro` is outside each list item. The `site-parity` gate reads the first link of an item above the body as a page to read first.
- The kit has no star and no bookmark icon. **Favourite** has the pin icon and **Practiced** has the check mark icon.
- The page of a theme counts the read pages of its tour with `ReadCount` from `Hub/`.
- The script of `PageMarks.astro` also starts `bindFolds` of `PageBody/`. Astro puts a small script of its own in the page, and the `site-absence` gate refuses that.
- `Connections.astro` ends with the kit `PartEnd`: the page before and the page after in the area.

| File | What it holds |
|---|---|
| `KbPage.astro` | The whole page |
| `PageMarks.astro`, `page-marks.client.ts` | The favourite and practiced buttons, and the read mark |
| `Glance.astro`, `glance.ts` | The cases to use and to avoid, as 2 cards |
| `ReadFirst.astro`, `Connections.astro` | The pages to read before, and the links after the body |
| `opening.ts` | The first paragraph as the lead |
| `*.test.ts` | The tests |
