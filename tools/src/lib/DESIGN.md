---
description: "The reasons and the traps behind the shared modules, one section for each module or group of modules."
tags: [design, tools, lib]
timestamp: 2026-12-29T17:50:00Z
---

# Design of lib

**Bottom line:** Read the section of a module before you change it. Each line is a reason or a trap that the code does not show.

## The gate contract: `gate.ts`

- Exit 0 is clean, exit 1 is a finding, exit 2 is misuse or a crash. A crash never gives 0.
- The parser reads the arguments before `run`. A wrong flag thus does no work and writes nothing.
- The summary line goes to stdout only when there is no finding.
- `--fix` is for a repair that gives the same result each time. A gate that needs a person to choose has no `--fix`.
- A finding path has no space and no colon. The problem matcher of CI splits the line at these characters.
- `main` runs only when its module is the program that Node started. A test can thus import a gate and not start it.

## Allowlists: `allowlist.ts`, `ratchet.ts`

- The list denies by default in both directions. A thing with no entry is a finding, and an entry with no match is a finding.
- One bad entry withholds the whole list. A gate never works with half of its exceptions.
- An entry that excuses a failure names its `owner` and its `since` date. An entry for a category does not need them.
- `ratchet.ts` splits one list by the `covers` key. `maxWords` stops an excused page from growing.

## Processes and files: `exec.ts`, `generated.ts`, `glob.ts`, `git-env.ts`

- `run` raises `maxBuffer`. The Node default of 1 MiB cuts the output, and the gate then reads half a list.
- A command can exit before it reads its input. `run` ignores the `EPIPE` of that case only when it wrote input.
- A signal gives the status 128 + n, as a shell does. A process that the system stopped is thus never a pass.
- `git ls-files` runs with `-z`. Without it, Git puts quotes around a path such as `café.md`, and the file is not found.
- `gitFiles` removes duplicates. Git lists a file in conflict one time for each stage.
- `lines` drops empty lines. `records` counts lines as `awk` does, so a file has no false last line.
- A generator has one `render`. The write and `--check` both use it, so they cannot differ.
- `--check` never writes to the target.
- `writeAtomic` writes a temporary file and renames it. A reader never sees half a file.
- `emit` does not write a file whose bytes are the same. The modification time then stays.
- `emit` skips a file that has no stamp of its generator. A person wrote that file.
- `splice` names all the missing markers in one run.
- A glob matches the whole path. The module has no dependency.
- `git-env.ts` removes `GIT_DIR` and its related variables before the tests start. A Git hook sets them, and a sandbox then changes the real repository.

## Data files: `data-json.ts`, `json-schema.ts`, `schema-order.ts`

- A finding for a record names the line where the record starts. `jsonLines` maps a JSON Pointer to that line.
- `dataDate` keeps the date on disk when no other byte changed. If not, it takes the date of the `HEAD` commit. It never reads the clock, so a second run writes the same bytes.
- `printData` puts a list of simple values on one line. A diff then shows one line for one change.
- `json-schema.ts` is the only module that imports `ajv`. A test holds this, so the validator stays easy to replace.
- The compile is strict. A wrong keyword is an error and not a rule that checks nothing.
- The published schemas are open, so a reader accepts a new key. The gates of this repo use the closed copy from `closeObjects`.
- A schema compiles at its first use. A broken schema thus fails in `validate` and not in `schemaSet`.
- `foreignCheck` is lenient, because the schemas of other projects use other keywords. The caller rewrites a `$dynamicRef` that is below the root.
- JSON Schema has no keyword for key order. `schema-order.ts` compares the order of the keys with the order of the schema.
- A key that the schema does not list is not a finding of `schema-order.ts`. The closed schema refuses it.

## Front matter: `frontmatter.ts`, `page-block.ts`, `published.ts`, `tags.ts`

- `scripts/fm-json.sh` is the one parser. The path comes from this package and not from the measured tree, so a sandbox does not need the script.
- A block list (`- a`) reads as an empty string. All lists in this repo are inline.
- `listOf` gives null for a value that is not a list. That is different from an empty list.
- `MANY_CHUNK` keeps one command line below the limit of the system.
- `page-block.ts` holds closed lists of keys. The ids of areas and tags are in the data files.
- The description limit counts characters, because the site shows it in a card and in a search result.
- `published.ts` and `tags.ts` read the measured root. An import reads the copy of this checkout and not the copy of the sandbox.
- `tupleLiteral` reads a tuple as text and gives null when the shape is wrong. Null is not an empty tuple.
- The tag limit is the same for a page and an exercise, because an exercise also goes on the site as a page.
- The topic is the first facet, because a hub groups its pages by topic.

## Blocks of a page: `*-shape.ts`

- One module holds one rule of [page-rules.md](../../../docs/reference/page-rules.md). The `kb-shape` gate and `kb.mjs validate` both read it, so they agree.
- Each module is pure. It reads nodes and returns problems, and it knows no allowlist.
- The content model says if a page has the block. The module checks only its shape.
- `selfcheck-shape.ts` checks that an answer has a link to an element. The link gate checks that the element exists.
- `usecases-shape.ts` and the examples block share `leadItemProblems`.

## The dialect: `kb-attrs.ts`, `md-lines.ts`, `md-text.ts`

- [dialect.md](dialect.md) is the text and `kb-attrs.ts` is the program. The id table is D-60.
- `applyKbAttrs` reads the raw source. The Markdown parser removes the backslash of `\{#y}`, and the text then looks like a suffix.
- The counters start again at each `##`. An explicit id takes no number.
- `md-lines.ts` reads the front matter as a zone and does not interpret it. Blank text replaces a zone, so the line numbers stay.
- An empty comment breaks an address that the parser turns into a link (D-07). An escape does not work, because the parser decodes the text first.
- `metaInline` reads the caption and the summary of a fence. Only a code span is markup there (D-41, D-42).

## Place and record: `kb-place.ts`, `kb-record.ts`

- The kind of a page is its top folder under `docs/`, and not its area. A theme in a tier of the case studies stays a theme.
- A loop or an unknown parent still gives a place. The structure gate reports the fault, and the reader still gets the page.
- `kb-record.ts` is pure. It reads no clock, no locale, no environment and no random number, and a test holds this.
- The keys have a fixed order, because the bytes of a record are the contract.
- `md` is a cut of the source by position. `text` has the words that a reader sees.
- A node has an `fp` only when it has an id. The two together make a citation.
- `RecordError` stops the build when a tree has no positions. A record with a wrong cut is worse than no record.
- The `site-parity` gate compares the built page with the record.

## Links: `links.ts`, `map-rows.ts`, `page-refs.ts`, `link-target.ts`

- `onDiskExactly` compares the case of each folder. The disk of macOS ignores case and the disk of CI does not.
- An odd count of backslashes before `](` makes the link plain text.
- A mapping row with no id cannot be the target of a pin.
- `pageRefs` reads the front matter of all the pages in one process. One process for each page takes minutes.
- A row that a generator writes has no page under `docs/`, so no block links to it.

## Generated blocks: `render-relations.ts`, `render-tours.ts`, `runs-as.ts`

- `relations.json` has one record for each edge, and not for each side. The two pages thus cannot disagree.
- The link text is the title of the target.
- `group_order` exists only for a page whose order is not the default.
- An unknown page stops the render. The relations gate reports it.
- The "Runs as" line comes from the data of the member page. A person never writes it.
- `RUNS_AS_MAX` keeps the columns of one capability from hiding the examples of the pattern.
- `productPattern` sorts the names by length, because the first match of a JavaScript alternation wins. `Amazon SQS` thus comes before `SQS`.
- `productPattern` does not use `\b`, because some product names end with a character that is no word character.
- `blockSection` cuts one section before the parse. A parse of each whole page made the check several times slower.

## Search: `search-score.ts`, `search-tree.ts`, `search-golden.ts`

- `kb.mjs` uses `rankItems`. The search box of the site uses `site-search.ts`, which reads titles and tags only.
- A query of one or two words is a lookup. A longer query is a description of a symptom.
- In a lookup, the lowest hit of a tier is worth more than the best hit of the tier below it. A title thus comes before a category, and a category before a tag.
- `CATEGORY_BONUS` is low enough that the area boost never puts a shelf page above the page that the query names.
- In a description, only the best `solves` phrase counts in full. If not, a page with five phrases gets five times the surface.
- `proseCount` divides by the page length first and applies the cap after. The other order marks a long page down for its own subject.
- `termRarity` gives 0 to a word that each page has.
- `namedBy` does not accept a part of three letters. "map" is not MapReduce.
- The two damps keep a case study below the pattern that answers a symptom.
- A query that starts with a verb of `SYSTEM_VERBS` asks for a system, so no damp applies. "need" and "put" are not in the list, because many symptoms start with them.
- Examples and use cases are `unmeasured`. They find a page for a new word, and they do not raise its rank.
- A tie goes to the page with fewer facts and then to the smaller id. The input order has no effect.
- `own` reads own keys only. The query word `constructor` thus finds no function.
- A missing synonyms file stops the program. Without it, the search gives a worse order and no message.
- A case of the golden set is frozen after its commit. A new answer or a `retired` note is the only change.
- A query of the `holdout` half is for one measure of a change. Do not tune on it.

## Site: `site-routes.ts`, `site-map.ts`, `site-mentions.ts`, `site-prerequisites.ts`, `site-search.ts`

- `site-routes.ts` is the one answer for the address of a page and a hub. The site, the build steps and the gates use it.
- Some areas have no folder, because their pages are in the folder of another area. `isHubRoute` thus reads the structure file and not the disk.
- `isFolderStub` finds the small page that sends a folder address to its hub. A program that reads the built pages skips it.
- A pattern with no product is a verdict only when `docs/data/stack.json` gives a reason. The stack page lists it as code that you write. Each other pattern with no product is a gap in the index, and the page lists it as not mapped yet.
- `buildStack` stops when a note says that no cloud sells a pattern and a capability implements it.
- The product linker skips each link, code span and tag. A product name is thus never put into an attribute.
- "Mentioned by" lists only links from prose. A relation or a tour is on both pages, so the block does not repeat it.
- `proseTargets` reads lines and makes no tree. A tree for each page adds seconds to each build.
- `loadMentions` keeps its answer for the life of the process. Restart the site after you change a link.
- `loadCards` reads the file again when its modification time changes.
- `cardsFrom` stops on an unknown id, because a card with a gap states a wrong fact.
- `site-search.ts` has no import of Node, because the browser loads it.

## Built pages: `built-page.ts`, `serve-dist.ts`

- `built-page.ts` scans a page and is no parser. It reads the pages of our build only.
- The scan takes a quoted value whole, so a `>` in a value does not end the tag. A script, a style and a comment hold no markup.
- The region is null when a page has none, or more than one, or one that is not closed.
- Only the spaces of HTML collapse. A no-break space (U+00A0) is text.
- `serve-dist.ts` serves the build below the base path, as GitHub Pages does. A link without the base path then fails in the test too.

## Harness files: `context-docs.ts`, `permissions.ts`, `rules.ts`

- A rule with no `paths` loads in each session. It thus names the `act` that it governs.
- `readRules` reads all the rules in one process.
- `permissions.ts` finds the shell commands that a harness file names. A command that the allow list does not hold stops a session at a prompt.
- In a shell fence, the first word is a program. In a plain fence or a code span, it is a program only when `PROGRAMS` has it, because these also hold names and output.
- A command ends at its first placeholder, such as `<name>`. The part before it is the known start.

## Tests: `sandbox.ts`, `fixtures.ts`, `e2e-console.ts`, `require-browser.ts`

- A gate finds its root through Git. A test thus makes a real repository in a temporary folder and never writes in this one.
- The sandbox uses the real path. On macOS, `mkdtemp` gives `/var` and Git gives `/private/var`.
- The sandbox turns off `gc` and `maintenance` of Git. They delete folders after the command returns.
- `rmTree` tries again on `ENOTEMPTY`, because Git can write a file during the delete.
- `PERMISSIONS_ENFORCED` is false for the root user, who can read each file. A test of a read failure skips there.
- `expectPass` and the three related functions put the output of the gate in the failure message.
- One shape has one fixture. A test edits the fixture and does not copy it, because a copy goes stale with no message.
- A fixture has a real type, so a new required field fails the type check.
- `omit` removes a key. A key with the value `undefined` is a different case.
- `e2e-console.ts` fails on a message that is not expected, and on an expected message that is missing.
- With no browser, a browser gate opens nothing and passes. `KB_REQUIRE_BROWSER=1` makes the missing browser a finding, and a CI runner sets it.
