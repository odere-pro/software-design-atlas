---
description: "The reasons behind the reader, the ranking, the record, the operation table and the caches of kb.mjs."
tags: [design, tools, kb]
timestamp: 2026-12-29T17:00:00Z
---

# Design of kb

**Bottom line:** One operation table and one corpus answer each surface, and an answer depends only on the pages. The reasons for the writers and the lint are in [WRITERS.md](WRITERS.md).

## The arguments, `args.ts`

- `spec.ts` says which flags are boolean: a flag whose usage names no value.
- A flag is `--` and a name in one shell word. A value that is a sentence and starts with `--` thus stays a value.
- A flag given two times keeps its last value, as a repeated key does on the HTTP server.
- `parseArgs` reads two times. The first read is lenient and finds the command. The second read is strict and knows the flags of that command.
- The strict read refuses an unknown flag, a flag with no value and a word such as `-n`. Without that rule, a typo is dropped with no message.
- A strict `Args` throws when the code reads a flag that it was not told of. A flag that `spec.ts` forgot thus fails the first test that runs the command.
- `-1`, `-` and `—` are positional words, because no letter follows the dash.

## The program, `cli.ts`

- Exit 0 is done, also with an empty result. Exit 1 is a correct call that the knowledge base refuses: correct the content. Exit 2 is a malformed call: correct the command.
- A failed call writes the reason to stderr and nothing to stdout. Two commands exit 1 and still print: `validate` and `resolve`. Their findings are the answer.
- An error that is not a `KbError` is a crash, and `run` throws it.
- `checkedCall` makes a tool call from the flags of an operation. `argProblem` checks that call. The command line and the servers thus use the same words.
- Help is read before the flags are checked, so `--help` and `-h` are never unknown.
- The command line reads the arguments in `own` in its own way. With a filter, `find` needs no query. With `--all`, `record` takes no id. `resolve` also takes paths and URLs.
- `run` writes only through `io`, so a test runs it in the process. A run with no `env` reads no store, so a gate that calls `run` stays on the keyword lane.
- `catalogNode` keeps the facts of each page in the corpus. A scan of all pages costs about 55 ms, and a server lists them for most calls.
- The hybrid lane is imported only when a call needs it. A call that reads no store thus never loads the modules of the store.
- A filter that no page can match is an error that names the possible values. An empty answer reads as "the Atlas has nothing about it".
- `record --all` builds all records before it prints the first one. A page that the record cannot hold then leaves stdout empty.
- `document` cuts the last newline of `serialize`, because `Io.out` adds it.
- A look-up in a table uses own keys only. `constructor` and `toString` name no command and no block.
- A writer with `--reindex` checks the store before it writes. If the reindex then fails, the page stays written, and the call exits 1 and says the two facts.
- `quietOnClose` ends the output when the reader goes away, as in `kb.mjs ls | head`.

## The corpus, `corpus.ts`

- The corpus reads each part at its first use and keeps it, so a command pays only for what it asks.
- `frontmatter` reads the front matter of all pages in one process start.
- The kind of a page is its top folder under `docs/`, not its top area. Some theme pages are in an area of the designs and are still themes.
- A page in an area of no kind, such as a reference page, is not in the listing. `otherRows` lets a refusal say why.
- `digest` hashes the bytes on the disk. Text that is not valid UTF-8 reads back as other bytes.
- `near` suggests ids. A typo is one edit in an id of four letters, and two edits in an id of eight. Each short id is two edits from another.
- `KbUsageError` is a `KbError`, so a caller that catches one catches the two.
- `mentions` leaves out each page that a relation, a theme or a tour already names.

## The page, `page.ts` and `scan.ts`

- Each source position is an offset into `source`, the page without its front matter.
- `mdPlain` parses a note as the end of a paragraph. A note that starts with `1.` or `#` is then not a list or a heading.
- `proseLinks` leaves out the marked regions and the siblings rows, because those links are typed facts.
- `rich` and `linkedOf` give a block back in the form that the writers take. A dump that goes back thus leaves the page as it was.
- `blockNamed` takes the last block of a name.
- `scan.ts` reads the headings of a page with no full parse. `scan.test.ts` compares it with a full parse on each real page.

## The ranking, `rank.ts`

- `rank` wraps the shared scorer, `rankItems` in `lib/search-score.ts`.
- `UNMEASURED_BLOCKS` find a page but do not count in its length. A page that gains examples thus keeps its rank.
- `rowNote` drops the title of a neighbour from a generated row. With the title, a page scores for each query that names its neighbour.
- `loadSynonyms` puts the curated map over the authored expansions, and the curated one wins.
- `relevance.test.ts` holds rates and never one query. Each floor is a ratchet: raise it when the search improves.
- The floors of the case studies are about two points under their measurement. One lost hit moves the recall by about 0.0025, so ordinary edits stay green, and a real fault still fails.
- `KB_RELEVANCE=report` prints the misses and asserts nothing. `KB_RELEVANCE=full` asks each `solves` phrase.

## The record, `record.ts`

- The record comes from the Markdown and the data files alone, so each program that writes it writes the same bytes.
- Each key is always there, with `null`, `[]` or `false` where it does not apply. The order of the `PageRecord` interface is the order of the bytes.
- A tour stop that names no page is left out, because the learning-path gate owns that fault. A relation that names no page is refused, because a row without its target is not a row.
- `type` repeats `verb` in a relation as a deprecated alias, for readers of the old key.
- With `blocks`, the pointers of the anchors start from the record that keeps those blocks.
- `resolveRefs` reads each citation before it looks up the first. One malformed citation thus stops the whole call.
- Element ids are positional, so the fingerprint finds an element that moved:

| Status | Meaning |
|---|---|
| `ok` | The element is there with the cited words, or the citation has no pin |
| `moved` | The cited words are on exactly one other element |
| `ambiguous` | The cited words are on more than one element and not on the cited id |
| `changed` | The element is there with other words |
| `gone` | The page is unknown, or the page has neither the element nor the words |

- A block has no fingerprint, because its id is its name and does not change. A pin on a block is ignored.

## The text of a block, `render.ts`

- The output has one form for each node: a list item is `- [<id>] <text>`, and a relation is `- <title> [<slug>] — <note>`.
- `metaText` joins all white space for a summary. For a caption it keeps the no-break spaces.

## The operation table, `ops.ts`

- `kb.mjs`, the MCP server and the HTTP server are built from one table. A flag, a tool argument and a query parameter thus cannot differ.
- A handler runs `kb.mjs` in the process, so the JSON of a tool is the bytes of `kb.mjs <op> --json`. The text of each surface is its own.
- An answer over its ceiling is an outline with the sizes of its parts. It is a result and not a refusal, because it says what to ask for next. `full` asks for the whole answer.
- `LS_JSON_CEILING` is about what a client lets through for one tool answer.
- `ops.ts` imports no server and no program at run time, because `spec.ts` reads the table while `cli.ts` loads.
- `default`, `shape`, `value` and `servers` belong to the table and are never published.
- `pickedText` never leaves out the first block that a call names. It names each block that it leaves out, with its size.
- `briefText` always prints the matches and the footer. The other sections take the room that is left, one line at a time.
- `countsOf` in `callLs` leaves out a band that has the name of its kind.
- A pattern is compiled one time. A `RegExp` with no flags keeps no state, so one serves each call.
- `cli` lists the flags that only the command line takes. The store and the embedder of a server belong to its operator.
- `CLI_SUPERSET` holds the read commands that no server serves: they are for authors and for maintenance.

## The command list, `spec.ts`

- The usage, the help and the strict parser read one list. A flag that the list leaves out is refused as unknown.
- `RETIRED` names the commands that are gone and what replaces them.
- A hidden flag is an alias: the parser takes it, and the usage does not print it.

## The cache on disk, `disk-cache.ts`

- A parse of all pages takes about 1.5 s, and the answer takes a tenth of that. The cache keeps what one page gives.
- The key is a hash of the text and a facet name. An edited page thus misses the cache, and a value cannot be stale.
- The file is in `node_modules/.cache/kb`. A root with no `node_modules`, such as a sandbox, keeps no cache.
- A write uses a temporary file and a rename. Two runs that save at the same time leave one whole file.
- Over `MAX_ENTRIES`, a save keeps only the values that this run used.
- Raise `CACHE_VERSION` when the shape of a facet changes.
- No cache function throws. A cache that cannot be written makes a run slower and nothing else.

## The tests

- `json-contract.test.ts` pins each key of each `--json` answer, because skills and agents read them.
- `record-golden.test.ts` compares the records of the fixture tree with `golden/`. Run `KB_GOLDEN=update make tools-test T=record-golden` to write them. No golden file holds a real page, because each content edit then changes one.
- `determinism.test.ts` asks the same calls cold, warm, with a broken cache and on two days, on a copy of `docs/`. The copy has its own empty `node_modules`. Do not link the real one, because the test writes the cache.
- `KB_DETERMINISM=full` asks `backlinks` for each page. The default is each eighth page, because one call reads all pages.
- `cli.test.ts` writes its own pid into the lock file to make a reindex fail after a write.
