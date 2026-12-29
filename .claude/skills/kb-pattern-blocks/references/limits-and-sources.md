# Block limits, generated blocks and sources

## Size limits that a fix breaks most often

| Text | Limit | Rule |
|---|---|---|
| `description` | one paragraph, 80 words | KB-015 |
| `explain` paragraph | 60 to 180 words | KB-014 |
| `explain` cost | 2 to 4 items, 25 words each with the lead | KB-014 |
| `explain` example | one paragraph of 120 words, or one fence of 25 lines | KB-014 |
| `examples` item | 80 words with the lead; 2 to 4 items in a group; one bare fence of 15 lines | KB-017 |
| `usecases` item | 60 words with the lead; 3 to 6 items | KB-018 |
| `selfcheck` | question 25 words, answer 60 words with a link to an element id | KB-016 |
| `wild` item | 25 words, 3 to 5 items | rubric |
| text of an `examples` or `usecases` item | no bare backtick: put a name in quotes, or escape it | write-tree test |
| any sentence | 25 words, 20 in a numbered step | kb-ste, KB profile |

When a condition does not fit, cut a clause that repeats another block. Never drop the condition.

## Where the text of a generated block lives

| Block or line | Source | Change it with |
|---|---|---|
| `relationships`: the note on this page | `docs/data/relations.json`, `note_a` when the page is `a`, `note_b` when it is `b` | an edit of that one note, then `make gen` |
| `fluency`: "Where it shows up" | `docs/data/learning-paths.json`, `notes`, this page, the theme, `fluency` | the same |
| a theme's tour line for this pattern | the same entry, `role` and `tour` | the same |
| "Runs as" on a theme | this page's `wild` block | an edit of `wild`, then `make gen` |

Change only the side that your page shows. Read the note on the other side too: when it states the
same wrong fact, change it in the same edit.

## Sources for a product fact

1. Search the web before you write or change a claim about a product, a library, a standard or a paper.
   Prefer the vendor's documentation, a release note, the standard itself or the source code.
2. Put the link and the date you read it in the fix log, for each fact you touched. A `wild` item cannot
   hold a link.
3. Write the version or the year when the fact depends on it: "since 4.3 (2026)".
4. **Remove what no source confirms** (the owner's rule). This covers a year, a number, a version, a product
   claim and a real-world example, also when the text was there before you. Do not keep it, soften it to
   "around 2015" or put a guess in its place. Keep the part of the sentence that a source does confirm.
   When a block would then be empty or under its minimum, such as `wild` with 2 items, search for another
   example that has a source. With none, report the block as a question for the owner.
   Arithmetic in an example you made up ("50 calls a second") is not such a fact: check that it adds up.
5. Never write a number, a default or a parameter name that the source does not show.
