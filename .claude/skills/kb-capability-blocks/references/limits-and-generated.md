# Size limits, and where generated text comes from

## Limits

`node scripts/kb.mjs validate <id>` checks these. A split sentence often adds words, so check the
item before you add a condition.

| Block | Limit |
|---|---|
| `description` | One paragraph, 80 words |
| `explain` paragraph | 60 to 180 words, no bold label |
| `explain` costs list | 2 to 4 bullets, 25 words each with the bold lead |
| `explain` example | 120 words |
| `examples` | 2 to 4 good and 2 to 4 bad items, 80 words each with the lead |
| `usecases` | 3 to 6 items, 60 words each with the lead |
| `mapping` | Exactly five columns |
| Any sentence outside a table | 25 words, by `node .claude/skills/kb-ste/ste.mjs <id> --profile kb` |

The page may grow by 10% in words. `fix_page.py check` measures it.

A bold lead that ends with ` — ` or a colon counts in the first sentence of its item. When an item
opens too long, make the first sentence short and move the rest into a second one.

## Row and item ids are positions

`mapping-row-10` is the tenth row. Records in `docs/data/relations.json` cite rows by this id, in
`maps_a` or `maps_b`, with the row name in `maps_label_a`. So:

- **Do not insert, move or delete a row in the middle.** Add a new row at the end.
- If you rename the Capability cell of a row, change `maps_label_a` in the records that cite it.

## Generated text

| What you see on the page | Where to change it |
|---|---|
| The `relationships` block, between its two comment marks | The record in `docs/data/relations.json`. If the page is `a`, change `note_a`; if it is `b`, change `note_b` |
| The other page's side of the same relation | The other note of that record. Change it only if it states the same false fact |

Then run `make gen`. Never edit between the marks. `make gen` must change only your page and, when
you changed the other note, the page at the other end.

The frontmatter `description` and the sentence under the page title are not generated. They often
state the same fact as the `description` block, so look there too. Never change `solves`.
