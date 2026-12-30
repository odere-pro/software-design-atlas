---
description: "The map of the components of the site: one row for each folder."
tags: [agents, site]
timestamp: 2026-12-29T17:45:00Z
---

# components

**Bottom line:** Each folder here is one part of the site. It joins kit components and adds no look of its own.

## Why

The look comes from `@odere-pro/ui-components-kit-astro`. A folder here holds only the data, the words and the order.

## How

- Read the props in `node_modules/@odere-pro/ui-components-kit-astro/dist/facts/` before you use a component.
- Do not write a plain `button`, `table`, `dialog` or `figure`. The kit has a component for each.
- When the kit has no component for a need, leave the need out and add a row to the `TODO.md` of the folder.

| Feature | What it does | Imports |
|---|---|---|
| `Home` | The home page and the not-found page | none |
| `Hub` | The page of one area: its nested areas and its pages, with a filter | none |
| `Marks` | The page of the marks of the reader, with export and import | none |
| `PageBody` | The body of a page of the knowledge base, with its diagrams and code | none |
| `PageParts` | A whole page of the knowledge base: opening, marks, body and links | `PageBody` |
| `Progress` | The page of the progress of the reader: the last page, the counts and the tours | none |
| `SiteBar` | The left column of each page, a bar on a phone: the way home, the search, the areas, the pages of the area, the read progress and the mode switch | none |
| `SiteFooter` | The footer of each page: the credit and the licences | none |
| `Stack` | The table of each pattern and the products that sell it | none |
