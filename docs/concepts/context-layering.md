---
title: Context layering
description: How the root AGENTS.md, one AGENTS.md per folder and its TODO.md give every fact one home, and what the context-layers gate holds.
area: reference
owner: Oleksandr Derechei
tags: [modularity, separation-of-concerns]
status: stable
---

# Context layering

This repo keeps a **root layer**, `AGENTS.md`, plus one layer per governed directory and per
feature folder, and each fact lives in exactly one file. The shape is the one of the
`house-rules` plugin. The context-layers gate,
[`check-context-layers.ts`](../../tools/src/gates/check-context-layers.ts), holds the rules
below in `make validate` and in CI, where no plugin is installed; `make devkit-check` runs the
plugin's own check.

## The three files

| File | Where | What it holds |
| --- | --- | --- |
| `AGENTS.md` | the root, each governed directory, each feature folder | the rules of that place |
| `TODO.md` | beside each of them but the root and a feature root | the open items of that place, with who decides |
| `CLAUDE.md` | the root only | front matter and the line `@AGENTS.md`, because Claude Code reads that name |

Until the site moves to the component kit, each folder under `site/src/components` keeps a
`CLAUDE.md` with the four headings Intent, Purpose, Gotchas and Tradeoffs.

## Routed context

Every fact has one home. The root holds only what is true everywhere: the source of truth,
how to read and write the KB, which skill owns a request, and how to share the tree with
other sessions. A directory's layer holds only what someone changing files there needs.
Everything else is a link to the file that owns it: a rule under `.claude/rules/`, a skill or
a page under `docs/`.

A layer never restates a fact that lives elsewhere. A line copied down from the root, or up
from an authority doc, is a fact with two homes: delete one and link to the other. The gate
catches a verbatim copy of a long root line; review catches the paraphrase.

One list repeats on purpose. The root names every skill once, alphabetically, so a session
knows every skill's name from its first read; which skill owns which job lives only in
[skill-routing.md](skill-routing.md).

## How loading works

Claude Code reads the root layer at session start, through the pointer. A folder's layer is
read on purpose: the root's **Context layers** table says which file to read before a change,
and with the `house-rules` plugin on, `python3 -m devkit_context for <paths>` lists them. The
root is the expensive layer, since every session reads it, so put a fact in a folder's layer
when it can go there.

A rule under `.claude/rules/` with `paths` in its frontmatter loads only when a session
touches a matching file. A shell command touches none in that sense, so a page changed
through `kb.mjs` loads neither page rule, and the root layer tells a session to open them
first. A rule without `paths` loads at session start, like the root, so only a rule
governing an act with no file may omit them. The rule format and the five core rules
are in [`tools/src/lib/rules.ts`](../../tools/src/lib/rules.ts).

## What a layer holds

A folder's `AGENTS.md` opens with front matter (`description`, `tags`, `timestamp`), then the
folder's name as the heading, a **Bottom line**, `## Why` and `## How`. What not to do goes
under How. A feature folder also has a table of its files there, and a feature root has a map
of its features; the gate compares both with the disk, so a new file owes its row in the same
change. One row may cover several files with a glob.

A `TODO.md` holds one table of open items, and its bottom line counts them. An item leaves
when it is done.

## Limits

`devkit.toml` holds the line limits (`max_root_lines`, `max_folder_lines`) and the feature
roots, and it is their only home: the gate, the plugin and the advisory hook,
[`after-write.sh`](../../.claude/hooks/after-write.sh), all read it. Over the limit is a
routing problem, not a prose problem: move a fact to its single source and leave a link, never
compress the prose to fit. The hook prints a layer's count from five lines below its limit.

## The governed set

The gate computes it each run: every top-level directory that is not dot-prefixed and not
in `EXEMPT`, which names each exempt directory with its reason, plus each feature root in
`devkit.toml` and each folder under one. A directory added tomorrow is governed tomorrow and
fails the gate until it has a layer. `plans/` is exempt because its files are working plans a
person opens on purpose, each deleted or folded into `docs/` and `.claude/rules/` when its
work lands.

## Placement

A context file anywhere else is a placement finding, unless
[the allowlist](../data/allow/context-layers.json) excuses it with an owner, a date and a
reason. It ships empty. An entry excuses the place only: the file's links must still resolve,
and it may copy no root line.

The placement walk reads the disk, not the git index. It skips installed code, build output,
the root `tmp/` and the second checkouts under `.claude/worktrees/`.

## Maintenance

A change that alters a directory updates its layer in that change, and a change creating a
governed directory creates its layer. There is no separate cleanup pass: a layer nobody
maintains is worse than none, because a session believes it.
