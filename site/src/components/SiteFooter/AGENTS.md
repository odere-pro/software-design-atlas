---
description: "The rules for the footer with the credit and the licences."
tags: [agents, site, SiteFooter]
timestamp: 2026-12-29T23:45:00Z
---

# SiteFooter

**Bottom line:** This folder makes the footer of each page.

## Why

The licence is for each page, so each page must show it. A reader who copies a page then knows the credit to give.

## How

- The words obey the licence line in [branding.md](../../../../.claude/rules/branding.md).
- The addresses come from `tools/src/site/site-output.ts`. Do not type one here.
- `Document.astro` puts the footer after the frame, because a footer in `main` is not a landmark of the page.

| File | What it holds |
|---|---|
| `SiteFooter.astro` | The credit and the two licences |
| `*.test.ts` | The test |
