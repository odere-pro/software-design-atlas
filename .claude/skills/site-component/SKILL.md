---
name: site-component
description: "Build or change the Astro site's UI under site/src/ from ui-components-kit parts, or adjust its layout rules, and prove it builds. Use when adding a card, header control or client behaviour, or asked to \"change the colours\", \"fix the dark theme\", \"adjust spacing\" or \"fix the mobile layout\". Not for page content (kb-edit)."
---

# Build or change a site component

The site is built only from `@odere-pro/ui-components-kit-astro`. A component here joins kit parts
and gives them data and words. The rules are
[component-authoring.md](../../rules/component-authoring.md) and
[page-schema.md](../../rules/page-schema.md).

The kit's own skills know its parts, so start with the one that fits: `astro-kit:astro-build` for
one part, `astro-kit:astro-compose` for a whole screen, `astro-kit:astro-theme` for colours,
spaces and type, `astro-kit:astro-debug` when a part does nothing.
`design-principles:design-screen` plans a new screen before any code.

1. **Find the part.** Run `make install`, then read `index.md` in
   `node_modules/@odere-pro/ui-components-kit-astro/dist/facts/`, and the file of the part. Its
   table is the only source for a prop. When no part fits, stop: add a row to the folder's
   `TODO.md` that names the missing part, and leave the need out.
2. **Find the folder.** [The feature map](../../../site/src/components/AGENTS.md) says what each
   folder does. Make a new folder only for a new job.
3. **Write it.** The markup goes in `<Name>.astro`, the data in a `.ts` file, the behaviour in a
   `<name>.client.ts` that exports one `bind…(window)` function. Send every address through
   `to()` in `site/src/site.ts`. Write no comments: a reason goes in the folder's `AGENTS.md`.
4. **Write the tests beside it**: a `.client.test.ts` for behaviour, with one hostile case, and a
   `.render.test.ts` for markup. Run one file:

   ```bash
   make site-test T=<name>
   ```

5. **Update the two docs of the folder**, then check them:

   ```bash
   make gate G=check-context-layers
   ```

6. **Build, and run the site gates and the kit's audit.**

   ```bash
   make site-build
   make site-kit-audit
   ```

7. **Look at it** with `make site-serve`, at 320, 390, 768 and 1280 pixels, in both modes, with
   the keyboard only once. Nothing may scroll sideways but a table, a code block or a diagram
   inside its own box.

## Layout rules and colours

`site/src/styles/site.css` holds the layout rules of the parts of a page. Beside it, `shell.css`
holds the rules of the side columns and `page-body.css` holds the rules of the body of a page. A stylesheet places things and does not draw them.

- Every value reads a `--ui-*` variable. A colour literal is a finding of the `site-tokens` gate.
- Do not select a `ui-` class. Give the kit part a class of the site, such as `class="opening"`,
  and place that.
- Prefer an intrinsic rule, such as `minmax()` in a grid, to a media query.
- The colours of a diagram are in `site/src/components/PageBody/diagram-theme.ts`. They read the
  same variables, so one drawing is right in both modes.

## Done means

- The part and its props come from the installed facts.
- The folder's `AGENTS.md` and `TODO.md` are true.
- `make site-build` and `make site-kit-audit` exit 0.
- The page was opened at four widths and in both modes.
