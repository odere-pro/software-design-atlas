# Usual faults of a capability page, by block

Read the row of each block that you change. The counts come from the review of all ten pages and
from the `regions` test: half of the accuracy faults were in `mapping` and `choosing`.

| Block | Usual fault | What removes it |
|---|---|---|
| `description` | A rule stated for every step of a ladder, or for every provider, when one step breaks it | Name the steps for which it is true |
| `explain` | A worked example that is true only under a condition the page leaves out | Put the condition in the sentence with the number |
| `capabilities` | "It is the cheapest", "it removes X", "the only one": a superlative with a counter-example | Delete the superlative, or name the cost that stays |
| `capabilities` | A product name | Move the name to `mapping`; keep the job here |
| `mapping` | A renamed or retired product; a preview shown as ready | Open the vendor's page today; write the current name and status |
| `mapping` | "No equivalent" where the vendor sells one | Search the vendor's documentation before you keep or write this cell |
| `mapping` | A product that does a smaller job than the row name says | Say the limit in the cell: "separates hosts, not racks" |
| `mapping` | One column compares unlike things: a library beside a managed service | Name the product at the same level, or say what the cell is |
| `mapping` | A row name with two jobs, and a cell that does one of them | Name a product for each job, or say which job the cell does |
| `mapping` | A cell says what a product is **not**, and stops | Name the product of the same cloud that does the job |
| `mapping` | A design where the row needs a project: "object storage plus a columnar format" | Name a project that people run |
| `choosing` | Two controls that cannot work together: sampling at the start, then keeping all errors at the end | Follow one item through both. State which control must be off |
| `choosing` | A number with no reason: "a budget of an hour a year needs three zones" | Check the vendor's service level; give the reason for the number |
| `choosing` | "You have two answers" when a current product gives a third | Add the third answer and its price |
| `choosing` | The Because cell promises what `portability` takes back | Put the condition in both places |
| `examples`, `usecases` | A vendor promise written as a certainty: "zones share no power" | "are designed to", plus the check that the reader must do |
| `usecases`, `examples` | A feature of one provider given as a feature of all | Name the provider that has it, and what the others do |
| `portability` | "On one cloud", "at least one provider": the reader cannot tell which | Name the provider, with a source |
| `portability` | A difference that the vendors have since removed | Check it on each provider's page, not on one |
| `relationships` | A note that repeats a claim you changed on the page | Change the record in `docs/data/relations.json` |

## Three patterns behind these faults

1. **An unqualified word.** Look for all, every, only, never, always, cheapest, no and any. Each one
   is false when a single product breaks it.
2. **Two blocks state one fact with different strength.** `portability` is usually the careful one.
   Bring the other blocks to its strength; do not weaken `portability`.
3. **The page was right when it was written.** Names, previews and limits of a cloud change each
   quarter. Your memory is as old as the page. Only a page opened today settles it.
