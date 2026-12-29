---
description: "The reasons behind each generator: what it owns, what makes its output stale and what it refuses to write."
tags: [design, tools, gen]
timestamp: 2026-12-29T17:00:00Z
---

# Design of gen

**Bottom line:** A generator owns a whole page or a marked block, and it writes nothing from a source that has a finding. This file gives the reason for each choice.

## Rules that all generators share

- Each generator exports `FIX`, the repair command that a `STALE` line names. The registry row of its gate names the same command.
- Each summary line has the shape `wrote <n> of <m> …`.
- A generator checks its whole source before it writes the first page. The renderers throw on data that they cannot draw.
- A finding names the gate that says more about the fault. The generator does not repeat the rules of that gate.
- The only character that can break a table cell is the column divider, so `cell` escapes `|` alone.
- A generated page is committed. A person can then read it with no build, and a review sees a new term as a diff.
- A table sits whole inside its markers, with its header row. A marker is an HTML comment, and a comment between two rows ends the table.

## Marked blocks, `blocks.ts`

- `writePages` visits each page that the data names. A page that lost its markers is then a finding, not a block that stops without a sign.
- It also visits each page that holds one of the markers. A stale block on a page that the data no longer names then becomes empty.
- A page that is missing or has no marker is a finding. The generator leaves it alone and still writes the other pages.

## The gate registry, `gen-gates.ts`

- `docs/data/gates.json` is the one home for what a gate is, where it runs and how a person repairs it. This generator writes each copy.
- The sections of the triage page stay written by hand, because no field of the registry can hold a diagnosis for each message. The generator writes the index into them. `check-gates-sync` proves that each anchor exists.
- A symptom that is not a gate is in the `symptoms` array of the registry. It cannot be a row outside the markers.
- `COUNT_FILES` lists each page that states the number of gates. A new gate thus cannot leave an old total.
- The count block lands in files at different depths, so it holds no relative link. It gives paths from the root of the repo, in backticks.
- `wrap` breaks generated prose at the width of the repo. Line breaks in a template go wrong when the data changes the length.
- `CHANGE_PLACE` is the id of a run place, not a file name. The file name is in `runs_values`.
- `local_command` puts a gate in a make target, and no other list does. `local_target` names the target; without it, the target is `validate`.
- `positional` says that the gate takes file paths. `fixable` says that it takes `--fix`.
- A gate without `scans` always runs, so a missing field causes too many runs and never a skipped one.
- `wired_note` gives the reason when `wired` is absent: the two sides are different code, and a person compares them.
- `ciJobs`, `changeGates` and `afterMergeGates` read a missing `ci_job` as an empty string. The type makes the field optional, and the compiler does not check a file that a person edited.
- `renderSymptomTable` leaves out a gate that cannot fail a change. Such a gate is not a symptom of a red build. The reference page still lists it.
- `repairParagraph` promises no repair when no row declares one, because `make fix` then exits 2.
- `specFor` takes the count files as a parameter, so a test can declare its own tree.

## The docs map, `gen-map.ts`

- `docs/README.md` is written by hand around one block. The rows for pages that no area lists stay with the person.
- The block links only to pages in the page tree. A source that a generator writes at build time is not in the map.

## The prerequisite graph, `gen-prerequisites.ts`

- `docs/data/relations.json` states each edge one time. `prerequisites.json` is a second form of it that a tool needs, so nobody edits the second form.
- `requires` comes from the `prerequisite` edges. `related` comes from the symmetric edges, from the two sides.
- A symmetric verb is a verb that is its own inverse in `content-model.json`.
- Each neighbour is in a list one time, at the place of the first edge that names it. Two symmetric verbs can join the same pair.
- `updated` keeps its date while nothing else in the file changes. After another change it takes the committer date of HEAD, never the clock.
- The JSON output carries its stamp in `note`, because JSON has no comments. One text search then finds all generated files.
- The rules of the graph belong to `check-prerequisites.ts`: no cycle, each end resolved, each edge reciprocal, each page reached.
- `escapeMdText` already escapes `|`, so a label in `links` cannot end its cell.

## The block generators, `gen-relations.ts` and `gen-tours.ts`

- `relations.order` in `content-model.json` gives the order of the groups on a page.
- The tour block goes on the page whose slug is the id of a profile. The fluency block goes on each page that a profile stages.
- The "Runs as" line of a stage comes from the page of the member, not from the learning-path file. An edit to that page, to `relations.json`, to `products.json` or to a mapping table thus makes a tour stale.
- A product name counts only when `products.json` registers it.
- A tree with no relations file or no product registry names nothing that a stage runs as. If one of the two files exists, it must be readable.
- A page is read one time, for all stages and edges that name it.

## The reference pages of the data files

- `gen-search-synonyms.ts` keeps `curated` in the order of the file, because a person chose it. It sorts `expansions` by key.
- Each word of the synonym table is in a code span. The table holds words of a searcher, and the house rules ban some of them in prose.
- `gen-vocabulary.ts` puts the opt-out marker on each line of banned words. The page then passes the gate for banned words that it documents.
- The tag page of `gen-taxonomy.ts` is what an author reads before the choice of a tag. It states the inline form, the bounds, the topic and the pages that can use each term.

## The tools reference, `gen-tools-reference.ts`

- The page is the test oracle of its own examples. Each run makes each example on the command line, over MCP and over HTTP, and the three answers must be the same bytes.
- `seconds` of a reindex is the one value that a clock writes. The page shows it as 0.
- A surface that answers with other bytes is a finding, and nothing is written.
- The page shows `SHOWN_LINES` lines of an answer and the sha256 of the whole. A byte that moves after the cut thus fails `--check`.
- One gate holds the page and the examples. A second gate that runs the examples proves nothing more.
- The examples run on the pages of the Atlas with no store, so a reader who copies a command gets the same answer. An edit to a page that an example reads makes this page stale.
- The reindex example runs on the record fixture, because the real store belongs to the operator. It is a dry run.
- `KB_ENV` is empty, so the shell that runs the gate cannot change the lane.
- The three surfaces share one corpus. A root with no disk cache then parses each page one time.
- `prose` writes `<` as its entity. A description such as `<page id>#<element id>` otherwise opens an HTML tag.

## The tests

- `gen-taxonomy.test.ts` takes its gates from the registry: each row whose `scans` reach the edited file. A new gate that reads the tag list joins the test on its first day.
- `NOT_IN_SANDBOX` leaves out the suites and the type check. They read no data file, and the vitest suite starts this test again.
- The same test leaves out a row with no `scans` and a row with a `local_target`. The first needs the context layers of the real tree. The second needs a built site.
- `gen-tools-reference.test.ts` makes an empty `node_modules` in its sandbox. The sandbox then has its own disk cache, and `find` does not parse each page for each surface.
- `gen-gates.test.ts` recounts the rows from the JSON of the registry and compares the count with the block.
