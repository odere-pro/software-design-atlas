# Size, English, and which file holds a text

`check` of [design_page.py](../scripts/design_page.py) tests each limit of this page.

| What | Limit | Rule |
|---|---|---|
| The page, as `kb.mjs get` prints it | 20,000 characters. All 40 pages had more than 19,300 on 2026-12-24 | plan of November 2026, no gate |
| Growth in words since the commit before the fix | 10% | the order of 2026-12-24 |
| `description` | one paragraph, 80 words | KB-015 |
| `explain` | paragraph 60 to 180 words, costs 25 words each, example 120 | KB-014 |
| `examples`, `usecases` items | 80 words, 60 words | KB-017, KB-018 |
| `build` | items of 60 words, 300 in all; 3 to 10 stack, 2 to 5 cost, 3 to 5 upkeep | KB-019 |
| `growth` | items of 60 words, 250 in all, 3 to 5 steps | KB-020 |

## Find the room first

1. Cut a sentence that repeats another block. The sum lives in `sizing`, the reason in the dive, the price in `build`. Elsewhere name the block.
2. Cut a relation note to the one thing that this design does with the pattern.
3. Never cut a condition, a source key such as `(ddb-partition-write)`, the word "assumed", an open alternative or the reason of a rejected option.
4. When the repeats are gone, cut in this order: a second example of one point, a list of platforms or names that no block uses, a figure arrow that the prose
   does not need. If the page still does not fit, do the repair with fewer words or report the fault as left. Never cut a failure case to pay for a mechanism.

A shorter relation note gives room only after the caller runs `make gen`, because `check` reads the rendered notes. Do not count on that room: bring the page
under the limit with the notes as they are rendered now. Code in a sketch counts too. A mermaid figure does not count, so a cut there gives no room.

## English

- **At most 25 words a sentence, 20 in a numbered step.** The bold lead of an item counts. Split at a semicolon, "so", "because" or "which".
  Give the new sentence its own subject. Keep "if", "only" and "unless" with their claim.
- **An abbreviation needs its full words at the first use, one time a page:** "200 gigabytes (GB)", "a JSON Web Token (JWT)". This costs little and
  removes most of these findings. Write "FR-1" and "NFR-2", because the checker reads "FR 1" as an abbreviation with no meaning.
- **A word in capitals from code** (`POST`, `UNIQUE`) goes in code marks, except in the `explain` paragraph and in `examples` and `usecases`. There, write
  it in words: a test in the full gate fails on a code mark in these places.
- **No note style.** "Found: record its state; unknown: failed" is two sentences with no subject. Say who does what.
- **Name what "it", "each" and "this" point to** when two nouns fit. In a sum, name each total.
- **Explain a word of the trade at its first use** in five words, or link its page: hydration, fan-out, watermark, tombstone.
- `kb.mjs validate`, the banned words and the block round trip run in the gates. A red search gate is never repaired by changing words back for a test query:
  the page goes back to its old text and the caller reports it.

## Which file holds the text

| The page shows | The source |
|---|---|
| Each block with prose, the figures, the lead under the title | `docs/designs/<id>.md`, with the Edit tool. `examples` and `usecases` also have a `kb.mjs` writer |
| The one-line essence | the frontmatter `description`. Search reads it: change only a false word |
| The `description` block under the title | the page. Search reads it too: keep its words, and change only a false one. In the test a reworded page lost its own search case and went back to its old text |
| `solves` | the frontmatter. **Never change it** |
| Relation notes | `docs/data/relations.json`, `note_a` or `note_b`, the side of this page. `D notes <id>` prints the field. The caller runs `make gen` |

`note_a` or `note_b` on the side of the other page belongs to that page. Do not change it: name it in the report. Open `docs/data/relations.json` by its
name, and never search `docs/data/*.json` as a group, because the search test data is in that folder.

A note says what this design does with the other page. When the design rejects the pattern, the note says so in plain words. A wrong verb, or an edge that
the page does not support, is a question for the owner and then a job for `kb-edit`.
