---
description: "The rules for the bash tests of the Claude Code hooks and for the sketch cases."
tags: [agents, tests]
timestamp: 2026-12-29T16:40:00Z
---

# tests

**Bottom line:** This folder holds one `*.test.sh` file for each hook under `.claude/hooks/`, and the cases of the code sketches.

## Why

A hook runs on each tool call of a session, so a fault in a hook stops all work. The TypeScript tests sit beside their modules under [tools/](../tools/AGENTS.md).

## How

```bash
bash tests/run.sh                          # every file, one line each
bash tests/run.sh guard -v                 # one file, every assertion
KB_TEST_BASH=/bin/bash bash tests/run.sh   # under the stock macOS bash 3.2
```

[run.sh](run.sh) runs each file in its own process and sandbox. [lib.sh](lib.sh) holds the assertions and the sandbox helpers. [DESIGN.md](DESIGN.md) tells how they work and lists the keys of a sketch case. `make validate` runs the suite as the `tests-bash` gate.

- **The test of a hook is `hooks/<hook name>.test.sh`.** The test-colocation gate fails a hook that has none.
- **Start a file with `make_sandbox`.** It gives a private `HOME`, project directory and git repository, so no case touches the real tree.
- **Prove silence and output:** the usual input, garbage on stdin, no `jq` on PATH (`path_without jq`) and an unchanged tree (`tree_digest`).
- **Name the spec scenario in the label** (`hooks-O1: …`).
- **Write for bash 3.2**: no associative arrays, no `${var,,}`, no `mapfile`.
- **A sketch case is `sketches/<page id>.mjs`.** The [sketches gate](../tools/src/gates/check-sketches.ts) runs it. For one page: `make gate G=check-sketches ARGS="--page <id>"`.

Do not do these things:

- **Do not use `set -e` in a test file.** One failure must not hide the others.
- **Do not install a second `EXIT` trap**, and do not source a script that does. It replaces the trap in `lib.sh`, and the file then exits 0 with its failures printed.
- **Do not add a guard row without its cases.** The hook denies the command in each command position. It allows the corrected form, and it allows the command as text only (`assert_text_only`).
