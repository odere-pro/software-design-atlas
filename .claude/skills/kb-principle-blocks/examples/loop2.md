# The faults that a first fix leaves

Loop 2, 2026-12-23: `single-responsibility` and `make-illegal-states-unrepresentable`. The writers
removed 20 of 20 faults, and a cold read found 12 more to mend. Then two new readers and a checker still
confirmed 7. Not one of the 7 was in the first list of faults. Six have one cause: **the page was correct
block by block, and nobody held one block against another.**

| Left on the page | Why it is a fault | What finds it |
|---|---|---|
| Sketch: the shared subtraction becomes two copies | `applying` allows a copy only for two rules that look alike. The sketch did not say that these are two | The page's own test, applied to the sketch |
| Use case: "Describe it in one sentence without 'and' to find where it should split" | `overreach` says that several jobs for one actor need no split. The sentence test only starts the search | The same test, applied to the use case |
| Relation note: three classes "instead of one orchestrator that does all three jobs" | It shows a split by job. The page asks for a split by actor | The same test, applied to the note |
| Relation note: "Three collaborators each with a single responsibility is the principle in miniature" | It names no class and no responsibility | The note, read alone |
| Relation note: "a session-plus-pricing hybrid" | The label is clear only to a reader of the other page | The note, read alone |
| `wild`: "says the principle covers how code is organised, not the code's purpose" | It gives the opinion, and not what goes wrong for a team that follows the principle | "What goes wrong?" |
| Sketch: `parseOrder(raw: { reason?: string })` | A JSON body with `reason: 42` passes. The edge parser is the one place that must not trust a type | One bad value sent to the code |

A mend can make a fault too. One recheck asked for the names of three classes in a relation note. The new
names made the note show a split by job, which the page rejects. **After a mend, apply the page's own test
to the new sentence.**
