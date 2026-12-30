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

- `NotFoundPage.astro` gives each link its sentence. With bare links, the navigation and the footer are more than 70% of the text of the page, and the `site-accessibility` gate stops the build.
- The page is for a new reader. The last page and the started tours are on the page **My progress**.
- The search is in the left column. Do not add a second search button to the page.
- The page gives `landing` to `Document`. The kit lets only the start page of a document site have the large title on the mesh.
- Give each section a title that says what it holds: **Browse by area** and **Learning tracks**. Two titles with "start" do not tell the reader where to go.
- The page has the glass look: `Document` gets `glass`, and `site.css` has the style. The owner asked for it on this page only. The kit has no glass, so do not use it on another page.

| File | What it holds |
|---|---|
| `HomePage.astro` | The home page |
| `NotFoundPage.astro` | The page that a host serves for an address that does not exist |
| `*.test.ts` | The tests |
