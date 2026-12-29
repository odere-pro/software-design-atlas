# The usual faults of a principle page, by block

Reviews of all 36 principle pages found 70 accuracy faults at MEDIUM or above. 27% sat in `applying`,
14% in `overreach`, the rest across every block. The same few kinds of fault come back. Use this
table twice: to understand a fault you were given, and to sweep the page after your fixes.

**One question finds most of them: "Is this true for every reader who meets this sentence, or only
under a condition that the page does not say?"** Then add the condition, in the fewest words.

| Block | The usual fault | Test it | The small fix |
|---|---|---|---|
| `description` | The quotation is not the author's wording, or the year belongs to another work | Open the source; compare word for word | Drop the quotation marks, or quote the real words |
| | The page narrows the source's principle and gives the source the credit | Read the source's own statement | State the source's rule, then say which part the page covers |
| `explain` | The worked example does not follow the rule that the page teaches | Walk the example with the rule in hand | Add the missing step or number |
| | An example credited to an author holds parts that the page invented | Read the source; mark each part as theirs or ours | "To extend the example, suppose …" |
| | The example's price or remedy is not needed for its goal | Ask for the cheapest thing that meets the goal | Name the reason, or use the cheaper remedy |
| `rationale` | An absolute claim: "cannot", "exactly when", "alone", "no", "always" | Find one case where it is false | Add the condition ("only when they share no pool") |
| | The cause is wrong although the advice is right | Explain the failure step by step | Replace the cause; keep the advice |
| `applying` | A step needs the result of a later step | Do the list in order | Reorder, or say it is a menu. Before you reorder, search `docs/` for the item ids (`<id>.md#applying-li-3`): they follow the position |
| | A cutoff ("3 or more") stated as a law here and as a team's choice elsewhere | Search the page for each number | Call it an example in every place |
| | Evidence that cannot show what the step claims (logs show calls, not fields read) | Ask what the tool records | Name evidence that exists |
| | A remedy that the page repeats and never explains ("a contract can bridge it") | Ask how it removes the harm, and when it cannot | One sentence: how, and the case where it fails |
| | A tool's safe mode presented as its default | Read the tool's docs for the default | "can require … once strict mode is on" |
| | A step that disagrees with the test in `overreach` or with the sketch | Apply the test to the page's own code | Make both say the same rule |
| `examples`, `usecases` | A good item that the page's own `overreach` forbids, or a bad item that is legal | Judge each item by the other blocks | Limit the item to the case where it holds |
| | The number of an example differs from the one in `explain` | Compare each figure | Copy the figure from `explain` |
| `sketch` | The "after" code changes behaviour: a lost return value, a lost receiver, a swallowed error | Run both versions with one input | Return the value; pass an arrow function |
| | The "after" code fails the page's own check | Apply the check line by line | Fix the code, not the check |
| | A guarantee that the language does not give (a type check that a spread or a cast avoids) | Write the counterexample and compile it | Limit the claim, or close the gap in the code |
| | The code copies, merges or splits, and does not say which of the page's own cases it shows | Find the rule in `applying` that decides; look for the fact it needs | One comment in the code, or one sentence above it, with that fact |
| | Raw input from outside has a strict type in the signature, and nothing checks it | Send a number where the type says `string` | Take `unknown`, or check each field at run time |
| `overreach` | The stopping test gives the wrong answer in a normal case | Apply it to a healthy system | Add the state in which the test is valid |
| | The exception is wider than the rule in `explain` | Read both sentences together | Limit the exception by cost of change |
| | The closing test names a question and no way to answer it ("ask which one is wrong") | Give it a real case: does it say what to do? | State the sign that decides each answer |
| | A committed level (an availability target) used as a forecast | Compare with the page's own outage | Use history. A commitment only says when the provider pays a credit |
| | The closing test skips the cheap step that `applying` tells the reader to try first | Read the test alone, then the list: does it start at the same step? | Put the first step of the list first in the test |
| | A fallback for the special case loses the safeguard of the main path ("without a quorum, choose one side by a fixed rule", and nothing stops the other side) | Take the safeguard of the main path and look for it in the fallback | Name the safeguard in the fallback: "and make the other side stop writing" |
| `wild` | More than 25 words; a retired tool with no status; a claim about a default that changed | `page_check.py`; the tool's current docs | Cut to name, year, one clause |
| | Half of a study's result | Read the abstract | Give both halves |
| | A pushback that says what the author thinks and not why the principle is then wrong | Cover the name: can the reader say what goes wrong? | "Dan North, 2022; it splits code that changes together". If the source gives only a maxim, put your reason in `overreach`, not in its mouth |
| | A general maxim used as the pushback, with "critics cite it" and no critic named | Ask who argued this, where and when | Search for "<principle> considered harmful", "problem with <principle>" and take a named, dated text |
| `relationships` | A note that claims more than the page, or prevents what the page only limits | Compare the note with the block that names the same page | Edit the record: [data-map.md](data-map.md) |
| | A note that needs the other page: "the three collaborators", "a session-plus-pricing hybrid" | Read the note alone, as a person who never opened the other page | Name the parts and what each one does |
| | A note that supports the reading that the page rejects (a split by job, where the page asks for a split by actor) | Apply the page's own test to the note | Give the reason that the page accepts, or keep to what the other page shows |

| | A design note claims that the design follows the principle, and the design never shows the fact that decides it (who asks for the change) | Search the design page for that fact | "A partial example, split by job and not by actor: X does …, Y does …. The design does not say who asks for changes." |
| the essence (frontmatter `description` and the lead) | "Every", "each" or "all", where `applying` names an exception | Read the exceptions of `applying` against the one line | "where most users want the same thing" |
| any block | A term of finance, release work or operations with no gloss: loaded salary, soak, drain, witness, game day | Ask whether a developer in the first job knows it | Use the plain words, or gloss it in five words where it comes first |

## The faults that a fix makes

- **Half a paragraph.** The start of an item changes and its last sentence still states the old
  fact. Read the whole item after the edit.
- **A split sentence loses its condition.** "X, unless Y" becomes two sentences and the first is
  now false. Keep the condition in the first sentence.
- **A narrowed claim leaves a gap.** The reader now knows what is not true and not what to do. Say
  what to do, and to which thing: "move the boundary" does not say whether the team or the code
  moves.
- **An extra example or number.** It is one more thing to be wrong. Add none that the fault does not
  need.
