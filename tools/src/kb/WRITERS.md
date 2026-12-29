---
description: "The reasons behind the writers of kb.mjs, the Markdown that they print and the lint of one page."
tags: [design, tools, kb]
timestamp: 2026-12-29T17:00:00Z
---

# Writers of kb

**Bottom line:** A writer computes the whole change, checks each changed page and then replaces all files or none.

## The commit of a change, `write.ts`

- `Change` collects the files of one command. It parses each changed page again and refuses a fault that the page did not have before.
- `commit` writes each new text to a temporary file first. It renames them only when all are written. A failure in the renames puts back what was replaced.
- `commit` removes each temporary file, because a stray file beside a page reads as a page.
- `put` also takes the text that the command read. `commit` compares it with the file and refuses the write when another command changed the file. Without that, 8 `link` commands at the same time all say "written" and keep 1 edge.
- The compare and the renames run under a lock of the tree, `writeLockOf`. The lock is in the temporary folder of the system, because a stray file in the tree is a fault for some gates.
- A page with a generator stamp and a data file with a generated note belong to their generator. A writer refuses the two.
- A malformed value is a `KbUsageError` (exit 2): no JSON, a wrong shape, an id that is not an id. A value that the rules refuse is a `KbError` (exit 1): an unknown tag, a second edge, a block shape.

## The headings

- `commonHeading` uses the heading that the content model fixes for a kind. Without one, it takes the heading that most pages of the kind use, and then of all kinds.
- The fixed heading comes first, because one block id has another heading on each kind. It also wins over the heading of the page, so a rewrite corrects a heading that KB-021 refuses.
- `DEFAULT_HEADINGS` gives the heading for the first page that carries a block.

## The edges

- An edge has one spelling: the first verb of the pair in the content model. A symmetric edge starts from the page that is first in the order of the site paths.
- `--maps` pins a row of the mapping table on the page that implements, and the edge carries the label of that row.
- A pinned group order can name only groups that the page still has.
- After a change of an edge, `make gen` builds the prerequisite graph again. The writer prints that command.

## The block writers

- `explain` without `--costs` keeps the list of the page. `--costs '[]'` removes it. A rewrite of the paragraph thus never drops the list.
- A sketch keeps its line breaks. An example in prose is one paragraph.
- `[label](path.md)` in a text or a note becomes a link. Another bracket stays text.
- An item with a `level` key is refused. Reading levels are retired, and an old dump must not bring one back.
- A sketch in `examples` uses a language of the content model and never mermaid.
- An empty group keeps its heading, so the shape check names the empty group.
- A list with a sketch is a loose list, with a blank line between the items.
- The usage line of `new` is written by hand, because it says which flags are required. A test holds it to the flags of the spec.

## The text edits, `edit.ts`

- `rewriteFrontmatter` never parses. It gets each raw value from the one parser, `scripts/fm-json.sh`. A key that did not change keeps its bytes.
- A new key goes where `FM_ORDER` puts it. The line ending of the page stays.
- `putBlock` replaces the last block of a name, as the reader takes the last one.

## The inline Markdown, `inline.ts`

- The output for unchanged words is the bytes that are already on the page.
- White space becomes one space, but U+00A0 stays. A space at the edge of a bold label goes outside it.
- A backslash, a backtick, an asterisk and a square bracket are always escaped. An underscore between two letters or digits is not. A tilde is escaped only when two can pair as strikethrough.
- A bare URL outside a link is broken with an empty HTML comment, so it does not become a link.
- Input has two shapes. Plain text takes each character as it is. Rich text takes `<code>` as its one tag and reads character references, as `get --json` prints them.

## The data files, `data.ts`

- A data file has one of two layouts, and `layoutOf` keeps the one that the file has.
- `updated` changes only when another part of the file changes, so an empty edit leaves the file alone.

## The new page, `scaffold.ts`

- The page holds each required block of its kind with a placeholder. The lint then names only what a person must still write.
- The page has no stamp and no `source` key, because it is a source page.

## The lint of one page, `validate.ts`

- The lint is quick enough for an edit hook. The rules that need the whole corpus belong to the gates.
- Each problem is a `Finding` first. `findingText` makes the printed line from it, so the two cannot differ.
- `shapeRatchets` reads the allowlist of the kb-shape gate, so the lint and the gate excuse the same pages. A list that does not parse excuses nothing. An entry covers only its own rule.
- `ratchetCache` compiles the list one time for each content of the file, because a run asks for each page.
- A line number counts from the start of the file, so the lines of the front matter are added.
- `DESCRIPTION_MAX` counts characters and not bytes. A search result cuts the text there.

## The tags, `tags.ts`

- The rules of the topics start when the tag list holds its first topic. Without a topic, no list can pass a rule that asks for one.
- The tags gate states the same rules. `tags.test.ts` holds the words equal.
- A term with no `applies` applies to nothing, as the gate reads it.

## The tests

- `write.test.ts` runs on the fixture tree. `write-tree.test.ts` runs on a copy of the real tree and never writes the real `docs/`.
- `write-tree.test.ts` writes each block again from its own dump and compares the bytes.
- The same file reads each `kb.mjs` command in the instructions, under the strict argument rules. An instruction with a wrong flag thus fails.
- One test needs file permissions, so it does not run as root.
