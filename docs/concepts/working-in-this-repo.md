---
title: Working in this repo
description: Sharing a tree other sessions edit at once — atomic writes, the staged-tree pre-commit, staging and restoring files, what runs around an edit.
area: reference
owner: Oleksandr Derechei
tags: [concurrency, isolation]
status: stable
---

# Working in this repo

More than one agent edits this repo at a time, and the files `make gen` writes are shared
mutable state. Two mechanisms carry that, so the protocol a session follows is short:
[the root layer](../../AGENTS.md) states it, and this page says why each part exists.

## Atomic writes

Every generated file is written atomically, through `emit` in
[`tools/src/lib/generated.ts`](../../tools/src/lib/generated.ts), so a reader never sees a
truncated `relations.json` or reference page: without it, a gate in one session dies with
`SyntaxError: Unexpected end of JSON input` while another is in the middle of `make gen`.
`emit` also leaves a file alone when its bytes already match, so two sessions running
`make gen` over the same sources write nothing twice.

## The staged-tree pre-commit

[`.githooks/pre-commit`](../../.githooks/pre-commit) runs the registered gates on the staged
tree. A freshness gate compares its output against the working tree, so a green working tree
proves nothing about what you are committing: that is how a generated file once shipped
without the source that produced it, turning `main` red. Git runs it only once
`core.hooksPath` points at `.githooks/`, which is why the root layer asks for that setting once
per clone.

It runs when the staged change touches anything a gate reads — `docs/`, `tools/`, `site/`,
`scripts/`, `tests/`, `.claude/`, `.githooks/`, the workflows, the Makefile, an `AGENTS.md` or a `TODO.md`, `README.md` or the
package files — and runs the driver's `--changed` mode with the staged paths, so only the
gates that scan them run. A staged deletion runs every gate, since what a deleted file breaks
is somewhere else. The site-build gates never run there: they need a fresh build. The reader
flows (`make site-e2e`, about ten seconds) do, when the staged change touches `site/src/`, the
site build's programs, `docs/data/site-structure.json` or the flows under `tools/e2e/`, and a
built site exists: they run the staged flows on the last build of the working tree, and skip
with one line when there is none. Several gates ask
git for the tracked file list, so the extracted tree gets a throwaway repository holding a
copy of the staged index; it never points git at this repository, because the test suites
make sandbox repositories whose git commands would then act on this one. A gate that compares
with the commit being built on, such as the search oracle's append-only blind sets, reads this
repository's HEAD through `KB_HEAD_REPO`, which the hook sets to the working tree. The `build-untracked`
gate fails a commit that tracks built output, such as `site/dist/` or an `.html` file.

A change to the hook keeps these rules:

- **Read the staged list whole before you search it.** Under `pipefail`, `git diff | grep -q` fails when `grep` stops at its first match. A large commit then skips the check.
- **Borrow `node_modules` and `site/dist` through a symlink.** An install in the extract goes to the network on each commit. CI installs from the staged lockfile.
- **Call `make` with `-o` on the install stamp.** The package files of the extract are newer than the stamp. Without `-o`, `make` runs `npm ci` into your own `node_modules`.
- **Write the report beside the extract, not in it.** The gates read each untracked file in the extract.

## Staging and restoring

The root layer gives the directives; these are the reasons behind them.

- **Why exact paths.** Another session's half-finished work usually sits in the same tree,
  and `git add -A`, `.` or a directory stages it with yours. The same goes for a file that
  carries someone else's changes too, which is why only your own hunks go in.
- **Why `git show HEAD`.** `git checkout -- <path>` restores from the index, which other
  sessions stage into and which lags `HEAD`, so it can swap your file for an older version
  without a word.
- **Why not `--amend`.** `git commit --amend` would commit another session's staged work under
  your message. Build the commit from `HEAD`'s tree with `git commit-tree`, then move the
  branch with `git update-ref`, passing the old value so it refuses if `HEAD` moved.

## Around every edit and shell command

Two hooks, wired in `.claude/settings.json`, run around a session's tool calls. Neither
blocks a session, and neither runs a build.

- **After an edit**, [`after-write.sh`](../../.claude/hooks/after-write.sh) names what the
  edit owes. The table below has its cases. Any other edit, such as a script, the Makefile or a
  hook, gets no note. `make validate` and the pre-commit hook still hold those files.
- **Before a shell command**, [`guard-commands.sh`](../../.claude/hooks/guard-commands.sh)
  denies the handful of commands that succeed in this shared tree and leave the wrong answer
  behind, the ones above among them, and says what to run instead.

### The cases of the advisory

| The edited file | What the note names |
| --- | --- |
| A stamped file | The command that writes it |
| A file in an ignored output folder, such as `tools/coverage/` or `site/dist/` | That the next run replaces it |
| A data file | What reads it, and the command to run |
| A skill, an agent or a rule | The two harness gates |
| An `AGENTS.md` within five lines of its limit, or over it | The count of lines |
| A KB page, when `tmp/rag.sqlite` exists | The command that indexes the page again |

### Change the advisory

1. Write a function in `after-write.sh` that calls `note`, and call it at the bottom.
2. Name the command to run, not the concept behind it.
3. Add a case to `tests/hooks/after-write.test.sh`.

- **A stamp counts only when it is alone on its line, outside a fence.** A page can quote a stamp, and it is still written by hand.
- **The repair command is the `fix` of the registry row** that runs the generator with `--check`.
- **Each file in `docs/data/` needs its own case.** The suite fails without one.
- **The note goes out in two fields with the same text.** `additionalContext` gets to the session, and `systemMessage` gets to the person.

### Change the guard

The guard reads a command line as the shell does, and splits it into simple commands. Then it compares each one with the rows.

- **A separator ends a command.** The text in `$( )` or in backticks is a command of its own.
- **Quoted text becomes inert.** Letters and digits stay, and each other character becomes `_`. A commit message thus cannot look like a flag or a path.
- **Some text does not count:** a here-document, a comment and a redirection with its target.
- **A prefix does not hide a command.** The guard removes assignments, reserved words and programs such as `env`, `sudo` and `xargs`.
- **The guard always exits 0**, so a fault in it cannot stop a session. It allows what it cannot read, such as a script in `bash -c` or a quoted path.
- **A guard that denies a correct command is worse than the trap.** The `allowed` function holds the exceptions that need more than the text.

To add a row:

1. Add one line to `rows`: an id, a pattern and the command to run instead. The pattern starts at the first word of a simple command.
2. If the row has an exception, add a case to `allowed`.
3. Add a case that is denied and a corrected form to `tests/hooks/guard-commands.test.sh`.

### Commit

Running the build stays yours: nothing runs a gate after an edit, so run
`make gen && make validate` before you commit, and the pre-commit hook runs the gates on the
staged tree. A skill or brief that says a hook runs a check after each edit is stale: fix
it in the change that finds it.

To test the built site by hand, and to watch a change turn a gate or a reader flow red, follow
[Testing the site](testing-the-site.md).

## Commands that keep their prompt

`permissions.allow` in `.claude/settings.json` lets a session run, with no prompt, the
commands the harness tells it to run: `make`, `kb.mjs` and the other repo programs, the git
reads, and read-only tools such as `grep`, `find`, `jq` and `ls`. It holds two writes: `git add`,
the step that stages exact paths, and `mkdir -p tmp/designs/`, the scratch folder the
**sys-design** skill writes into. `find` and `sort` stay on it although a flag
makes each one write (`find -delete` or `-exec`, `sort -o`): that is the owner's accepted
risk. Nothing on it runs whatever it is handed.

The route gate, [check-harness-routes.ts](../../tools/src/gates/check-harness-routes.ts),
holds both sides. It fails an allow entry that lets a write run with no prompt (`WRITES` in
the same file: `rm`, `cp`, `mv`, `tee`, `curl`, `git commit`, `git push`, `node -e` and the
rest), whether the entry names the write or a wildcard such as `git:*` reaches it. And it
reads the commands every skill, agent, rule, workflow and context layer names, and fails
one that neither the allow list nor the list below covers, because a session that follows it
stops on a prompt nobody chose. It reads a line of a `bash`, `sh`, `shell`, `zsh` or
`console` fence, whatever its first word; a line of an unlabelled fence or an inline code
span when its first word is a known program (`PROGRAMS` in
[permissions.ts](../../tools/src/lib/permissions.ts)); and no other fence (`text`, `json`).
A command written with a placeholder (`rm <file>`) is checked by the part before it, and only
a wildcard entry can cover it. The list below is `PROMPT_KEPT` in the gate, and a test keeps
this table equal to it.

| Command | Why it keeps its prompt |
| --- | --- |
| `sed` | It edits files in place with `-i`, and a page change goes through the `kb.mjs` writers. |
| `node -e` | It runs whatever code it is handed, so allowing it allows everything. |
| `git mv` | It moves tracked files in a tree other sessions share. |
| `git config` | It changes how git behaves for every session in the clone. |
| `gh issue` | It writes to GitHub, where other people read it. |
| `gh api` | It can write anything the token can, and a read looks like a write. |
| `head` | Read-only, but not on the allow list the owner chose; a skill that pipes into it prompts once. |
| `git checkout` | It overwrites a file from the index other sessions share; restore with `git show HEAD:<path>` instead. |
| `bash tests/run.sh` | The owner allowed the whole-suite run exactly; one file with its flags asks first. |
| `python3` | It runs whatever file it is handed, so a script that ships with a skill asks first. |

Any other write (`rm`, `cp`, `mv`, `git commit`) stays off both lists: a harness file that
names one fails the route gate until the owner decides which list it belongs on. The hooks
under `.claude/hooks/` are programs, not instructions a session follows, so the gate does
not read them for commands.
