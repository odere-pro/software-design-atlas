# Check a fix after it is made

Two jobs for two agents that did not write the fix. Each edits nothing and reports a quote, the
problem and the severity, at MEDIUM or above only: **CRITICAL** a reader who follows the page does
something wrong; **HIGH** two blocks contradict, or a passage cannot be followed; **MEDIUM** true but vague,
left for the reader to infer, or a passage that must be read twice.

## Job 1: the diff

Give it the fault list, `git diff --word-diff` of the page and of `docs/data/relations.json`, and
the page as it is now.

1. **Each fault:** gone, partly gone, or still there? Look at each place that states the same fact.
2. **Each changed paragraph, read whole:** is each new statement true? Does it agree with the rest of
   the page? Does a split sentence still have its condition and its subject? Do the sums again, and
   search the web for each new fact about a real product, book, paper or person.
3. **Lost content:** did a condition, a cost, a number or a source go that a reader needs?

## Job 2: the cold read

Use another model than the writer. Give it the page only, `node scripts/kb.mjs get <id>`, and do not say that it was edited.

1. **Read each sentence once.** Report each one that you had to read twice, with the two meanings, or
   with the word, the state or the noun that is missing.
2. **Try each move in `applying` and the test in `overreach` on one real system.** Report a move that
   does not say how, and a test that does not give an answer.
3. **Look for the case in which a sentence is false.** Report the sentence with the case.
4. **Write down the page's own test in one line:** the closing test of `applying`, with its limit from
   `overreach`. Apply it to each item of `examples` and `usecases`, to the sketch and to each relation
   note. Report each one that gets another answer than the page gives it, or that does not say which case it is.
5. **Read each relation note and each `wild` item alone.** Report one that you cannot understand without the
   other page or the source, and a pushback that does not say what goes wrong.

The writer mends what holds and says why the rest is not a fault. Then job 1 runs again on the new
changes only.
