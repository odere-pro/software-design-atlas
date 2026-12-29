# Plan: kit UI, house-rules conventions, project review and a clean history for the Software Design Atlas

Multi-session on purpose. Each step lands as one signed commit with `make validate` green and
ends in a "Done when" that the next session checks first. Step P0 copies this plan to
`plans/kit-migration.md` with a `## Progress` checklist. The untracked root `PLAN.md` (the RAG
plan) is not touched.

## Progress

- [x] P0 — Safety and baseline
- [x] P1 — Plugins, `devkit.toml`, three make targets
- [x] P2 — Context docs: `AGENTS.md` + `TODO.md`
- [x] P3 U1 — Spike (not committed)
- [x] P3 U2 — Shell
- [x] P3 U3 — Page parts
- [x] P3 U4 — Hubs, home, map pages, marks
- [x] P3 U5 — Tools, gates, local run
- [x] P3 U6 — Folder docs, rules, skills
- [x] P4 — No comments
- [x] P5 — Review
- [x] P6 — History

### State on 2026-12-29

P3 is done. The site has the kit only. Its gates, unit tests, browser flows and docs are new, and
`make site-serve` runs it on this computer.

P4 is done. No code of the repo has a comment, and the `no-comments` gate holds each folder but
`plans/`. The reasons are in the `AGENTS.md` and `DESIGN.md` of each folder.

P5 is done. The open findings are rows of the `TODO.md` files.

The site. Each number is a measurement before and after the fix:

| Finding | Before | After |
|---|---|---|
| The filter of a hub and the web font move the page on a phone (layout shift, `hazards.html`) | 0.115 | 0.018 |
| The same on `marks.html` | 0.102 | 0.025 |
| The live server reads all pages before it shows the first one | 50 s, then 56 s | 10.5 s, then 0.3 s |
| An edit under `docs/` does not show on the live server | never | after a reload |
| A page that the browser keeps for Back shows old marks | old marks | new marks |
| A new version of Mermaid shows the old drawings | old drawings | draws again |

No fault: 492 loads (each fourth page at 320, 390, 768 and 1280 px) have no sideways scroll, no
control under 24 px and no motion with reduced motion on. One key in the search costs 1 ms. Marks
in 2 tabs agree. Two builds can write the diagram cache at the same time.

The tools engine:

| Finding | After |
|---|---|
| Two `kb.mjs` writers at the same time lost an edge | Each edge stays, or the second writer gets an error |
| A stopped sync left vectors of two model builds | One build only |
| A client that left kept its HTTP slot | The slot is free, and a write runs on |
| Two processes could take one stale lock | One process takes it |
| `kb.mjs ls` used 63 ms of processor time for each call | 7.3 ms |
| `kb.mjs find` and `brief` used 60 ms and 59 ms | 33.5 ms and 32.8 ms |
| The file store wrote 3,488 MB for one sync | 191 MB |

The gates and the driver have no fault. On a loaded machine the test suite passed its time limits, so
a test that reads each page has 30 minutes. The limit only stops a test that hangs.

## Baseline

Measured on the untouched tree (`5bb1045`), 2026-12-29.

| What | Value |
| --- | --- |
| Local gates | 57, of which 9 read the built site; all pass once the banned word in the untracked `PLAN.md` is changed |
| Site build | 490 pages, 121 s in all, 10 s of it in Astro; `dist/` is 186 MB |
| Site gates | 108 s, `site-axe` alone is 108 s |
| Home page | 73,525 bytes of HTML, 10,701 gzipped |
| Pattern page (`circuit-breaker`) | 234,834 bytes of HTML, 32,372 gzipped |
| Hub (`creational`) | 47,507 bytes of HTML, 6,610 gzipped |
| Main stylesheet | 80,171 bytes |
| Pictures | 7 pages, 4 widths, 2 themes, in `~/Git/_backups/atlas-shots-2026-12-29` |

- The whole `make validate` took 26 minutes under a load of 200 and six tests timed out. They pass
  on a quiet machine, so time it again in P5.

## Context

The owner wants the atlas to follow the standards of his other repos: the plugins of his two
marketplaces, a site UI built only from `@odere-pro/ui-components-kit-astro`, no comments in
code, the house-rules context folders (`AGENTS.md` + `TODO.md`) and Simplified Technical
English, then a whole-project review, then a logical git history under his own name.

Decisions the owner made in this session:

| Question | Decision |
| --- | --- |
| UI depth | Remove Starlight. Build the page shell and every part from the kit |
| Kit gaps | Use what the kit has. Remove a feature the kit cannot draw. No hand-built substitute |
| Offline | Drop `file://` (spec `kb.site.offline`). HTTP only, with a make command for a local run |
| Comments | Remove every comment in the whole repo. Each "why" moves to a folder doc |
| Context docs | `AGENTS.md` + `TODO.md` per folder, `CLAUDE.md` is a pointer, add `devkit.toml` |
| Review | Whole project: performance, responsiveness, concurrency. Report, then fix |
| History | Rewrite into logical commits, all authored and signed by the owner, no Claude author or co-author |

Facts found that shape the plan:

- Both marketplaces are already registered on this machine. The repo only needs the project keys.
- npm has kit `0.6.0`. It needs Astro 7 (the site has 7.3.2). Its facts live in
  `node_modules/@odere-pro/ui-components-kit-astro/dist/facts/`.
- Kit `AppNav` is flat. 0.6.0 has no Breadcrumbs, Pager, Disclosure or prose stylesheet.
- `agentic-dev-kit/site` is a working reference: a docs site on the same kit.
- About 22,500 comment lines in about 700 files. No gate reads a header comment, but 8 kinds of
  comment do work today (listed in P4).
- A pointer-only `CLAUDE.md` fails today's `context-layers` gate, and 9 programs select files by
  the name `CLAUDE.md`.
- History today: 2 commits. `5bb1045` is local only, unsigned, has a work e-mail as author and a
  `Co-Authored-By: Claude` trailer. `origin/main` (GitHub) holds only `0af6644`.

## What the site loses (the owner accepted "remove what is missing")

- The nested sidebar of 447 pages. `AppNav` lists the areas; each area hub lists its pages.
- Breadcrumbs, the previous/next pager as a control, the phone "On this page" menu.
- Diagram tools (zoom, pan, fit). A diagram is a static SVG in a kit `Figure`.
- Collapsed code sketches (no Disclosure). A sketch shows as an open code block.
- The three-state theme button. `ModeSwitch` has dark and light; the system setting rules the first visit.
- The HTML data layer (bare `data-*` facts). The machine layer stays in the JSON record beside
  each page, `llms.txt`, the RAG corpus and the `<head>` data.
- Opening the site from a folder.

Each lost part gets a row in a `TODO.md`, so it comes back when the kit ships the component.

## Order

P0 safety → P1 plugins → P2 context docs → P3 UI on the kit → P4 comments → P5 review →
P6 history. P4 on `tools/src/{kb,rag,mcp,gen,contract}` may run in a second session while P3
runs. Never two sessions on `site/` or on `tools/src/{site,gates,lib}`.

Rules for every step: branch `kit-migration`, stage exact paths, one commit per step with the
`git-commit-style` skill, signed, no attribution trailer, no push. New and changed Markdown
passes `make ste FILE=<file>`.

## P0 — Safety and baseline (small)

- `git bundle create ~/Git/_backups/software-design-atlas-<date>.bundle --all`.
- Repo identity, this repo only: `user.name "Oleksandr Derechei"`, `user.email odere.pro@gmail.com`
  (the `~/Git/CLAUDE.md` rule). Global `user.name` is unset today.
- Branch `kit-migration`. Copy this plan to `plans/kit-migration.md`.
- Record the baseline: wall time of `make validate` and `make site-build`, the `site-budget`
  numbers, and `make site-shots` pictures of 6 pages at 4 widths in both modes.
- Done when: the bundle exists, one test commit shows `%G?` = `G`, the baseline is in the plan file.

## P1 — Plugins (small)

- `.claude/settings.json`: add `extraKnownMarketplaces` (both, GitHub source, the form
  `ui-components-kit/.claude/settings.json` uses) and `enabledPlugins`:
  `house-rules@agentic-dev-kit`, `team-build@agentic-dev-kit`,
  `astro-kit@ui-components-marketplace`, `design-principles@…`, `storybook-kit@…` (astro-kit
  uses both).
- Not enabled, with the reason: `pii-guard` (it refuses to read 36 tracked files that hold
  example e-mails), `gateway-guard` (it refuses Bash commands with an external URL; the repo has
  no model gateway), `reg-check` (medical and regulation rules, needs pii-guard), `eval-kit`
  (nothing to run), `svelte-kit` (no Svelte).
- New `devkit.toml`: `[project] apps=["site"]`; `[lints] ste_level=1, code_comments="ban"`;
  `[structure] roots=["site/src/components","tools/src"], tests="off",
  code=[".ts",".astro",".css",".mjs"], file_table=true, feature_map=true`;
  `[frontmatter]` with `exempt` = the 4 defaults + `docs/**`, `plans/**`, `.claude/**`;
  `[context] 120/80/600`; `[verify] full="make validate"`.
- Makefile targets: `devkit-check` (`python3 -m devkit_context check`), `site-kit-audit`
  (`ui_astro.facts` then `ui_astro.audit` on `site`), `ste FILE=` (`devkit_lints.ste_check`).
- The plugins load at session start. P2 starts in a new session.
- Done when: a new session lists the `astro-kit:` and `house-rules:` skills, and `make validate` is green.

## P2 — Context docs: `AGENTS.md` + `TODO.md` (medium)

- Root: `AGENTS.md` holds what root `CLAUDE.md` holds (goal, hard rules, commands, routing, the
  skill list) plus the "Context layers" table L0 to L4. `CLAUDE.md` becomes front matter and
  `@AGENTS.md`, as in `~/Git/_workspace/template/`.
- `tools/`, `tests/`, `docs/`, `scripts/`, `site/`: `CLAUDE.md` → `AGENTS.md` (front matter,
  `# <folder>`, `**Bottom line:**`, `## Why`, `## How`) and a `TODO.md`. The `Don't` items go
  under How.
- `tools/src/AGENTS.md` and `site/src/components/AGENTS.md` get the feature map. Each folder
  of `tools/src/` gets `AGENTS.md` (file table with glob rows; the gate list stays in
  `docs/data/gates.json`) and `TODO.md`.
- Gate: `tools/src/gates/check-claude-md.ts` → `check-context-layers.ts` (id `context-layers`
  stays). It holds in Node what `lint_structure` FS-01 to FS-06 and FS-08 and `lint_context`
  CX-01 to CX-04 hold, so CI needs no plugin. `make devkit-check` must also print 0 problems.
  The nested component rule stays until P3 ends.
- Re-point every name-based reader: `check-claims.ts` (`isClaimFile`),
  `check-doc-frontmatter.ts` (layer regime), `check-docs-map.ts`, `check-tags.ts`,
  `check-harness-routes.ts` (`findLayers`), `tools/src/lib/fixtures.ts` (`layersTree`),
  `.claude/hooks/after-write.sh`, `.githooks/pre-commit` (`RELEVANT`), the registry row,
  `.github/workflows/validate.yml`, `docs/reference/triage.md`, then `make gates`.
- `AGENTS.md` and `TODO.md` go into `.prettierignore`: Prettier pads the TODO table header and
  the lint compares it as a literal.
- Docs: rewrite `docs/concepts/context-layering.md`; fix `skill-routing.md`,
  `working-in-this-repo.md`, `inbox.md`, the skills `docs-sweep` and `retire-gotcha`, `HANDOVER.md`.
- Done when: `make validate` and `make devkit-check` are green and no `CLAUDE.md` exists but the
  root pointer and the 33 component layers.

## P3 — The UI on the kit (large; six commits U1 to U6)

Work with the skills `design-principles:design-screen`, then `astro-kit:astro-setup`,
`astro-build`, `astro-compose`, `astro-theme`, `astro-check`, `astro-test`. Read props only from
the installed facts. Reference: `~/Git/agentic-dev-kit/site`.

**U1 — Spike, one pattern page, one case study, one hub.** It must answer:

1. Body: the page's record (`recordOf` in `tools/src/kb/record.ts`) → clean Markdown
   (`serialize` in `tools/src/lib/kb-record.ts`, `renderBody` in `tools/src/rag/rag.ts`) →
   `parseMarkdown` → `<Markdown tree omitTitle part="1">`.
2. Heading ids equal the record's block ids, so `#usage` links and RAG URLs still land.
3. A mermaid fence becomes an SVG at build time inside a kit `Figure`.
4. `Toc` from `tree.sections`; `SearchDialog` with `remote`, fed by the ranking in
   `tools/src/lib/site-search.ts`.

Stop and ask the owner if 2 or 3 fails. Do not ship diagrams as code or break deep links.

**U2 — Shell.** `site/package.json`: remove `@astrojs/starlight`; add the kit packages `astro`,
`core`, `css`, `markdown` at exact `0.6.0` and `@astrojs/sitemap`, each with its reason.
`astro.config.mjs` → `astro.config.ts`: no Starlight, a real `base` (`/software-design-atlas/`),
`build.format: 'file'` so published URLs stay. `content.config.ts`: `glob` loader and the same
fields in an own schema. New `src/layouts/Page.astro` (`DocLayout`, `AppNav`, `ModeSwitch` with
`mode.prePaint`, `SearchDialog`, `Toc`, `ProgressBar`, the head data from `Head.astro`),
`src/pages/[...slug].astro`, `src/pages/404.astro`, a `to()` link helper for the base.

**U3 — Page parts.**

| Today | After |
| --- | --- |
| Starlight frame, header, columns, skip link | `DocLayout` (`title`, `kicker` = area, `skipLabel`) |
| Sidebar, SidebarScroll, MobileMenuToggle | `AppNav`: one link per area hub, `current` set per page |
| Breadcrumbs, LanguageSelect, DiagramTools, HomeSearch | removed |
| PageTitle, PageIntro | `DocLayout` title, `Lead` |
| TocTracking | `Toc` |
| Search | `SearchDialog` |
| ThemeToggle, ThemeProvider | `ModeSwitch` |
| MarkdownContent, CopyButton | `Markdown` (its code blocks carry the kit `CopyButton`) |
| ReadProgress | `ProgressBar` with `template` |
| PrerequisiteCard | `Callout` |
| NextSteps, MentionedBy, ViewSource, SocialIcons | `Section` with `List` and `Link` |
| PageMeta, Shield | `Badge`, `Popover` |
| Favourites, Practiced, ReadState | `Button` with `pressed`; one store module, `src/lib/store.ts` |

**U4 — Hubs, home, map pages, marks.** Astro routes built from `Card`, `List`, `Link`, `Table`,
`StatTiles`, and `FilterBar` in place of Facets. They read `docs/data/site-structure.json`
through `tools/src/lib/site-routes.ts` (`placedHubs`, `placedPages`). `gen-site-hubs.ts` and
`gen-map-pages.ts` stop writing `.mdx`.

**U5 — Tools, gates, local run.**

- Styles: delete `tokens.css`, `layout.css`, `primitives.css` and the 26 component stylesheets.
  One unlayered `src/styles/site.css` that reads only `--ui-*` variables.
- Retire: the esbuild bundle (`npm run bundle`, `public/kb.js`), `site-assets.ts`,
  `site-not-found.ts`, the remark and rehype plugins of `tools/src/lib/site-markdown.ts`, the
  depth-relative link pass of `site-portable.ts`. Keep: `site-records`, `gen-search-index.ts`,
  `site-rag.ts`, `site-format.ts`, the sitemap `lastmod` step.
- Gates: retire `site-portable` and `site-hooks`. Rework `site-parity` (built text against the
  record), `site-absence`, `site-tokens` (no colour literal, no `--sl-`/`--kb-` variable, no
  `ui-` class selector), `site-accessibility`, `site-axe` (`data-mode`), `site-seo`,
  `site-links`. Re-measure `site-budget`. Update `docs/data/gates.json`, the workflow,
  `triage.md`, then `make gates`.
- e2e (`tools/e2e/`): flows find parts by role and name and run against a served build.
- `make site-serve`: build, then `astro preview` on `http://localhost:4321/software-design-atlas/`.
  `make site-open` opens that URL. `.claude/launch.json` gets a `site-serve` entry in place of
  the `python3 -m http.server` one.

**U6 — Folder docs, rules, skills.** Each remaining component folder gets `AGENTS.md` and
`TODO.md`; the gate's nested rule flips to that form and the last component `CLAUDE.md` goes.
Rewrite `.claude/rules/page-schema.md` and `component-authoring.md`, the `site-component` skill
(it routes to the astro-kit skills) with `references/shared-styles.md`, `page-audit` and
`site-audit` (read the record, not the data layer), `docs/concepts/testing-the-site.md`,
`site/AGENTS.md`. `TODO.md` rows name each lost part and the kit component that brings it back.

Done when (P3): `make site-build`, `make validate`, `make site-e2e`, `make devkit-check` and
`make site-kit-audit` are green with 0 findings; no file under `site/` or `tools/` names
Starlight, `--sl-` or `kb.site.offline`; the pages of P0's pictures were opened at 320, 390,
768 and 1280 px in both modes with no sideways scroll.

## P4 — No comments (large; one commit per folder)

- New gate `no-comments` (`tools/src/gates/check-no-comments.ts`) with a parser, never a regex:
  the TypeScript scanner for `.ts`, `.mjs` and Astro front matter, a CSS parser for `.css`, line
  rules for shell and the Makefile. `lint_code` holds the 12 Python files. Allowed: a shebang,
  the licence note in `.claude/skills/kb-ste/ste.mjs`, the version pins of `.github/workflows/`
  (the `workflow-pins` gate needs them), `/// <reference>`.
- Per folder, in this order: (1) a one-off tool prints every comment of the folder to
  `tmp/comments/<folder>.md`; (2) a text that states a rule, a trap or a reason goes to the
  folder `AGENTS.md`, and to `<folder>/DESIGN.md` when `AGENTS.md` would pass 80 lines; future
  work goes to `TODO.md`; a text that repeats the code is deleted; (3) the tool strips the
  comments; (4) format, tests, gates. Disjoint folders may run as parallel `kb-author`-style
  agents.
- Comments that do work today, each replaced, not kept:

| Today | Replacement |
| --- | --- |
| `## text` help strings of 46 make targets | a `HELP_<target>` variable per target, printed by `help` (this also fixes the two `site-e2e` targets the help regex misses) |
| `tests/run.sh` prints its own header with `sed` | a `usage` function with a here-document |
| `// @ts-check` and JSDoc types in `astro.config.mjs` | done by the `.ts` rename in U2 |
| 20 `// @vitest-environment node` lines | a `projects` entry for `*.render.test.ts` in `site/vitest.config.ts` |
| 14 `catch` blocks that hold only a comment | an explicit fallback statement |
| `__doc__` usage text of 10 Python scripts | a `USAGE` constant |
| 14 `# shellcheck` lines | removed; nothing runs shellcheck |
| "see header" in `kb-fact-check/fetch.mjs` | real usage text |

- Rule and docs: rewrite `.claude/rules/code-comments.md` to the new rule (the file must stay;
  `tools/src/lib/rules.ts` lists it). Fix the 9 places that name a header as a fact's home
  (`triage.md`, `page-schema.md`, `working-in-this-repo.md`, `tests/AGENTS.md`, `kb-sketch`,
  `kb-pattern-blocks`, `shared-styles.md`, `gates.json`), `docs/inbox.md` exit tier 2 and
  `retire-gotcha`.
- Done when: `make gate G=check-no-comments` reports 0 over `site/`, `tools/`, `scripts/`,
  `tests/`, `.claude/`, `.githooks/` and the Makefile; `make validate` is green; `make` still
  prints every target.

## P5 — Review: performance, responsiveness, concurrency (medium)

- Up to 9 read-only reviewers, one per area and dimension. Each finding has `file:line`, a
  failure scenario and a measurement or a repro. Nothing is fixed before it is confirmed.
- Performance: bytes and requests per page against P0, fonts and CSS per page, search cost per
  keystroke over the payload, build time (447 pages, 520 diagrams), the wall time of each gate,
  repeated corpus loads and sync file reads in loops.
- Responsiveness: 320, 390, 768, 1280 px in both modes with `astro-kit:astro-test`,
  `design-principles:design-review` and `site-audit`: sideways scroll, wide tables and diagrams,
  24 px targets, reduced motion, keyboard order.
- Concurrency: the gate driver's parallel runs, shared temp folders and ports in tests and e2e,
  unbounded `Promise.all` over pages, `tools/src/mcp/http.ts` and `server.ts` (shared state per
  request), `tools/src/rag/sync.ts` and `embed.ts` (partial writes, parallel calls), two
  sessions in `after-write.sh`, the browser store across two tabs.
- Fix each confirmed finding with a failing test first (`house-rules:build-step`), then show the
  number before and after. A finding the owner must decide goes to the folder `TODO.md`.
- Done when: every confirmed finding is fixed or is a `TODO.md` row, and the owner has the
  ranked list with the numbers.

## P6 — History (small, last)

- Take a second bundle. Record the tip SHA.
- New root: an orphan branch that rebuilds the tree of `5bb1045` in about 20 logical commits by
  area (scaffold and licences; data files; pages per kind; concepts and reference; tools `lib`,
  `kb`, `gen`, `gates`, `site`, `rag`, `mcp`; the site; tests; rules, skills and hooks; CI;
  plans). `git diff --quiet <new> 5bb1045` must pass. These commits do not build one by one.
- Replay the migration commits on top: `git rebase --onto <new> 5bb1045 kit-migration`.
- Checks: `git diff --quiet <old-tip> HEAD`; every commit has the owner as author and
  committer and `%G?` = `G`; `git log --format='%(trailers)'` is empty; no author or message
  names Claude as author. Then move `main`. 1Password may ask to approve the signatures.
- Publishing replaces the public history on GitHub (`git push --force-with-lease origin main`).
  It runs only after the owner says yes at that point.

## Verification, end to end

```bash
make validate          # every registered gate
make site-build        # lint, unit tests, build, site gates
make site-e2e          # the reader's flows on the served build
make devkit-check      # house-rules structure, front matter, context: 0 problems
make site-kit-audit    # ui_astro.facts and ui_astro.audit: 0 findings
make site-serve        # then open the pages in the Browser pane, both modes, 4 widths
git log --format='%an <%ae> | %cn | %G? | %s'
```

## Risks

- Heading ids or diagrams fail in U1: stop and ask (see U1).
- 166,000 words of comment text in `tools/src`: the P4 triage keeps reasons and traps and drops
  restatements. Git keeps every removed line.
- The house-rules session hook tells each session to run `devkit_context for` before a read. KB
  pages still go through `scripts/kb.mjs`; root `AGENTS.md` says which rule wins.
- The next kit release changes `ModeSwitch` props. The site pins `0.6.0`; `astro-kit:astro-upgrade` moves it.
