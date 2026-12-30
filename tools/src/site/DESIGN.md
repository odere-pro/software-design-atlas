---
description: "The reasons and the traps behind the programs that complete the built site, one section for each group."
tags: [design, tools, site]
timestamp: 2026-12-29T17:01:00Z
---

# Design of site

**Bottom line:** Read the section of a program before you change it. Each line is a reason or a trap that the code does not show.

## The order of the steps: `site/package.json`

- `site-publish.ts` runs first. It writes `index.json` and the records, and the later steps and the gates read them.
- `site-folder-stubs.ts` runs last. A stub is not a page, and no other step must meet one.
- A step that finds a fault writes nothing. The files of the last good run stay.
- A second run changes no byte. No step reads a clock, a random number or the network.

## The publish step: `site-publish.ts`, `page-facts.ts`, `site-sitemap.ts`, `built-assets.ts`

- The facts of the manifest come from the head of the built page, not from the front matter. The manifest thus says what a reader of the HTML sees.
- The place of a page is its kind, its band and its group. A page states all three or none.
- Astro names a page in the sitemap without `.html`. A static host has no file at that address, so the step adds the extension.
- Astro ships stylesheets that no page loads. `built-assets.ts` follows the imports from each page and removes the rest.

## The search file: `gen-search-index.ts`

- The file is plain JSON, and `site/src/components/SiteBar/search.client.ts` gets it when a reader opens the search.
- `SearchPayload` in `site/src/lib/types.ts` is its shape. Change the two sides together.
- A hub is not in the file, because its pages are.

## The files for machines: `site-records.ts`

- One builder makes the files, and the `site-files` gate builds them again and compares. A file on the site is thus what `kb.mjs` prints, byte for byte.
- A record with the name of another file is a finding.
- The links of `llms.txt` are relative to the root of the site, so a copy of the site works at another address.
- `llms-full.txt` has one marker line before each page. A reader can cut the file back into pages.
- `openapi.json` names the local server of `make http`, because the site itself serves no route.
- A tree with no content model has no knowledge base. The contract is then null, and that is not a fault.

## The corpus: `site-rag.ts`

- One program owns `rag/`. A whole run deletes the folder and writes it again, so no old document stays.
- A run for some pages writes `docs.jsonl` and `rag.json` from the whole set, because the fingerprint covers each row.
- The program reads nothing under `site/dist/`. `make rag` thus works with no built site.
- An empty `--dist` is misuse. It names the repository, and this program deletes a folder.

## The folder stubs: `site-folder-stubs.ts`

- Astro writes the hub `patterns.html` beside the folder `patterns/`. A static host has no answer for `/patterns/`, which a reader gets when they cut an address.
- The stub sends the browser to the hub with a relative refresh, and has a link for a browser that ignores it.
- `isFolderStub` in `tools/src/lib/site-routes.ts` keeps the stubs out of each walk over the pages.

## The deployed site: `site-smoke.ts`

- It checks what the host serves: an old copy, a file that is not there, or a missing path that answers 200. A build cannot see these.
- It waits 660 seconds at most. GitHub Pages lets a host cache keep `index.json` for 600 seconds, and it ignores the query (measured 2026-10-08).
- An old `index.json` ends the run. No other answer of that host is from this build.
- A fingerprint that is empty or wrong is misuse. A workflow that lost its output must fail and not skip the check.
- A host can ignore `Range` and send the whole `docs.jsonl`. The program reads only the first line in the two cases.

## The reader of a built page: `page-record-read.ts`

- The reader takes the words that belong to the page, not the words of a control. It skips a `summary`, a `button`, the language label of a code block and a hidden label. If not, the `site-parity` gate reports words that the record does not have.
- The reader skips the menu of the sections above the text: a `details` that holds a `nav`. If not, the lead below the menu is lost, and each link of the menu counts as a page to read first.

## The build in a test: `site-sandbox.ts`

- It removes `NODE_ENV`, `DEV`, `PROD`, `MODE` and each `VITE` variable. Vitest sets them, and Astro then builds a development site.
- One test builds a small site one time, and each test reads it. A build takes about 40 seconds.
- A build must not need git. A test puts a `git` that fails first on the path.
- `COPIED` has the `LICENSE` file, because the footer of each page links to it. Without the file, the `site-links` gate finds 1 dead link on each page of the sandbox.
