# The five questions of the second reader

Give these to a reader who did not write the change. The reader edits nothing. It gets the changed elements,
the full page and the list of faults.

For each changed element, read it whole, then its neighbours, then each other place that states the same fact.

1. Is each sentence true in every case that the page describes? A fact about a product, an incident or a
   paper needs a web source.
2. Does the last sentence of the element agree with the first?
3. Does it agree with `explain`, `mitigation`, the figure, the examples, the use cases and the relation notes?
4. Did the change take away a condition, a consequence or a step that a reader needs?
5. Is it plain English that a non-native engineer reads once?

Then say for each fault of the list: gone, partly gone, or it stays.

**Then read the full page once, old text too,** as an engineer who must build from it. Ask the thirteen questions of
[faults.md](faults.md). A new reader finds faults that the list does not have: in the first two loops, 10 of the 11
faults that were left after the fix were in old text.

The reader reports only what makes someone build or decide the wrong thing, or two places that disagree, or a
missing condition. It gives the quote, the problem in one sentence and the smallest repair. A repair is a
suggestion: the writer checks it with the same questions, because a repair can bring a fault too.
