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

| File | What it holds |
|---|---|
| `KbPage.astro` | The whole page |
| `PageMarks.astro`, `page-marks.client.ts` | The favourite and practiced buttons, and the read mark |
| `ReadFirst.astro`, `Connections.astro` | The pages to read before, and the links after the body |
| `opening.ts` | The first paragraph as the lead |
| `*.test.ts` | The tests |
