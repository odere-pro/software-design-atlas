---
description: "What shape a site component must have: a folder that joins kit components, with its data, its words, its tests and its two docs, and no look of its own."
paths: ["site/src/components/**"]
---

# Component authoring (the built site)

**Question:** what shape must a component have?

**Scope:** `site/src/components/**`, the components that build the site from the pages under
`docs/`. The steps are the [site-component](../skills/site-component/SKILL.md) skill's.

## The rule

- **A component joins kit parts.** The look, the keyboard and the states come from
  `@odere-pro/ui-components-kit-astro`. Read the props in its installed `dist/facts/`, never from
  memory.
- **A need with no kit part is left out.** Add a row to the folder's `TODO.md` that names the
  missing part. Do not build a substitute.
- **One folder, one job**: the `.astro` files, the data in a `.ts` file, the behaviour in a
  `<name>.client.ts`, the tests beside them, an `AGENTS.md` with a file table and a `TODO.md`.
- **A client file exports one `bind…(window)` function.** It has no effect at import. The state
  is an attribute on the element (`aria-pressed`, `hidden`), never a class or a style.
- **A hook is a `data-*` attribute** that says what it is for, such as `data-progress`.
- **No comments, no `<style>`, no colour.** A layout rule goes in `site/src/styles/site.css`, or in
  `shell.css` beside it for the side columns or `page-body.css` for the body of a page, and reads `--ui-*` variables only. The glass look of the home page is the one style there that the kit
  does not have.

## What holds it

The `context-layers` gate holds the two docs and the file table, and the `site-tokens` gate the
colours and the selectors. `make site-kit-audit` runs the kit's own audit.
