---
description: "The rules for the programs of this repo: gates, generators, build steps, kb.mjs, retrieval and servers."
tags: [agents, tools]
timestamp: 2026-12-29T16:40:00Z
---

# tools

**Bottom line:** This folder is the npm workspace of the programs. The map of its features is [src/AGENTS.md](src/AGENTS.md).

## Why

The gates and the generators keep the pages and their copies equal. Nothing here ships with the site.

## How

```bash
make tools-test            # the vitest suite with coverage; one file: add T=<name>
make gate G=check-json     # one gate alone
make gates                 # rewrite the gate reference after a registry edit
make gen                   # run every generator
```

- **A gate is a function**, [src/lib/gate.ts](src/lib/gate.ts). It exits 0 with one summary line, 1 with findings on stderr and 2 on misuse. Write a `GateSpec` and end the file with `main(spec, import.meta.url)`.
- **A registered gate has five parts:** the program, its sibling test, a registry row, a workflow step and a triage section. The row is in [gates.json](../docs/data/gates.json). The step is in `.github/workflows/validate.yml`. The section is in [triage.md](../docs/reference/triage.md), at the runbook anchor of the row. `check-gates-sync.ts` names the part that is missing.
- **A generator writes through [src/lib/generated.ts](src/lib/generated.ts)**, puts a stamp on what it owns and answers `--check`.
- **Each module under `src/` has a sibling test.** Test a gate from end to end in the sandbox of [src/lib/sandbox.ts](src/lib/sandbox.ts), with a pass, a fail and a misuse case. A fixture that two suites need goes in `src/lib/fixtures.ts`.
- **[vitest.config.ts](vitest.config.ts) gives a test 300 s**, because a gate test starts real processes in a sandbox. A test that reads each page of the real tree uses `REAL_TREE_TIMEOUT` of `src/lib/fixtures.ts`, 30 minutes. A limit stops a test that hangs. It does not measure speed. It loads `src/lib/git-env.ts` first, so the git of a sandbox cannot act on this repository.
- **Each coverage floor is the measured value, rounded down.** Only the sandbox and the shared fixtures are out of the count, because they measure the tests. Raise a floor when the coverage goes up.
- `e2e/` holds the flows of the reader over the built site, in Playwright. `make site-e2e` runs them.

Do not do these things:

- **Do not lower a coverage floor** in [vitest.config.ts](vitest.config.ts), and do not exclude a file to meet one.
- **Do not add a runtime dependency or an install script.** Pin `devDependencies` to one version. `allowScripts` in the root `package.json` gives the reason for each install script.
- **Do not list a gate in the Makefile.** The driver reads `local_command` from the registry.
- **Do not register a raw tool as a gate.** npm ignores an unknown flag and exits 0. Wrap the tool as `check-types.ts` and `check-suite.ts` do.
