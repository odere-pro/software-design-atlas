# Limits and the data map of a comparison page

## Size limits

A fix adds words, and five of six pages broke a limit in the first round. The `check` command of
[comparison.py](../scripts/comparison.py) prints the room that is left.

| Block | Limit | Writer |
|---|---|---|
| `description` | one paragraph, 80 words | by hand |
| `explain` paragraph | 60 to 180 words, no bold label at the start | `kb.mjs explain --text` |
| `explain` costs | 2 to 4 items, 25 words each with the lead | `kb.mjs explain --costs` |
| `explain` example | 120 words | `kb.mjs explain --example` |
| `examples` | 2 to 4 good and 2 to 4 bad items, 80 words each with the lead | `kb.mjs examples` |
| `usecases` | 3 to 6 items, 60 words each with the lead | `kb.mjs usecases` |
| `contenders` | 4 to 7 items, 2 to 8 short sentences each | by hand |
| `matrix` | 6 to 11 rows; a cell is a fact and its consequence, about 25 words at most | by hand |
| `choosing` | 5 to 8 paragraphs | by hand |
| any sentence | 25 words | |
| the page | 10% growth in words for a fix | |

The English checker does not know every brand: it rejects "IBM", "OSI", "HCP", "CDK",
"CUE", "DSQL", "ECS", "GKE", "AKS", "VPC", "TCP", "MB" and "GB" as undefined. A code span passes in
`contenders`, and never in `examples` or `usecases`. Write the
full name once with the short form after it, or use a name that the reader knows ("Red Hat").

When a block is full, cut a repeat before you cut a condition. The `explain` paragraph often
repeats what `contenders` says about one product: keep it in `contenders`.

The two writers replace the whole block. Dump it first with `kb.mjs get <id> --block examples --json`, change the
one item, and hand all of them back. A dump without `--json` has no links: copy from the page file. An edit by hand in the page file is also correct for a small
change; run `kb.mjs validate <id>` after it. Write no code span in `examples` or
`usecases`: the writer drops it, and a gate then fails because the block does not survive its own dump.

## Where a fact can stand

One fact about one product can stand in all of these. Change them together.

1. The front matter: `description` and `aliases`. Never change `solves`.
2. The line under the title, and the `description` block.
3. `explain`: the paragraph, the costs, the example.
4. The card in `contenders`.
5. Each matrix cell of the product, also in a row that looks unrelated ("Governance to weigh").
6. The paragraph in `choosing`.
7. `examples` and `usecases`: they repeat the facts of the blocks above by design.
8. The relation notes: this page's side and the other page's side.

## Generated text

| Text on the page | Its source | After an edit |
|---|---|---|
| The search data of the page | `aliases` in the front matter | `make gen` |
| "How it relates" | `docs/data/relations.json`, `note_a` or `note_b` of the record | `make gen` |
| The matrix row that an edge pins (`maps_a`, `maps_label_a`) | the first cell of that row | if you rename the criterion, change `maps_label_*` too |
| "Runs as" on a theme tour | `docs/data/products.json` and the capability page | do not change it from here |

A fact that another page also states, such as the capability page, is that page's own fix. Write
it in the report.
