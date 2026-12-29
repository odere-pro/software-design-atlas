---
description: "The rules for the Astro workspace that builds the site from the pages under docs."
tags: [agents, site]
timestamp: 2026-12-29T16:40:00Z
---

# site

**Bottom line:** This workspace builds the pages under `docs/` into the site in `dist/`. Only the home page and the not-found page are written here.

## Why

A page has one home, `docs/`. The build copies it, so the site and the knowledge base cannot disagree.

## How

```bash
make site-build   # lint, unit tests, the build, then the site gates
make site-test    # the vitest suite of the workspace; one file: T=<name>
make site-open    # open the built site
make site-e2e     # the flows of the reader over the built site, in a browser
```

To test by hand, flow by flow: [Testing the site](../docs/concepts/testing-the-site.md).

- `src/components/<Name>/` is one folder for each component. The [site-component](../.claude/skills/site-component/SKILL.md) skill makes one.
- `src/styles/` holds the shared stylesheets. Colours come from `tokens.css` only.
- `src/lib/` holds the helpers. `types.ts` holds the `AREAS` and `TAGS` lists that the gates compare with the data files.
- `src/content/docs/` is build input. A person writes only the top `index.mdx` and `404.mdx`.
- `dist/`, `.astro/`, `coverage/` and `public/kb.js` are build output. Do not commit them: the `build-untracked` gate fails it.

Rules:

- **The content of a page is in `docs/`.** Change it there and build again. The build writes over `src/content/docs/`.
- **No page loads a file from another origin.** The build bundles each script and font. The one outbound link is the documentation of a vendor, from [products.json](../docs/data/products.json).
- **A class is paint, and a fact is a bare `data-*`** ([page-schema](../.claude/rules/page-schema.md)).
- **Do not write a colour literal outside `src/styles/tokens.css`.** The `site-tokens` gate fails it.
- **Do not add a dependency without its reason** in `package.json`.
