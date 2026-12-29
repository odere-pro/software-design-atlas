---
description: "How the bash suite, its helpers and the sketch cases work, and why."
tags: [design, tests]
timestamp: 2026-12-29T17:20:00Z
---

# The design of the tests

**Bottom line:** An assertion never stops a file. The `EXIT` trap of `lib.sh` decides the result, and `run.sh` checks that the trap ran.

## How a file gives its result

- **Each assertion returns 0**, so one run reports each failure. The `EXIT` trap counts them and sets the exit status.
- **A failure prints two lines on stderr:** `  FAIL <label>` and `       at <file>:<line>`. The `tests-bash` gate reads them, so do not change their form.
- **The line is the outermost call in the test file.** A case often gets to its assertion through a helper, and the innermost call names only the helper.
- **A file that asserts nothing fails.** So does a file that stops before its last assertion.
- **The last line of a file that passes is `— N assertion(s) passed`.** `run.sh` looks for `assertion(s) passed`. Without the line, the file lost its trap, and exit 0 proves nothing.

## The helpers of lib.sh

| Helper | What it does |
|---|---|
| `capture`, `capture_split` | Run a command and keep its output and `$STATUS`. The split form keeps `$STDOUT` and `$STDERR` apart |
| `run_hook <hook> <stdin>` | Runs a hook and keeps its stdout only, because the runtime parses that stream |
| `bash_payload`, `edit_payload` | Make the JSON event of a command or of an edit with `jq` |
| `assert_hook_denied`, `assert_hook_advises`, `assert_hook_silent` | Hold the three answers of a hook, each under the key that the runtime reads |
| `tree_digest` | Lists each file with its bytes. A list of names does not see a file that changed in place |
| `make_sandbox`, `register_tmp` | Make a private `HOME`, project and repository, or put a folder on the list to delete |
| `link_repo` | Shows a real path of the repository in the sandbox through a symlink. Do not write to it |
| `path_without <tool>` | Builds a search path of real tools with one missing. `command -v` still finds a false `jq`, so a stub proves nothing. `path_restore` puts the old path back |

## The variables

- **`KB_TEST_BASH=/bin/bash` runs the suite under the bash 3.2 of macOS.** It is a shim on the search path, because a hook finds its bash through `#!/usr/bin/env bash`.
- **`KB_TEST_KEEP` keeps the sandboxes.** `KB_TEST_CONTEXT` sets the number of lines of a long value. `KB_TEST_JOBS` sets the number of files at a time.

## How run.sh runs the files

- **The files run at the same time, 8 at most by default.** The git and bash processes of the files are the limit after that number.
- **The report has the order of the file list**, so two reports are easy to compare.
- **The status file moves into place last.** When it exists, the file is finished and its output is on disk. `kill -0` cannot show this, because it also finds a finished child.
- **`set -m` is there for the signals.** Without job control, a background command ignores Ctrl-C. A case that tests Ctrl-C then passes for a script that ignores it. `trap - INT` does not correct this.
- **A filter that finds no file fails**, unless `--pass-with-no-match` is there. An empty suite always fails.
- **The first line prints the bash version from inside the child.** It proves which bash ran.

## What the hook tests prove

- **The guard:** it denies a command in each command position and allows the corrected form. It ignores the same words as text, and it is silent on input that it cannot read.
- **The advisory:** it is silent on a usual edit, names a command and not a concept, and changes no file.
- **Each file in `docs/data/` has an advisory case.** The suite fails when one has none.

## The case of a code sketch

`sketches/<page id>.mjs` exports a list of cases by default. The `sketches` gate runs each one against the code that the page prints.

| Key | What it holds |
|---|---|
| `has` | Text that is in exactly one code fence of the page. It names the sketch |
| `proves` | The promise of the page that the case holds, in one sentence |
| `get` | The names that the case needs from the sketch |
| `stubs` | A function that returns stand-ins for the names that the sketch does not declare |
| `modules` | Replacements for the imports. Other imports are the modules of Node |
| `run` | The check. It gets the names, `assert` and the stand-ins |
| `notRun` | Why this sketch cannot run. It replaces each key but `has` |

- **A page with no case file is no finding.** A case with no sketch is one.
- **A loop that never yields stops the gate.** No timer in the process can end it, so make a stand-in throw after some calls.
- **`console.log` prints nothing in a case.** Use `console.error` while you write one.
- **A stand-in records what it got.** It never opens the port, the host or the path that the page names.
- **SQLite stands in for PostgreSQL where the two agree.** Examples are `ON CONFLICT … DO NOTHING RETURNING` and a rollback. It runs one transaction at a time, so row locks, `SKIP LOCKED` and row policies stay untested.
- **After a real deadline, sleep for 5 ms before you assert that it is spent.** A Node timer can fire up to 1 ms before the time of `performance.now()`.
- **A clock in a stand-in moves only when the sketch sleeps**, so no case waits for real time.
