# Fixes on `regions`

The page had 8 faults at MEDIUM or above. Commits 93f1c63 and fe6e95b hold the full change.

## An invented certainty in a mapping cell (HIGH)

- **Fault:** the Google Cloud cell of "Stable cross-account zone identifier" said "not needed — zone
  names are already physical". Google's documentation calls a zone a logical abstraction.
- **Change:** "zone names are logical abstractions, not physical places".
- **Why this size:** the source settles that the old cell is false. It does not name a replacement
  product, so the cell names none.

## A vendor promise written as a fact (HIGH)

- **Fault:** `usecases` said "Zones share no power, cooling or network, so one datacenter event
  reaches one copy". `portability` on the same page says never to infer physical separation.
- **Change:** "Zones are **designed to** share no power, cooling or network, so one datacenter event
  **should** reach one copy", and the item now tells the reader to check that the zones are in separate
  buildings.
- **Other places changed:** the `choosing` row "To survive losing a datacenter" and one good example
  stated the same promise.

## A number with no reason (MEDIUM)

- **Fault:** "A budget near an hour a year already needs three zones". Two zones meet that figure.
- **Change:** "already needs more than one zone. Three zones in one region is the answer for most
  systems: they keep a quorum after one loss and need less spare capacity than two."
- **Why:** the advice was right and the reason was wrong. The fix keeps the advice.

## A third answer that the page did not know (MEDIUM)

- **Fault:** "You have two honest answers" for two regions that write one record. Databases that
  commit by consensus are a third.
- **Change:** "three honest answers", and the third with its price: cross-region latency on each commit.
- **Other places changed:** a cost bullet in `explain`, the active-active item in `capabilities`, and
  the Split-Brain relation note in `docs/data/relations.json`. The first fix missed the note.

## A cell that did a smaller job than its row (MEDIUM)

- **Fault:** the row is about racks. The open-source cell named a feature that separates hosts only.
- **Change:** the name stays and the cell says the limit: "which separates hosts, not racks".
