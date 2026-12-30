---
title: Testing the site
description: A hands-on walk through building, opening and testing the site — the commands, what each one prints, and what to try by hand in a browser.
area: reference
owner: Oleksandr Derechei
tags: [testing, testability]
status: stable
---

# Testing the site

This page walks you through testing the site by hand, from a fresh clone to a change you watch
break and then restore. It is for whoever tests the site before a release. Run the commands from
the repository root.

## Set up

Do this once per clone, and again when `package-lock.json` or one of the three `package.json`
files (the root's, `tools/`'s and `site/`'s) changes.

1. Use the Node version in `.nvmrc` (24). With nvm, `nvm use` reads the file; `node --version`
   should then print `v24.…`.
2. `make install` runs `npm ci` for the whole workspace. It writes a stamp inside
   `node_modules`, so later targets skip it until the lockfile, the root `package.json`,
   `tools/package.json` or `site/package.json` changes.
3. `make site-deps` downloads the headless Chromium the build draws diagrams in, and the one
   the reader flows run in. Playwright keeps it outside the repository, so `make site-clean`
   never removes it.
4. `git config core.hooksPath .githooks` turns on the pre-commit hook, which runs the gates on
   what you stage ([why](working-in-this-repo.md#the-staged-tree-pre-commit)).

```bash
nvm use
make install
make site-deps
git config core.hooksPath .githooks
```

## Build and open

### Build

`make site-build` runs lint, the site's unit tests, the type check and Astro, then the programs
that write the machine-readable files, then the site gates. It ends with one line per gate and a
total:

| Gate line | What it proves |
| --- | --- |
| Site built links | every link and fragment lands on a built file and anchor, every link to a repository file on GitHub names a file in the tree, every page sits in exactly one hub, in reading order |
| Site files | each page's Markdown source and JSON record sit beside it, equal to what `docs/` and `kb.mjs record` give, with `index.json`, `search-index.json`, `graph.json`, the schemas, `llms.txt` and `llms-full.txt` ([the contract](retrieval-contract.md)) |
| Site RAG corpus | `rag/` holds exactly the documents, `docs.jsonl` and `rag.json` the knowledge base yields ([the contract](retrieval-contract.md)) |
| Site and markdown agree | each built page says what its record says, with the same ids and the same words |
| Site accessibility floor | the static checks: the language, one main heading, named graphics |
| Site noise | no page carries text or markup that no reader and no program uses |
| Site accessibility in a browser | axe-core over the pages in Chromium, in both modes |
| Site search facts | no two pages share a title, every description fits a search result, each page has one public address, and the sitemap lists exactly the pages open to search |
| Site size budget | every page and every shared file is inside the sizes in `BUDGETS` (`tools/src/gates/check-site-budget.ts`) |

A clean build ends `✓ <n> gates, no findings`. A red line names the page and the fix, and the
command exits non-zero, but `site/dist/` is still written, so you can open what failed.

The first build draws every diagram and takes minutes. The drawings stay in `site/.astro/`, so the
next build draws only what changed. `make site-clean` removes them.

### Open it on your machine

`make site-serve` builds the site and serves it at
`http://localhost:4321/software-design-atlas/`. Stop it with Ctrl-C. `make site-open` opens that
address in your browser. The site needs a server: a page opened from the folder finds none of its
styles, because every address starts with the base of the site
([Hosting the site](hosting-the-site.md)).

### Live reload while you edit

`make site-dev` starts Astro's development server on the same address. It draws a page when you
open it, and the page reloads after an edit under `docs/` or `site/src/`. It shows less than a
build, so never sign a change off from it:

- **There is no search file.** The search says "The search did not load. Try again."
- **There are no machine-readable files**: no record, no Markdown source and no `index.json`.
- **No gate runs.** Nothing checks links or accessibility.

## Run the safety nets

Before you commit a change that touches the site, run `make verify`: it runs `make site-build`,
`make site-e2e` and `make validate` in that order and stops at the first red step. The three
below are the same commands one at a time.

### The gates over the source

`make validate` runs every gate that needs no build: the rows of `docs/data/gates.json` with no
`local_target`. It ends `✓ <n> gates, no findings` or with one block per red gate: the finding, a
`repro:` command, a `fix:` line and a `more:` link to its section in
[Triage a red gate](../reference/triage.md).

### The reader's flows

`make site-e2e` runs the flows under `tools/e2e/` over the built site, each at three sizes:
`desktop` (1600px), `tablet` (800px) and `phone` (390px, touch). It serves `site/dist` under the
real base path, takes under a minute and never rebuilds. A flow finds each part by its role and
its name, as a reader with a screen reader does, and it fails on any console error it does not
expect. With no Chromium the gate skips and exits 0 on your machine; CI sets
`KB_REQUIRE_BROWSER=1`, which makes a missing browser a failure.

| File | What its flows hold |
| --- | --- |
| `navigation.spec.ts` | the way from the home page to a page, the areas, the neighbours, read first, mentioned by, where next, deep links, the outline, the stack page, a missing address |
| `search.spec.ts` | a name, a tag, a term, the keyboard, no match, a search file that does not load |
| `marks.spec.ts` | favourite, practiced with the count of a hub, read at the end of a page, continue, the filter of a hub, export, clear and import |
| `reading.spec.ts` | no sideways scroll, the two modes, blocked storage, the copy button, a diagram, a diagram opened large, a long code block, the summary below the title, the skip link |

After you add or change a flow, run `make site-e2e-repeat`: it runs every flow three times in a
row. A flow that passes once and fails once in three is a flake, usually a read that does not wait
for the page to settle; fix it with an `expect` that polls, never with a retry.

To watch one flow, or stop inside it, run Playwright yourself with the same config:

```bash
npx playwright test -c tools/e2e/playwright.config.ts --list
npx playwright test -c tools/e2e/playwright.config.ts --headed --grep search --project desktop
npx playwright test -c tools/e2e/playwright.config.ts --debug --grep marks-page --project phone
```

- **`--list`** prints every run and the total, and runs nothing.
- **`--headed`** opens a visible browser; `--grep <flow>` picks flows by title (a regular
  expression); `--project <name>` picks one of the three sizes.
- **`--debug`** opens the Playwright Inspector and pauses on the first step.

A failed run leaves an `error-context.md` under `$TMPDIR/kb-e2e-results/`, with the page's
accessibility tree at the moment it failed. If a run says that port 4719 is already used, a server
from an interrupted run is still up. `lsof -nP -iTCP:4719 -sTCP:LISTEN` names it: stop it, or run
`KB_E2E_PORT=4720 make site-e2e`.

### Screenshots for your eyes

`make site-shots OUT=/tmp/kb-shots` writes one PNG for each page, width and mode of its set, named
like `desktop-home-dark.png`. No gate reads them; they are for you to look at.

### When something is red

Every red line names its gate. Its section in [Triage a red gate](../reference/triage.md) says
what it protects and how to fix it, and the **gate-red** skill
([SKILL.md](../../.claude/skills/gate-red/SKILL.md)) finds the section and the one command
that reproduces the failure.

## What to test by hand

Run `make site-serve`, then walk the table in a desktop browser. Each path starts at
`http://localhost:4321/software-design-atlas/`. The last column names the flow that checks the same
thing on every run, so a row that fails by hand but passes there is a gap in the flow.

| Open this | Do this | You should see | Guarded by |
| --- | --- | --- | --- |
| `index.html` | Follow **Open Patterns**, **Open Network**, **Open Resilience**, then **Circuit Breaker** | A hub at each step, then the page with its title | `home-to-page` |
| `patterns/distributed/resilience/circuit-breaker.html` | Read the side columns | The name of the site, the search, the areas and the pages of Resilience on the left, with this page marked; the sections on the right | `areas`, `pages-in-the-area`, `outline`, `home-from-a-page` |
| the same page | Press the button at the top of each column, drag the edge of a column, then go to another page | The column closes and opens, its width changes, and the next page keeps both | `collapse-a-column`, `resize-a-column` |
| the same page | Scroll down, go to another page, then press Back | The bar **Part of the page read** follows the scroll, starts at 0% on the new page and shows the old place after Back | `read-progress` |
| the same page, at 390px | Press **List of areas**; follow the link up to Resilience at the foot of the page | The list opens and each link lands; the hub lists the pages of the area; nothing scrolls sideways | the same flows, `no-sideways-scroll` |
| `map/stack.html`, at 390px | Press **On this page**, then **Not for sale** | The list of sections opens above the text, and the link lands | `outline-of-a-map` |
| the same page | Follow **Timeout / Deadline** under the title | The page to read first opens | `read-first` |
| the same page | Read the two cards below the opening, then follow **The reasons: When to use it** | The cases to use and to avoid, then the block with the reasons | `summary-first` |
| the same page, at its foot | Follow a page under **Mentioned by**, then the **Next** and **Previous** links | Each link lands on the page it names | `mentioned-by`, `where-next` |
| the same page, at its foot | Open **Markdown** and **JSON record** | The source of the page and its record, as text | `page-as-data` |
| `…/circuit-breaker.html#tradeoffs-con-2` | Paste the address into the bar | The page opens at that item | the `deep-link` flows |
| any page | Press Ctrl K (⌘ K on a Mac), type `circuit breaker`, press Enter | Circuit Breaker is the first result, and Enter opens it | the `search` flows |
| any page | Press the mode button, then go to another page | The mode changes and stays; the first visit follows your system | the `mode` flows |
| any page | Press Tab once, then Enter | A **Skip to the content** link shows, and the focus moves past the navigation | `skip-link` |
| `patterns/gof/structural/decorator.html` | Copy a code sketch and paste it | The code of the sketch, whole | `copy-a-sketch` |
| `designs/ad-click-aggregator.html`, at 390px | Swipe the first diagram sideways | The words are large enough to read, and the diagram moves inside its own box | `diagram` |
| `patterns/distributed/resilience/circuit-breaker.html` | Press **Open the diagram large**, then the close button | The diagram fills the window, then the page shows again | `diagram-large` |
| the same page, in **Code sketch** | Press **Show the code: 38 lines of TypeScript** | The code shows, with its language and its colours | `long-code` |
| `hazards.html` | Press a filter, then **All** | The list keeps the rows of that filter, then shows every row | `filter` |
| a page, then its hub | Press **Practiced**; open the hub | The row says Practiced, and the bar at the top says "1 / 16 read" and "1 practiced" | `practiced` |
| a page, then its hub | Read to the end of the page; open the hub | The row says Read | `read-at-the-end` |
| `progress.html` | Read a page, then open **My progress** | The page names the last page, with a link | `continue` |
| `marks.html` | Export the marks, clear them, import the file | The lists empty only after you confirm, and the file brings them back | `marks-page` |
| `map/stack.html` | Follow a product, then a page name in the first column | The vendor's documentation, then the page | `stack` |
| `patterns/no/such/page.html` | Follow a link of the page | The not-found page, with the navigation and the areas | `not-found` |

The search finds a page by its title, its tags and the terms of the glossary, and by nothing else:

- `circuit breaker` → Circuit Breaker; `pub/sub` → Publish-Subscribe
- `resilience` → the Resilience theme, then the pages tagged with it
- `my thread pool is exhausted and every request hangs` → nothing: a symptom is not searched

`make tools-test T=search-relevance` runs the rule over every page: its own title lists it on the
top step, and each tag lists every page that carries it. A symptom in a reader's own words is
`kb.mjs find`'s to answer, and `docs/data/search-oracle.json` holds those queries.

## Try the retrieval system

The retrieval system answers the same questions as `kb.mjs` on three surfaces and two lanes
([the contract](retrieval-contract.md), [every operation](../reference/tools.md)). Walk the
table from the repository root. The **Status** column says whether the row ran: `verified
2026-11-09` is a row run that day against the live corpus; `not yet run` is a row whose
expected result comes from the docs and the recorded numbers, and nobody has watched it
yet. The hybrid rows need Ollama running with `qwen3-embedding:8b` pulled (`ollama pull
qwen3-embedding:8b`, 4.7 GB) and the store in `tmp/rag.sqlite`, which `make rag-ready` fills in
about 21 minutes on a GPU. A row whose expected result changed with the default embedder on
2026-11-10 is `not yet run` until someone watches it again.

| Run | You should see | Status |
| --- | --- | --- |
| `node scripts/kb.mjs find "one slow dependency blocks my threads" --json` (no store set) | `"lane": "keyword"`, `"store": null`, `"fallback": null`; Bulkhead is the first hit, and every hit's `doc` is `null` | verified 2026-11-09 |
| `ATLAS_RAG_STORE=sqlite:tmp/rag.sqlite node scripts/kb.mjs find "one slow dependency blocks my threads" --json` | `"lane": "hybrid"`, a `store` object with `"fresh": true` and `"staleDocs": 0`, `"fallback": null`; Bulkhead is first, and its `doc` names the retrieval document that matched | verified 2026-11-09 |
| `make mcp`, then paste `{"jsonrpc":"2.0","id":1,"method":"tools/list"}` and press Enter | One JSON-RPC line back listing eight tools: `atlas_find`, `atlas_brief`, `atlas_get`, `atlas_record`, `atlas_related`, `atlas_resolve`, `atlas_doc` and `atlas_ls`, and a ninth, `atlas_reindex`, when a vector store is set (`make mcp` sets `tmp/rag.sqlite` when it exists). `initialize` answers `serverInfo.contract` as `kb-mcp/1`. Stop it with Ctrl-D | verified 2026-11-09 (the server run directly, not through `make`) |
| `make http`, then in a second terminal `curl -s -H 'content-type: application/json' localhost:8787/tools/atlas_find -d '{"q":"one slow dependency blocks my threads"}'` | The `atlas_find` answer as JSON text, Bulkhead first; the lane is `hybrid` when `tmp/rag.sqlite` exists or `ATLAS_RAG_STORE` names a store, since `make http` sets the store itself when the file is there and the environment names none, and `keyword` otherwise. The question is embedded with the embedder the store records, unless `EMBED=` is given on the command line | verified 2026-11-10 (lane `hybrid`, embedder `ollama:qwen3-embedding:8b`, Bulkhead first) |
| `curl -s localhost:8787/mcp -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'` while `make http` runs | One JSON-RPC response listing eight tools; `atlas_reindex` joins them when the server has both a store and `ATLAS_HTTP_TOKEN` | verified 2026-12-28 (the server run directly, not through `make`; Claude Code connected to the same URL and called `atlas_find`) |
| `make mcp-dev`, then save a change to a description in `tools/src/kb/ops.ts` and send `tools/list` to `localhost:8788/mcp` again | The server prints that it restarts, and the list carries the new words; put the file back afterwards | verified 2026-12-28 (served about a second after the save) |
| `curl -s localhost:8787/openapi.json` while `make http` runs | The OpenAPI 3.1 document, with a path `/tools/atlas_<op>` for each of the nine operations, and `/mcp` | verified 2026-11-09 |
| `make rag-eval` | Three lines, one per lane, each ending in a `by set:` clause; hybrid reads 41/16/17/18/18/20/18 across core, paraphrase and blind-1 to blind-5, vector 19/14/17/19/19/20/19 and keyword 41/16/11/14/17/18/15, on the `qwen3-embedding:8b` store. The target passes no floors, so it prints no `FAIL` line whatever the counts: compare each with `docs/data/rag-floors.json`, or judge them with `make gate G=rag-eval` (the keyword lane) and `node_modules/.bin/tsx tools/src/rag/eval.ts --store sqlite:tmp/rag.sqlite --embed ollama:qwen3-embedding:8b --floors docs/data/rag-floors.json` (every lane, the hybrid one by its `hybrid@ollama:qwen3-embedding:8b` floors). With `EMBED=ollama:nomic-embed-text` on a nomic store, hybrid reads 41/16/12/16/19/19/17, judged by plain `hybrid` as the nightly runs it | verified 2026-11-10 (`make rag-ready`, which ends in this eval: the vector and hybrid lines as stated); the keyword line and the nomic clause measured again 2026-12-24 |
| `make rag-bench MCP=1 BUDGETS=docs/data/rag-budgets.json` | One summary line, such as `[rag-bench] keyword p95 9.4 ms · embed p95 148.8 · vector p95 38.9 · hybrid p95 48.0 · store 197.5 MB · 12102 vectors` on the `qwen3-embedding:8b` store; the MCP server's memory goes only into the report, `tmp/rag-bench.json`, as `"mcp":{"rssMb":910.3}`; no finding, since the keyword and hybrid p95, the store's bytes and `mcp.rssMb` each sit under their ceiling in `docs/data/rag-budgets.json` (25 ms, 100 ms, 420,000,000 bytes, 2,100 MB) | verified 2026-11-10 (hybrid p95 44.7 ms, `mcp.rssMb` 940.4, no finding) |
| `make rag-fetch` | Until the live site carries the corpus (`rag/rag.json`), `FAIL: … rag/rag.json answered HTTP 404`; then, with no published store: `no published store for corpus <fp>; the keyword lane answers until the nightly run publishes one`. Once the nightly has published one: its `ollama:nomic-embed-text` store downloaded to `tmp/rag.sqlite` after its sha256 matched, replacing any `qwen3-embedding:8b` store there. It serves under the default without a resync, since the hybrid lane takes the embedder the store records | verified 2026-11-10 (the HTTP 404 case; the live site predates the corpus) |
| `ATLAS_RAG_STORE=sqlite:tmp/rag.sqlite node scripts/kb.mjs reindex circuit-breaker` | One line, `[reindex] +0 ~0 -0 =32 in <seconds>s; sqlite:tmp/rag.sqlite (ollama:qwen3-embedding:8b), fresh` for a page already in the store (`ollama:nomic-embed-text` on a fetched store) (the counts are added, changed, removed and the page's documents; `--json` gives the same as an object); a find with `--json` afterwards shows that page's documents no longer counted in `staleDocs` | verified 2026-11-10 (`+0 ~0 -0 =32`, `ollama:qwen3-embedding:8b`, fresh) |

## Change something and watch it

### Edit a page

Make one edit through a writer and one by hand, then rebuild:

```bash
node scripts/kb.mjs set circuit-breaker --essence "Stops calling a service that is already failing, so callers fail fast"
make gen && make site-build
```

For the hand edit, open `docs/patterns/distributed/resilience/circuit-breaker.md` and add a
sentence to the paragraph under the H1 before you run the two commands. After the build:

- The page shows your sentence near the top, under its title.
- The Resilience hub shows the new line beside Circuit Breaker, and so does its search result.
- `make gen` rewrote `docs/data/prerequisites.json` and `docs/reference/prerequisites.md`,
  because that list shows each page's description.

Restore the page, then run `make gen` again and check that nothing is left over:

```bash
git show HEAD:docs/patterns/distributed/resilience/circuit-breaker.md > docs/patterns/distributed/resilience/circuit-breaker.md
make gen
git status --short
```

If `git status` still lists `docs/data/prerequisites.json` with only its `updated` date
changed, restore that file the same way.

### Break a link

Open `docs/hazards/god-object.md` and misspell the `dependency-injection.md` link on the first
line that has one (`dependency-injectoin.md`). Then:

- **`make validate`** goes red on two gates: `repo-links` names
  `docs/hazards/god-object.md:51`, and `tests-vitest` fails the two tests that run that gate over
  the real tree.
- **`make site-build`** goes red on Site built links. The build turned the link into a link to
  the file on GitHub, since the site publishes no such page, and the gate names
  `site/dist/hazards/god-object.html` and the missing path.
- **`make site-e2e`** stays green. The flows walk the reader's paths, not every prose link: that is
  Site built links' job.

Restore the file and rebuild:

```bash
git show HEAD:docs/hazards/god-object.md > docs/hazards/god-object.md
make site-build
```

Restore with `git show HEAD:<path> > <path>`, never `git checkout -- <path>`: other sessions
stage into the same index ([why](working-in-this-repo.md#staging-and-restoring)).

## The authoring loop

Most changes to a page go through `scripts/kb.mjs`, which reads the corpus a block at a time
and writes through validated writers:

```bash
node scripts/kb.mjs find "one slow dependency blocks my threads"
node scripts/kb.mjs get circuit-breaker --block usage
node scripts/kb.mjs related circuit-breaker
node scripts/kb.mjs validate circuit-breaker
make gen && make validate
```

`node scripts/kb.mjs` alone prints every command. The first four above only read, and so
do `brief`, `backlinks`, `refs`, `ls`, `record` (a page as data), `graph` (the link graph)
and `resolve` (is a citation still true). `set`, `wild`, `production`, `explain`,
`examples`, `usecases`, `link`, `unlink` and `new` are the writers, as in [Edit a page](#edit-a-page); anything
else on a page is a hand edit under the page rules in
`.claude/rules/markdown-authoring.md`. `make gen` rebuilds every generated block and
reference page, and a second run writes nothing; `make validate` then checks the lot.
Rebuild the site only when you want to see the page.

## What the tests do not cover

The gates and flows prove that the site works; they do not prove that it reads well.

- **Visual taste**: spacing, hierarchy and colour choices past the contrast floor. Look at the
  `make site-shots` pictures, or run the **site-audit** skill, which walks the same pages and
  reports what looks wrong, each finding measured.
- **Copy quality**: whether a page's prose is clear, true and in the house register. Review
  catches it, with the kb-design-review and kb-fact-check skills for depth.
- **Widths other than the three**: the flows run at 1600px, 800px and 390px, and the screenshots
  add more. Drag the window through the widths between, past 880px and 1266px where the side
  columns appear, yourself.
- **What a machine reader sees**: the **page-audit** skill reads one page's record and Markdown.
- **Other browsers**: every automated run uses Chromium. Open the site in Safari and Firefox
  once before a release.
