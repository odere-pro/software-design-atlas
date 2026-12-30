---
title: Hosting the site
description: What a host must do for the built site to load fast, namely compress text, cache fingerprinted files for good and revalidate pages, with the measured cost.
area: reference
owner: Oleksandr Derechei
tags: [performance, latency, throughput]
status: stable
---

# Hosting the site

Serve `site/dist/` with compression on and the cache rules below, or readers pay for bytes the
build already made small. The site is plain files and needs no server logic, so any static host
can do it; these are the settings that matter.

## What the host must do

1. **Compress every text file**: HTML, JavaScript, CSS, JSON, markdown, plain text and SVG, with
   brotli or gzip. The budgets in `tools/src/gates/check-site-budget.ts` hold the gzipped sizes,
   so compression is what the numbers assume. It matters most for `llms-full.txt`, the markdown
   of every page in one file.
2. **Cache the fingerprinted files for good**: send `Cache-Control: public, max-age=31536000, immutable`
   for everything under `_astro/` and for the stylesheets under `diagrams/`. Each name carries a
   hash of its bytes, so a changed file is a new name and no reader is left with a stale one.
3. **Make readers revalidate the pages and every file with a published name**: send
   `Cache-Control: no-cache` (or a short `max-age`) for every `.html` file and for the files
   beside them that keep their names: each page's `.md` and `.json`, `index.json`, `search-index.json`,
   `graph.json`, `openapi.json`, `llms.txt`, `llms-full.txt`, the files under `schema/` and the files under `rag/`. A page names the fingerprinted
   files it loads, so a fresh page is what points a reader at new scripts. The others keep their
   names because they are published addresses, and a reader that kept an old copy would cite a
   page that has since changed.
4. **Serve `404.html`** for an address the site does not hold, with status 404. That covers a
   missing `.json` too: a reader of the [retrieval contract](retrieval-contract.md) takes any
   status but 200 to mean the file is not there.

## What it buys

Measured on a slow phone profile (390px wide, CPU slowed 4 times, 1.6 Mbps, 150 ms
round trip, median of three), over a local server that compressed with brotli or did not:

| Measure | Compressed | Raw |
| --- | --- | --- |
| First contentful paint, the singleton page | 564 ms | 1172 ms |
| DOMContentLoaded, the largest case study | 1213 ms | 2199 ms |
| First search, from the click to the first result | 885 ms | 2292 ms |

A host that skips the second rule costs less but still costs: without `immutable`, a reader
revalidates the stylesheets, the scripts and the fonts on every page.

## What the 404 page does

A host serves `404.html` at the address that missed, such as `/patterns/a/b/missing.html`. It is
an ordinary page of the site, with the navigation, the search and a link to each area. It works at any
depth: each link and each file starts with the base of the site, `/software-design-atlas/`.

## Running it on your machine

The site needs a server, because its addresses start with that base. `make site-serve` builds the
site and serves it at `http://localhost:4321/software-design-atlas/`; `make site-open` opens that
address in a browser.

## Moving the site

The published root has one source. `REPO_OWNER` and `REPO_NAME` in
`tools/src/site/site-output.ts` build `PUBLIC_ROOT`, the repository link in the header and
the links to files the site does not publish. The Pages workflow sets `SITE_URL` from what
`configure-pages` reports, the address this repository publishes to, so a deploy after a
rename or a custom domain writes the right canonical links with no edit.

GitHub redirects a renamed repository's web and git addresses, but not its Pages site: every
page under the old project path answers 404. The host root, `https://odere-pro.github.io/`,
is the owner's user site, `odere-pro/odere-pro.github.io`, and it serves any path no project
claims. So old links stay alive through a page there for each old address, with an instant
meta refresh and a canonical link to the new one. Never create a repository under the old
name: GitHub then stops redirecting to the renamed one.

Crawlers read `robots.txt` only at the host root, so the sitemap line lives in that same user
site: `Sitemap: https://odere-pro.github.io/software-design-atlas/sitemap-index.xml`.

## Deploy and smoke check

The Pages workflow (`.github/workflows/pages.yml`) builds and checks the site, deploys `site/dist`,
then runs a smoke check against the live address (`tools/src/site/site-smoke.ts`). It waits until
the live `index.json` is the build's, then asks for the index, the two published schemas,
`llms.txt`, one record and a path the site lacks. It also checks the retrieval corpus under `rag/`:
the `rag/rag.json` header holds the `kb-rag-1` schema, its `fingerprint` equals the one the build
read from the same file, and the first line of `rag/docs.jsonl` parses as a row. A mismatch marks
the run red and rolls nothing back.

A pushed `v*` tag runs `.github/workflows/release.yml`, which creates the GitHub Release with
generated notes. The nightly RAG workflow attaches the synced store to the latest release as
`rag-<embedder>-<fingerprint12>.sqlite`.

## Check it

Read the response headers of one page, one record, one file under `_astro/` and one under
`diagrams/`. The page and the record should say `no-cache` and the other two `immutable`, each with
a `content-encoding`.
