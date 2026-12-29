# Which file holds a hazard page's text, and its limits

| Text on the page | Edit it in | With |
|---|---|---|
| intro line, `description`, `causes`, `cost`, `mitigation` | `docs/hazards/<id>.md` | the Edit tool |
| the one-line definition under the title | the same file, frontmatter `description` | `kb.mjs set <id> --essence "…"`; `make gen` then also changes `docs/data/prerequisites.json` and `docs/reference/prerequisites.md` |
| `explain` | `docs/hazards/<id>.md` | `kb.mjs explain`, or the Edit tool for one sentence |
| `examples`, `usecases` | the same file | `kb.mjs examples` or `kb.mjs usecases`, or the Edit tool for one sentence |
| `wild` | the same file | `kb.mjs wild`, which replaces the whole list |
| "How it relates": every note | `docs/data/relations.json` | the Edit tool on the record, then `make gen` |
| a tour line or a decide row on a theme page that names this hazard | `docs/data/learning-paths.json` | only if your page shows it; most hazards do not |

**Never edit between `<!-- relationships:start -->` and `<!-- relationships:end -->`.** `make gen` writes it.

## A relation record

`{ "a", "verb", "b", "note_a", "note_b" }`. The note of a side is printed on that side's page: on the
hazard `spaghetti-code` you see the note of the side that is `spaghetti-code`. `hazard_page.py find`
prints both notes with the line in the file. When you change one side, read the other side: it often
states the same claim in other words. If the other note is still true, leave it.

A note is one clause. For "Mitigated by", it says how that page stops this hazard. A note has no room for a full
condition: narrow the claim until it is true without one, and keep the condition in the blocks.

**A cure that is a page with no relation record.** If the page exists and is a real cure, add the record with
`kb.mjs link <page> prevents-hazard <id>` and a note for each side, then link it in the prose. If the cure is one
half sentence, describe it in plain words and name no page.

## Limits that the gates hold

| Text | Limit |
|---|---|
| `description` | one paragraph, 80 words |
| `explain` paragraph | 60 to 180 words |
| `explain` cost bullet | 2 to 4 bullets, 25 words each with the lead |
| `explain` example | 120 words |
| `examples` item | 2 to 4 a group, 80 words each with the lead; a code fence of 15 lines |
| `usecases` item | 3 to 6 items, 60 words each with the lead |
| `wild` item | 2 or 3 items, 25 words each with the name |
| `causes`, `cost`, `mitigation` | 3 to 10 items, 2 to 7 items, 2 to 7 paragraphs: a rule of the skill, held by no gate |
| any sentence | 25 words by the English checker; 20 in a numbered step |

The English checker reads a bold lead and the first sentence of its note as one sentence, also when the
lead ends in a full stop. Count the lead, or shorten the first sentence of the note.

A block at its limit has no room for a condition. Take words from the same element: a clause that repeats
the lead, or a second example of the same point. Never take out the consequence.

## Form

- Element ids count positions: a new paragraph in `mitigation` moves the ids after it. Before you add, split or
  remove an element, run `grep -rnE "<id>\.md#(mitigation|causes|cost)" docs` and correct each citation that moves.
- Keep the headings, the `<!--meta …-->` lines, the `{#id}` suffixes and the frontmatter. The one exception is the one-line
  definition, when it names another fault than the page does.
- Never change `solves`. Never read `docs/data/search-oracle.json`.
- No italic. A link to a page once a page, at its first use.
- A figure keeps at most 9 nodes, a label on each edge, and a caption that opens with the question
  that the figure answers. Quote a caption or a label with care: a `"` ends it.
