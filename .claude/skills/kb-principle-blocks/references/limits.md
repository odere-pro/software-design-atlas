# Size limits and English

[page_check.py](../scripts/page_check.py) with a page id checks each limit below and
prints the number, the limit and the full text of each long sentence.

| Block | Limit | Rule |
|---|---|---|
| `description` | one paragraph, 80 words | KB-015 |
| `explain` paragraph | 60 to 180 words, no bold label | KB-014 |
| `explain` costs list | 2 to 4 items, 25 words each with the lead | KB-014 |
| `explain` example | 120 words, or one fence of 25 lines | KB-014 |
| `examples` item | 80 words with the lead, 2 to 4 items a side | KB-017 |
| `usecases` item | 60 words with the lead, 3 to 6 items | KB-018 |
| `wild` item | 25 words with the name | the block's own rule |
| `selfcheck` | 3 questions of 25 words, answers of 60 | KB-016 |
| the page | at most 5% more words than before | the smallest change |

`explain` and the examples are often full to the last word. **Before you add a condition there, find
the words to cut in the same paragraph.** Cut a repeat first, never a condition, a cost or a number.

The page limit of 5% counts from the commit before the round, with every mend of that round in it. When
a fix needs words and the page is full, cut in the same block first. Then cut a sentence that repeats
another block. Leave the words of blocks that have no fault and no repeat.

## Sentences

- **At most 25 words.** One idea in each sentence.
- **In a list item, the bold lead counts as part of the first sentence.** Keep the first sentence
  short: a lead of 9 words leaves 16. The linked name of a `wild` item counts too.
- **A full stop before a digit does not end a sentence** for the checker. Start the next sentence
  with a word.
- **Split at the second idea,** at "and", "which", "so", "because" or a semicolon. Start the new
  sentence with its subject, not with "This" when two things could be meant.
- **Keep "if", "only", "unless" and "until" with the claim that they limit.**
- **The checker reads the `{#id}` at the end of a `wild` item as a word,** so aim for 22 words there. An id that holds "vs" fails.
  Search `docs/` for the id before you change it: another page can cite it.
- **A title that the checker refuses** (a contraction, "vs", an acronym) is not rewritten. Name the
  item by its author and subject, "Hillel Wayne on illegal and unwanted states", and keep the link.
- **No inline code in `examples`, `usecases` or `wild`.** The writer drops the backticks, and a test in the full gate then
  fails. After an edit by hand, dump the block with `kb.mjs get <id> --block examples --json`, write it back with
  `kb.mjs examples`, and look at `git diff`.
- **Text after a nested list joins the item's first line** when a reader gets the page through `kb.mjs`. End the
  item with the nested list, and put the rest in an item of its own.
- No contraction, no "e.g.", "i.e.", "etc." or "vs.". Write an abbreviation in full at its first
  use, with the short form in brackets.
- `should`, `may`, `might`, `would` and `could` are printed for you to decide. Keep one only where
  the doubt is real. A `look` line for such a word does not fail the page. When you change one, keep the strength: "can" for
  a possibility, an imperative for advice, never "must" for something that is only wise.
- **A `wild` item has room for one fact and its tie to the principle.** Cut the description of the tool or the study
  first, never the tie, the year or the half of a result that disagrees.

## Sentences that a reader must read twice

After the first test of this skill, four of the six faults that were left were of this kind. Ask five questions of each
sentence, and of each paragraph once:

1. **What do "it", "this", "that" and "one" point to?** If two nouns fit, write the noun.
2. **Is the state named?** "A spare that keeps receiving requests is a source of errors" is true only
   of a spare that has **failed**. Write the state.
3. **Can the words be joined in two ways?** "Enough at each boundary that common changes rarely
   crossed" reads first as "enough that". Put the condition first: "Where common changes rarely
   crossed a boundary, a contract was enough."
4. **Does an everyday word carry a technical sense?** "Independent failures multiply" reads as "there
   are more failures". Write "the probabilities of independent failures are multiplied".
5. **Does each sentence follow from the one before it?** A paragraph that jumps from one error to
   another needs a new paragraph or a link word. "The opposite error" needs the first error in the
   sentence just before it.

## Words that readers report

A reader whose first language is not English must understand each sentence at the first read.

- **No figure of speech.** Replace it with the plain fact: "quietly diverge" is "become different
  with no error"; "buys capacity" is "adds capacity"; "a cure" is "solves the problem".
- **No sentence that is only clever.** If a sentence states nothing new after you remove the figure
  of speech, delete it.
- **Explain a term at its first use** in five words or fewer, or link its page.
- **List the jobs behind a group label.** "Edge handling" is "routing, authentication and rate limits". A reader
  who does not know the label cannot tell if the case is theirs.
- **Say who does it.** "It is settled" hides the person who must act.
