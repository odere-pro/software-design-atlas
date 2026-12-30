---
description: "The rules for the Astro workspace that builds the site from the pages under docs with the components of ui-components-kit."
tags: [agents, site]
timestamp: 2026-12-29T16:40:00Z
---

# site

**Bottom line:** This workspace draws the pages under `docs/` as a site in `dist/`, with the components of `@odere-pro/ui-components-kit-astro` only.

## Why

A page has one home, `docs/`. The build reads each page as its record, the same record that `kb.mjs` prints, so the site and the knowledge base cannot disagree. The kit owns the look, the keyboard and the labels, so this folder has only the text and the order of the parts.

## How

```bash
make site-build   # lint, unit tests, the build, then the site gates
make site-serve   # build, then serve on http://localhost:4321/software-design-atlas/
make site-test    # the vitest suite of the workspace; one file: T=<name>
make site-e2e     # the flows of the reader over the built site, in a browser
```

To test by hand, flow by flow: [Testing the site](../docs/concepts/testing-the-site.md).

- `src/pages/` holds the routes. `[...slug].astro` draws each page, each hub and the stack page.
- `src/layouts/` holds the head and the frame of a page.
  - `Document.astro` gives each page 2 side columns: the navigation on the left and the outline on the right. The reader can collapse and resize each one.
  - A page gives its sections in `outline`. The layout draws them as a `Toc` in the right column. Below 1266 px, it draws them as a `PartMenu` above the text.
  - Only the home page gives `landing`. It gets a `Frame` with a `PageTitle`, and each other page gets a `DocLayout`.
- `src/components/` holds one folder for each feature. The map is in its [AGENTS.md](src/components/AGENTS.md).
- `src/lib/` holds the helpers.
  - `library.ts` loads the knowledge base one time for each build.
  - `store.ts` is the one reader and writer of the marks in the browser.
- `src/site.ts` holds the base of the site and `to()`, which makes each internal link.
- `src/styles/site.css` holds the layout rules of the parts of a page. `src/styles/shell.css` holds the rules of the side columns. `src/styles/page-body.css` holds the rules of the body of a page.
- To build only some pages, set `ATLAS_PAGES=<id>,<id>` for `astro build` or `astro dev`.
- `.astro/diagrams/` keeps each drawn diagram under the hash of its text. A build draws only what changed.
- A test that renders an `.astro` file has the name `<name>.render.test.ts` and runs in Node. Each other test runs in `happy-dom`.
- `vitest.config.ts` holds a coverage floor for each folder. When you add a folder, add its floor. Do not lower a floor.

Rules:

- **Use the kit for each part.** Read the props in `node_modules/@odere-pro/ui-components-kit-astro/dist/facts/`. When the kit has no such part, leave the part out and add a row to the `TODO.md` of the feature.
- **Style with the `--ui-*` variables only.** Do not write a colour, and do not select a `ui-` class.
- **Put one `seal` button on a page at most.**
- **Make each internal link with `to()`.** The site has a base path, so a typed `/patterns/` link fails.
- **Do not load a file from another origin.** The one outbound link is the documentation of a vendor, from [products.json](../docs/data/products.json).
- **Do not add a dependency without its reason** in this file or in the feature that uses it.
- **Do not commit build output**: `dist/`, `.astro/` and `coverage/`.
