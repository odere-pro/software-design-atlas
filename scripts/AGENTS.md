---
description: "The rules for kb.mjs and the front matter parser, which other parts call by path."
tags: [agents, scripts]
timestamp: 2026-12-29T16:40:00Z
---

# scripts

**Bottom line:** This folder holds three files that each other part of the repo calls by path. The programs are under [tools/](../tools/AGENTS.md).

## Why

Each skill, agent and context doc names these paths, so the files stay here while the programs move.

## How

- [kb.mjs](kb.mjs) reads and writes the knowledge base. It is a launcher: the program is `tools/src/kb/cli.ts` and its commands are in `tools/src/kb/spec.ts`. With no argument it prints each command and flag.
- [fm-json.sh](fm-json.sh) and [lib-frontmatter.sh](lib-frontmatter.sh) are the one front matter parser. `tools/src/lib/frontmatter.ts` is its door for TypeScript.

```bash
node scripts/kb.mjs validate --file docs/hazards/deadlock.md   # one page's shape
KB_ROOT=<tree> node scripts/kb.mjs ls                         # another tree
```

- **kb.mjs needs the tools workspace.** Without `node_modules` it names `make install` and exits 2.
- **Exit 0 is done.** An empty result is also done.
- **Exit 1 is a correct call that the knowledge base refuses.** Correct the content. Examples: an unknown id or block, a `validate` with problems, a `resolve` with a bad citation, a writer that refuses the content.
- **Exit 2 is a malformed call.** Correct the command. Examples: an unknown flag, `-n` for `--n`, a flag with no value, a value of the wrong form.
- **A call that fails gives the reason on stderr and nothing on stdout.** Two commands are different, `validate --json` and `resolve`. Their findings are the answer, so they print them and exit 1.
- **`KB_ROOT` points kb.mjs at a different tree.** `ATLAS_RAG_STORE` gives `find` and `reindex` a store, and `--store` overrides it.
- **A new command is one entry in `tools/src/kb/spec.ts`**, or in `ops.ts` when the servers also serve it, with its handler and a test.

How the front matter parser reads a file:

- **A block starts on line 1 with `---` and ends at the next `---`.** A file with a different first line has no block, and `fm-json.sh` prints `{}`.
- **A field is one line, `key: value`, with no indent.** A list on indented lines reads as the empty string. The first of two equal keys wins.
- **By default a value loses one layer of equal quotes.** `--raw` keeps the text as written.
- **`--lists` makes an array from `[a, "b, c"]`.** A list that does not split cleanly stays a string.
- **`fm-json.sh --many` reads all files in one process.** Use it for more than one page.
- **`lib-frontmatter.sh` has no `set -e`.** The script that sources it owns the error policy.
- **Values go to `jq` as data**, never as program text. Keep the `${fields[*]+…}` form, because bash 3.2 fails on an empty array under `set -u`.

Do not do these things:

- **Do not add a program here.** A gate or a generator is TypeScript under [tools/](../tools/AGENTS.md), with a registry row.
- **Do not write a second front matter parser.**
- **Do not move kb.mjs.**
