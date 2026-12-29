---
description: "The goal, the hard rules, the commands, the routing and the context layers of this repo."
tags: [agents, root]
timestamp: 2026-12-29T16:40:00Z
---

# [Software Design Atlas](.claude/rules/branding.md)

A knowledge base of 447 pages about software design. It has 255 patterns, 40 design case studies, 51 themes and 45 hazards. It also has 36 principles, 10 cloud capabilities and 10 product comparisons. **It is data that happens to render**, not a site that happens to hold data.

## Hard rules

1. **`docs/` is the source of truth**: its pages, and the files in `docs/data/`. `make gen` writes each generated block and reference page from them. `make site-build` builds the site into `site/dist/`.
2. **Do not edit generated output**: a stamped file, a marked block, a file under `site/dist/`. Edit its source, then run what built it.
3. **A class is presentation.** A fact is front matter, a section fact or a suffix ([the separation](.claude/rules/markdown-authoring.md#the-separation)).
4. **Stage exact paths.** Never use `git add -A`, `git add .` or a directory. Commit only your own hunks. Restore a file with `git show HEAD:<path> > <path>`, never with `git checkout --`. The reasons and the hooks are in [working-in-this-repo.md](docs/concepts/working-in-this-repo.md).
5. **Code has no comments.** A reason goes in the `AGENTS.md` of the folder, and open work goes in its `TODO.md`.
6. **Run `git config core.hooksPath .githooks` one time for each clone.**

## Read the knowledge base

The corpus is about 1.5M tokens and one page is about 4k. A grounded answer through `kb.mjs` costs about 600. `find` searches the prose of each page and prints the line that matched.

```bash
node scripts/kb.mjs find "one slow dependency blocks my threads"   # symptom to page
node scripts/kb.mjs get circuit-breaker --block usage
```

`node scripts/kb.mjs` prints each command and flag. `kb.mjs record <id>` is the page as data (kb-record/1). Element ids are positional: pin a citation as `circuit-breaker#tradeoffs-con-2@<fp>`, and `kb.mjs resolve` checks it.

## Write the knowledge base

Use the validated `kb.mjs` writers where one exists. Before you write a page, open [markdown-authoring.md](.claude/rules/markdown-authoring.md) and [tone.md](.claude/rules/tone.md): a `kb.mjs` edit loads neither. Then run:

```bash
make gen        # every generated block and reference page
make validate   # every registered gate
```

`make` prints each target.

## Routing

- **A `file://` URL, a `site/**.html` path or a `docs/**.md` path is a page reference.** Its id is the file name without the extension, and a `#fragment` names the block. Read a page with `kb.mjs`, never with `Read` or `WebFetch`. This rule wins over the session hook of the `house-rules` plugin, which asks for `devkit_context` before a read.
- **"Improve this page"**, by id, path, area or kind, is **kb-improve**, not `kb-edit`.
- **The skills replace the generic agents here**: **sys-design** for `architect` and `planner`, **kb-compose** for `code-architect`, **kb-design-review** for `code-reviewer`. The generic agents answer from memory. The skills cite the corpus.
- **The knowledge base is the prior art for design work.** `kb.mjs find` and `kb.mjs brief` do step 0 of `~/.claude/rules/common/development-workflow.md` for pattern and design questions. A library choice still gets a GitHub and vendor search.

## Skills

The owner of each job is in [skill-routing.md](docs/concepts/skill-routing.md). By name: alt-pick, diagram-draw, docs-sweep, gate-red, grill-me, kb-add, kb-capability-blocks, kb-comparison-blocks, kb-compose, kb-design-architecture, kb-design-entities, kb-design-interface, kb-design-levels, kb-design-problem, kb-design-requirements, kb-design-review, kb-design-sizing, kb-design-tradeoffs, kb-discuss, kb-edit, kb-explain, kb-fact-check, kb-find, kb-grill-design, kb-grill-page, kb-harvest, kb-hazard-blocks, kb-improve, kb-intake, kb-move, kb-pattern-blocks, kb-principle-blocks, kb-sketch, kb-ste, kb-theme-blocks, kb-vocab, page-audit, pattern-tech-map, retire-gotcha, site-audit, site-component, site-extract, stack-pick, style-pattern-doc, style-simple, style-system-design, style-technical, sys-design.

## Context layers

Read the layers in order, and stop at the first file that answers.

| Layer | What | Where | When |
|---|---|---|---|
| L0 | The hard rules and the routing of this repo | `AGENTS.md` | Always |
| L1 | The house rules | The `house-rules` plugin that `.claude/settings.json` turns on | Always, printed at session start |
| L2 | The rules of one folder | `docs/AGENTS.md`, `scripts/AGENTS.md`, `site/AGENTS.md`, `tests/AGENTS.md`, `tools/AGENTS.md`, `tools/src/AGENTS.md`, `tools/src/*/AGENTS.md` | Before a change in that folder |
| L3 | How this repo works, and why | `docs/README.md`, `docs/concepts/`, `.claude/rules/` | When L0 to L2 do not answer |
| L4 | The procedures | `.claude/skills/` and the skills of the plugins | When a step needs one |

A trap with no home goes to the [inbox](docs/inbox.md). An idea or a question goes to the [backlog](plans/backlog.md). How the layers work: [context layering](docs/concepts/context-layering.md).
