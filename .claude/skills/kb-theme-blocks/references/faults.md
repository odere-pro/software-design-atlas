# The usual faults of a theme page, by block

Counted over the first read of all 51 theme pages (188 accuracy faults at MEDIUM or above) and the
fix loops since. Use it to recognise the fault you were given and to find its second half: a theme
states most facts in two or three blocks.

| Block | Share | The usual fault | What removes it |
|---|--:|---|---|
| `tour` | 43% | The step gives the mechanism with no limit: "makes every read overlap", "keeps users from noticing" | Add the condition in one clause, or narrow the verb |
| | | The step says something `tradespace` or `decide` denies | Make the step agree with the block that argues the cost |
| | | The step is true for one product on its "Runs as" line and false for another | Name the condition, not the product |
| | | The step tells what the pattern is in general, and gets a detail wrong | Say only what it does for this question |
| `explain` | 20% | The rule has an exception that another block states | Put the exception beside the rule |
| | | The example's numbers cannot hold together | Redo the sum from the first number; change the fewest numbers |
| | | The example decides from a number that the text calls unknown | Say that the number must be measured first |
| `tradespace` | 19% | "Each lever has a price", then some levers have none | Give the missing price in one clause, or narrow the promise |
| | | An absolute: "nothing", "every", "never", "only", "for free" | Name the one case, or change the word |
| | | A credit for a term that the page does not use | Tie the term to the page's own word |
| `decide` | 10% | The row sends a symptom to the wrong lever, or to a lever with a condition that the row hides | Correct the "Reach for" cell, or put the condition in the first cell |
| | | A tour step has no row | Add one row, up to 12 rows in all. With more, merge two rows or report it |
| `description` | 4% | A list of levers reads as complete and is not | Add the missing names, or say "such as" |
| figure | | A branch skips a condition that the prose requires; a node shows what no block says | Change one label or add one edge. Keep 9 nodes at most |

## Four patterns that cause most of them

1. **An absolute word.** Search the page for "every", "never", "nothing", "only", "always", "any",
   "cannot" and "free" near the fault. Each one is a claim about all cases.
2. **A benefit that hides its condition.** "A clean rollback" holds only while both versions read the
   same data. Put the condition in the same sentence.
3. **Two blocks that argue the same cost.** `tradespace` owns the cost. The other block must agree with
   it in fewer words.
4. **A guarantee given to a channel.** A protocol, a header or a prompt asks; a sandbox, a lock or a
   database constraint enforces. Say which one it is.

## Faults that a fix made

In the last two rounds, 12 given faults went and the fixes made six new ones at MEDIUM. The second reader found
four of them before the page was scored, so do not skip that step. The causes seen so far:

- **Half of an item changed.** The first sentence was corrected and the last one still said the old
  thing. Read the whole paragraph or item again after the edit.
- **A block passed its size limit** after the added condition. Cut words elsewhere in the same block.
- **One place changed of three.** The tour line or the relation note kept the old claim.
- **A new absolute replaced the old one.** "Never" became "always". An added rule is one too: "use
  serializable isolation" for a rule that reads other rows left out locking those rows, a lever of the page.
- **A borrowed word.** A corrected claim about a case study brought in that page's own term with no
  meaning beside it. Both next readers filed it, and the check of the change had missed it.
- **A rule rewritten to agree with the figure lost one of its reasons.** "One clean switch" stayed and "a
  rollback you can trust" went, so a team that needs a fast rollback was sent elsewhere. List the reasons in
  the old sentence before you rewrite it, and find each one in the new text and in the figure node.
- **A case added to the prose has no exit in the figure.** The sweep added "a rule that also reads other
  rows", and the figure sent that case to the wrong lever. Say that the case is outside this page's
  levers, or give it an edge.
- **A condition that lets in one case too many.** "Accept a seat that is free or past its end time" also
  matches a sold seat that keeps its old end time. A reader copies such a sentence into code, so test it
  against each state that the row can have.
- **A cut for size took the purpose with it.** "Approve a small random sample" stayed and "to check the
  limit" went. After each cut, ask what the sentence is now for.
- **A new example that breaks a sentence further on.** The old example used one row and the new one used
  four, and the next paragraph still said "one row". Search the page for what the old example held.
