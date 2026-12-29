---
description: "Code in this repo has no comments: a reason goes to the AGENTS.md of the folder and open work to its TODO.md. Use when writing or changing a script, a gate, a hook, a workflow, the Makefile or the site runtime."
paths: ["scripts/*.mjs", "scripts/*.sh", "tools/**", "tests/**", ".claude/hooks/**", ".claude/workflows/**", ".githooks/**", "Makefile", "site/src/**/*.ts", "site/src/**/*.astro", "site/src/**/*.css", "site/astro.config.*"]
---

# Code comments

**Question:** where does the reason for this code go?

**Bottom line:** Do not write a comment in code, in any language. A docstring is a comment. Names,
types and tests explain the code, and the folder docs hold the reasons.

## Where the text goes

| The text | Its home |
| --- | --- |
| A rule, a trap or a reason | The `AGENTS.md` of the folder |
| The same, when `AGENTS.md` is near 80 lines | A `DESIGN.md` beside it, with a link from `AGENTS.md` |
| A reason in a skill or its script | The `SKILL.md`, or a file in its `references/` |
| A reason in a hook or in the pre-commit script | [Working in this repo](../../docs/concepts/working-in-this-repo.md) |
| A reason in a workflow | [The design of the workflows](../../.github/DESIGN.md) |
| A reason in the `Makefile` | [The design of the Makefile](../../DESIGN.md) |
| Open work | A row in the `TODO.md` of the folder |
| A story of the change | The commit message |
| Words that repeat the code | Nowhere. Delete them |

## Text that a program prints

Text that a tool reads or prints is a value, not a comment.

- **Usage text** is a `USAGE` constant or a `usage` function.
- **The help line of a `make` target** is a `HELP_<target>` variable above the target.
- **A `catch` that ignores an error** has a statement, such as `return undefined` or `continue`.

## What stays

- A shebang on line 1.
- `/// <reference>` in TypeScript.
- The version beside a pinned action in `.github/workflows/`, because the `workflow-pins` gate reads it.
- The licence note of copied code. The gate lists each one in `LICENCES`.

A comment in a code sketch of a page is content, not code of this repo. **kb-sketch** has its rules.

## Write the folder doc for a reader with no history

- State the rule and the failure that it prevents, in the present tense.
- Do not write a date, a person's name or the number of an issue, a pull request or a commit.
- Name a symbol, not a line number.
- A path or a command in the doc is a claim: obey [claims.md](claims.md).

## What holds it

The `no-comments` gate, [check-no-comments.ts](../../tools/src/gates/check-no-comments.ts), reads the
paths in its `HELD` list with a parser for each language. `make devkit-check` holds the Python files.
`plans/` is a record and is not in `HELD`. Review judges if a reason got a home.
