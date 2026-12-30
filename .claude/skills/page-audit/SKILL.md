---
name: page-audit
description: "Read one built Astro page and its record as a machine reader does — the head facts, the record beside it, the ids of the body — measure its knowledge share and route each finding to its owner. Use when site markup changes, a component is added, or someone asks what an agent sees on a page. Not for how it looks (site-audit) or docs/ pages (kb.mjs)."
---

# Audit a built page

A gate proves that a page breaks no rule, not that a machine can use it well. This audit reads
the built page and the files beside it as text, never renders it, and asks six questions in a
fixed order. What a built page must be is [page-schema.md](../../rules/page-schema.md).

1. **Build first.** A stale `site/dist/` audits the last change, not this one.

   ```bash
   make site-build
   ```

2. **Pick the pages.** The page the change touched. For a change of a layout or of the kit's
   version, three: the home page, a hub, and a deep page with code and a diagram.
3. **Answer the six questions in this order**, and write each answer down:
   1. Does the head link the page's Markdown and its JSON record, and do both files exist?
   2. Do the `kb:*` metas and the JSON-LD say what the record says: title, description, area,
      status, tags?
   3. Is there one element with `data-kb-region="knowledge"`, and is the whole body inside it?
   4. Is every block id of the record an id in the page, once?
   5. Is there one `h1`, and do the headings go down one level at a time?
   6. Is there no script or style of the page's own, other than the mode script, the column script and the JSON-LD?
4. **Measure the knowledge share**: the bytes from the opening tag of the knowledge region to the
   end of the page, against the page's total.

   ```bash
   wc -c < site/dist/<page>.html
   grep -bo 'data-kb-region="knowledge"' site/dist/<page>.html | head -n 1
   ```

   The share is a trend across changes, not a pass mark: report it and set no threshold. A
   diagram is drawn inside the page, so compare a page with itself.
5. **Route each finding** to its owner: the head to `site/src/layouts/Page.astro` and
   `site/src/lib/page-meta.ts`; the body to `site/src/components/PageBody/`; the files beside the
   page to `tools/src/site/`; a kit element to the kit, through a row in the folder's `TODO.md`.
6. **Close on the gates.**

   ```bash
   make site-build
   make validate
   ```

## Done means

- Every question in step 3 has a written answer for every page read.
- The share is reported with both byte counts and no threshold.
- Every finding is fixed in its owner, or reported with its reason.
- `make site-build` and `make validate` exit 0.
