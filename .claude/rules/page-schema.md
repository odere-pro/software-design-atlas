---
description: "What a built page of the site must hold: the kit's elements, the ids of the record, the facts in the head, and no code or style of its own."
paths: ["site/src/**", "site/astro.config.ts"]
---

# Page schema (the built site)

**Question:** what must a built page be?

**Scope:** the files that shape a built page, `site/src/**` and `site/astro.config.ts`. The
source pages under `docs/` are governed by [markdown-authoring.md](markdown-authoring.md), and no
glob here matches one.

## What a page holds

- **The body is the record.** A page of the knowledge base is drawn from the same record that
  `kb.mjs record` prints. Every block id of the record is an id in the page, so a link such as
  `circuit-breaker.html#tradeoffs-con-2` lands. The body sits in one element with
  `data-kb-region="knowledge"`.
- **The facts are in the head**: the `kb:*` metas, one JSON-LD script (`data-kb="page"`) and the
  links to the page as Markdown and as JSON. The elements of the body carry no facts. A machine
  reads the record beside the page, never the HTML.
- **The look is the kit's.** Every control, table, figure and list comes from
  `@odere-pro/ui-components-kit-astro`. A `ui-` class belongs to the kit.
- **The page works from its server path.** Every address goes through `to()` in
  `site/src/site.ts`, which adds the base of the site.

## What a page does not hold

- A stylesheet of another origin, a script of another origin, an `on*=` attribute, or a `style=`
  outside a drawn diagram.
- An inline script, other than the kit's mode script, the kit's column script and the JSON-LD.
- A second `h1`, or a heading before the first one.

## What holds it

The site gates, which `make site-build` runs over every built page. What each one protects is in
[gates.md](../../docs/reference/gates.md).
