# The sweep: what the next reader reports

Walk the page once with these questions, block by block. Each one found a confirmed fault that an
earlier reader had missed or had filed as small. An answer of "no" is a candidate, not a fault: try to
refute it with the other blocks first.

## Promises and counts

1. **A promise about each one.** "Each lever has a price": does every tour step have one? Add the
   missing price in one clause, or write "some levers also have a price" and name them.
2. **A split.** "Two halves", "two gates", "three bottlenecks": does each thing on the page fit one of
   them? A third half, or a fourth cause in `decide`, breaks the split. Rename the odd one, or widen
   the split where it is first given.
3. **A definition that the page breaks.** If a gate is what blocks, a list that blocks nothing is not a
   gate. Check each later use of a word that the page defines.
   **A list of options** ("batch or online", "a classifier, a recommender, search"): does each one get its
   price or its measure? Look first at the lever that the page recommends most: nobody prices that one. Give one clause for each, or cut the list to the ones that have it.
4. **A name used once.** A label from a source must be tied to the page's own word, or go.

## Absolutes

5. Search for "every", "never", "nothing", "only", "always", "any", "cannot", "all", "until", "is not".
   For each one, name the case that breaks it. If you can, and another block mentions that case, it is
   a contradiction, not a style point.
6. **A cause with one cure.** "A repeated mistake is a missing guide": is there a second cause on the
   page?

## The blocks against each other

7. Walk each `decide` row through the figure. Does it arrive at the same lever, with the same condition?
8. Take the rule in `explain`. Does the figure ask the same question first? Does `tradespace` state an
   exception that the rule hides?
9. Take each cost in `explain`. Does another block call the same thing free, or say that nothing helps?
10. Does each branch of the figure end at an answer to the question in its caption?
    Does each decision node lead to two different ends? A node whose answers meet again decides nothing.
    **One case, one answer:** take each concrete case that the page names, such as a checkout hold, and
    follow it through `tradespace`, the figure, `decide` and the tour. Each block must send it to the same lever.
11. Does a `decide` row hold two symptoms and two answers? Say which answer goes with which symptom.
    Then open the step that the row names: does that step say anything about the row's symptom?
12. **A case study that the page cites.** Open it (`node scripts/kb.mjs get <id> --block <name>`) and read
    what it chose. In loop 2, two of three such claims were false: one study had no such step, and one
    had rejected the lever that the theme credited to it.

## The example

13. Redo each sum. Then ask: can all the numbers be true at the same time?
14. Does the last sentence decide from a number that the text calls unknown?
    When the goal has two halves, such as fewer losses with few refusals, does the test measure both?
    Can the test see what it is said to measure? A declined payment never shows whether it was good.

## Each tour step

    **What makes it end?** A claim that "expires on its own" needs a store with a time to live, or a next
    writer whose condition accepts an ended claim. Say which one.
15. Does it say an **action**, or only the problem that the lever answers?
    Compare the step with its member page, claim by claim, also when no fault names it. In loop 3 this
    found a false rule in two blocks that neither reader of the loop had reported.
16. What makes the claim false: a full queue, a shared dependency, a request in progress, a second
    writer, a region that is lost? Give the one that a reader will meet.
17. Does it promise more than its lever gives: a check that proves readiness and not correctness, a
    protocol that asks and does not enforce, weights that split requests and not users?
18. Does each product on the "Runs as" line do what the step says? If not, see the last section of
    [sources-of-text.md](sources-of-text.md). When the products are right for the member page and only some fit
    this theme, give each kind of product its job in one sentence of the step. "The others do something
    else" does not help: three pairs of readers filed it.

## Names and dates

19. A measure, a book, a protocol or a product named in the page's own prose: is it still called that?
    One web search for each. A renamed measure takes its present name and the year of the change.
20. **The simpler option of today.** For each tour step and `decide` row: does a language feature, a managed
    service or a pretrained model now do this with no pattern? Named arguments replace many builders. If
    the page does not say so, name the option first and the pattern for the rest.

## Words that stop a reader

21. **A word of the site.** "Band", "member", "stage": a reader knows only what the
    page shows. Say "domain-driven design patterns", or "no pattern on this page covers it".
22. **A word of another page.** A case study's own term, such as "judge" for the one process that decides
    each bid, needs its meaning in the same sentence, or a plain word in its place.
23. **An idiom or a picture.** "Earns its keep", "where the seams are", "a wall everybody nods at": write
    what it means. Look first at the `siblings` lines and at the last sentence of each tour step.
24. **The scope in `siblings`.** Take each line that says where this page starts or stops. Does an example
    or a case study on the page fall outside it?
