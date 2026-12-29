---
description: "The reasons and the traps behind the check gates, one section for each gate or group of gates."
tags: [design, tools, gates]
timestamp: 2026-12-29T18:10:00Z
---

# Design of gates

**Bottom line:** Read the section of a gate before you change it. Each line is a reason or a trap that the code does not show.

The site gates and `check-context-layers.ts` have no section here. What a gate protects and its repair are in [triage.md](../../../docs/reference/triage.md).

## All gates

- A named file narrows the scan and never widens it. A named data file starts a whole run, because it changes what each page owes.
- A gate judges a stale allowlist entry only on a whole run. A narrow run cannot see that the entry has no match.
- A missing input is a finding. A gate that skips it passes and checks nothing. `check-learning-paths.ts` and `check-tracks.ts` pass without their file.
- Workflows are read line by line, with a fixed layout and no YAML parser.
- A gate leaves a fault to the gate that owns it. One fault thus gives one finding.

## The wrappers: `check-suite.ts`, `check-bash-suite.ts`, `check-types.ts`

- Vitest, `tests/run.sh` and `tsc` print in their own shapes. A wrapper gives one line for each finding and one summary line.
- npm drops a flag that it does not know and exits 0. The wrapper thus starts the program directly.
- A file that failed with no assertion is one finding.
- Vitest ends its files in a random order. The gate sorts the findings by path.
- The report of vitest goes to its own temporary folder outside the tree. Two runs at the same time do not share it.
- `tsx` removes types and does not check them. Only `tsc` finds a type error.
- `tsc` is found beside this package. A sandbox thus uses the real compiler.
- No test runs `check-suite.ts` on the real suite. If it did, the suite starts itself.

## Command claims: `check-claims.ts`

- The gate reads only a fence with a shell label. In a console fence, it reads only the lines that start with `$ `.
- It judges make targets, `G=<gate>` and program paths. It reads past a prefix such as `env` or `sudo`.
- It skips stamped files, marked blocks, heredocs, open quotes, placeholders and all text after a `cd`.
- `claim-ok` excuses one line.
- A marked block with no end is a finding, because the gate does not read the rest of the page.

## Front matter: `check-doc-frontmatter.ts`

- The site shows `title`, and GitHub shows the H1. A page with two names gets the wrong citation.
- The parser reads a block list as empty. The gate thus asks for an inline list of tags.
- A key that occurs twice is one finding. The gate does not judge or repair it, because parsers disagree on which value wins.
- `status` has no default. A person must say it.
- `--fix` writes the title from the H1 and the owner from Git. For other keys it writes a placeholder, and the placeholder is still a finding.
- The code builds the placeholder from parts. This file thus never holds the placeholder text itself.
- A named file that is not a page is misuse. A wrong `scans` glob in `gates.json` then shows.
- After a repair, the gate reads the page again, because the lines moved.

## The map and page shape: `check-docs-map.ts`, `check-docs-style.ts`

- A page with no link and a link with no page both fail without a sign. The map gate thus checks both directions.
- A page is one link from `docs/README.md`, or two links through a hub.
- The case of a link target must match the disk. macOS accepts a wrong case, and Linux does not.
- PAGE-007 belongs to `check-vocabulary.ts`.

## The registry: `check-gates-sync.ts`

- `gates.json` is the one home of the gate list. The Makefile, the workflows, the programs and `triage.md` must agree with it, in both directions.
- The gate expands `$(TSX)`, `$(DRIVER)` and wrapped lines, and nothing else.
- A program path must match from its start. `tools/node_modules/.bin/tsx` is not `node_modules/.bin/tsx`.
- A gate step needs an `if:`, so that one failed step does not hide the next. A step alone in its job does not need it.
- The workflow is read a second time for its jobs. Each reader must accept that the file is gone.

## The harness: `check-harness.ts`, `check-harness-routes.ts`

- The folder list is `CLAUDE_DIRS`. The two gates read the same list.
- A colon and a space in a plain description is not valid YAML. The gate asks for quotes.
- A description says "Use when" and "Not for". The harness selects a skill from this text only.
- `DESCRIPTION_CAP` and `DESCRIPTIONS_BUDGET` exist because the harness drops descriptions past its own limit.
- A verifier has only Read, Glob and Grep. A shell can change the tree that the verifier reports on.
- Each hook runs on an empty payload and on a payload that is not JSON. It must exit 0, print nothing and stay in its time limit.
- The allowlist never excuses a missing `SKILL.md`, name or description.
- The headings are read with the fences blank. The reply shape is read from the full file, because it is in a fence.
- `UNTRACKED` pairs a path prefix with the command that builds it. `.gitignore` does not name the command. The longest prefix wins.
- `PROMPT_KEPT` equals the list in [working-in-this-repo.md](../../../docs/concepts/working-in-this-repo.md). A test holds the two together.
- No allow entry can reach a command in `WRITES`. `git add` is the one exception.

## The inbox: `check-inbox.ts`

- The cap forces a person to move an entry out before a new one comes in.
- A bullet with no bold phrase is a finding, because the count of entries does not see it.
- An empty line does not end an entry.

## Supply chain: `check-install-policy.ts`, `check-workflow-pins.ts`

- The flag `--ignore-scripts` is the policy. npm does not read `allowScripts`: that list is only the record.
- The flag is not in `.npmrc`. In that file, it also skips the scripts of the site, with no message.
- The owner of a tag can change its code after a review, and some jobs have a write token. A full commit hash or an image digest cannot change.
- An action with a `./` path is code of this repository and needs no pin.

## Data files: `check-json.ts`

- One process reads all the files and reports each bad one. A shell loop stops at the first or starts a process for each file.
- The excluded trees are only in this file.
- The keys `version`, `updated` and `note` come first, in this order.
- The gate checks that a path is a file before it reads it. A read of a named pipe waits forever.
- The line comes from the message of V8. A new Node version can change its shape.

## Page rules: `check-kb-shape.ts`, `check-kb-examples.ts`, `check-tags.ts`

- The rule ids KB-000 to KB-021 are anchors on [page-rules.md](../../../docs/reference/page-rules.md). KB-005, KB-011 and KB-012 are retired. Do not use a retired id again.
- The closed lists come from `content-model.json` and `site-structure.json`, not from the code.
- When two pages have one slug, the finding goes to the page that no row lists, or to the later row.
- A shared lead or a low `MIN_OVERLAP` shows an example that came from a different page.
- Add a pair to `ALLOWED_LEADS` only after you read the two pages.
- The tag gate checks the list, then the tuple in the site types, then the pages. A fault in the list makes later findings false.
- An unknown tag is not also reported as a tag in the wrong place.
- The tag gate has no `--fix`, because a guess that passes is still a guess.

## Page records: `check-kb-records.ts`

- All commands run in this process over one corpus that is read once. A process for each page reads the corpus each time.
- The schemas compile first. If one fails, the gate reads no page.
- `validate` can exit 1 here, because its findings belong to a different gate.
- Keep the data files that `gen-taxonomy.test.ts` edits out of `scans`.
- The run can refresh `node_modules/.cache/kb/`.

## Diagrams: `check-mermaid.ts`

- Mermaid paints an error picture, and the site build passes. Only this gate stops a bad diagram.
- DOMPurify needs a `window` when it loads. The gate makes one first and keeps one that exists.

## Relations and paths: `check-relations.ts`, `check-prerequisites.ts`, `check-tour-order.ts`, `check-learning-paths.ts`, `check-tracks.ts`

- One edge has one record. The verb that is written is the first of its pair.
- Element ids are positional. `maps_label_a` and `maps_label_b` show that a table row moved.
- An edge finding points to `relations.json`, because an author edits that file. The prerequisites file is generated.
- A cycle is one finding for each closed group of pages, not one for each path in it.
- A stable page must not need a draft page.
- The tour gate reads `relations.json`, so it does not depend on a generated file that is old.
- A path gate compares routes as text. For a near miss, the finding names the correct route.
- A page on no path is a note, not a finding.

## Product links: `check-products.ts`

- The registry is the one home of the vendor URLs. An entry that no cell names has no effect on the site.
- A cell with no entry goes to the worklist and is not a finding.
- `--online` is never in `make validate` or in CI. A fault of a vendor makes the gate red, and a person then turns the gate off.
- The gate sends a `HEAD` request first. It sends a `GET` request when the server refuses the first one.
- `FETCH_AT_ONCE` limits the parallel requests, and `FETCH_TIMEOUT` limits each one.

## Repository links: `check-repo-links.ts`

- Each file is read once, and its anchors are found once.
- A label that is a path must name its target.
- On a page under `docs/`, the element ids are anchors too. `data-name` is not an anchor.
- The gate does not read the built site.

## Search: `check-search-oracle.ts`, `check-search-synonyms.ts`

- Record a missed query first and see it fail. Then repair the ranking.
- A `via: hybrid` case is never in the `core` set. This gate checks only its shape, and `make rag-eval` runs it.
- A blind set can only grow. A case has no id, so the gate pairs the old list and the new list by their longest common run.
- `KB_HEAD_REPO` names the real repository when the pre-commit hook runs the gate on an extract.
- The golden set is frozen.
- A synonym key has letters only. A target must be a word that the pages declare, or it matches nothing.
- The curated keys keep the order of their author. The expansion keys are sorted.

## Sketches: `check-sketches.ts`

[The design of the tests](../../../tests/DESIGN.md#the-case-of-a-code-sketch) has the keys of a case and the rules for its author.

- A page with no case file is not a finding. The summary gives the count of the pages that have one.
- A fault in a case is a finding and not a crash: a bad import, a lost promise, a late timer or a `process.exit`.
- The files run one after the other, because each run replaces the process listeners and `console`.
- The gate waits only for the timers that started during the cases of a file. Do not count all timers. If a timer of another owner ends first, the wait stops too early, and the next page gets the fault.

## Test homes: `check-test-colocation.ts`

- A module has a test beside it, a suite in its folder that imports it, or an allowlist entry.
- A test of a hook must name the hook. A path alone does not prove that the test runs it.
- `git ls-files` lists a file that is deleted but not staged. The gate reads such a file as empty.

## Tool answers: `check-tool-budget.ts`

- The gate calls the tools in this process, with no environment and only the keyword lane. The count is thus the same on each machine.
- A tool that writes runs only with `dry`, on an empty store in a temporary folder.
- Each tool needs a call shape. A new tool with no ceiling is a finding.
- Raise a ceiling only with a new measurement in its note.

## Vocabulary: `check-vocabulary.ts`

- The gate checks the glossary first. While the glossary has a fault, the gate does not read the pages.
- A match ignores case, needs a full word and accepts a plural. The longest phrase wins.
- The pattern writes its word boundary in full. `\b` has a different meaning with the `u` flag.
- `solves`, `asks` and `aliases` hold the words of a searcher. The ban does not apply to them.
- Code, comments, link targets and tags are not prose. `<!-- vocab-ok -->` excuses one line.
- One banned phrase has one owner. With two, there is no one replacement.
- There is no `--fix`, because a person chooses the word.
