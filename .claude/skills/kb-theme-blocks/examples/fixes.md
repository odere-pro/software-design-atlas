# Fixes that worked on theme pages

Each one is real: the fault, the change, and why that change and not a larger one. The page is
`architecture-styles` unless the entry names another.

## A tour step with no condition

- **Fault.** The event-driven step said a stopped consumer "delays no producer". A channel that fills
  up blocks the producer or drops events. A second step on the same page already said so.
- **Where.** `learning-paths.json`, the `tour` text of the member's note for this theme.
- **Change.** "delays no producer" became "delays no producer **while the channel has room**".
- **Why.** Five words make it true for each product on the "Runs as" line. No product is named.

## A tour step that is true for one product and false for another

- **Fault.** "with the route declared inside the endpoint": false for a framework that takes the route
  from the folder path, and that framework is on the "Runs as" line.
- **Change.** "and the route lives with the endpoint, not in a central table".
- **Why.** The point for this theme is that the route is not in a central table. The new words keep
  the point and hold for each product.

## One fact in two places

- **Fault.** The big-data step said to process chunks "where they sit". The products named there read
  the chunks over the network.
- **Change.** "in parallel", in the tour text **and** in the `decide` row, which said "process each
  locally in parallel".
- **Why.** A fix of the step alone leaves the row with the old claim.

## An absolute that another block denies

- **Fault, HIGH.** `tradespace`: "Every style past the simplest pays on each" of four axes. `decide` said
  that four styles stay inside one deployable, so they pay on no network axis.
- **Change.** "Every **distributed** style pays on each, planned or not; the four that stay inside one
  deployable pay only on complexity."
- **Why.** The sentence now uses the group that `decide` already names. A new group would need a new
  explanation.

## An example that hides a cost its numbers show

- **Fault.** 2,000 jobs of 30 s with one worker, and the only cost named was a duplicate message.
- **Change.** One sentence: "One worker carries about 17 hours of work a day, so invoices wait at busy
  hours." The long sentence next to it was split.
- **Why.** 2,000 × 30 s = 60,000 s = 16.7 h comes from the numbers on the page. No new number.

## A source credited with a rule it does not state

- **Fault.** A list of three qualities was credited to a book that gives two of them.
- **Change.** The third word was cut.
- **Why.** The page gave no reason for it, so nothing is lost. A new reason would need a source.

## A check that promises more than it can see (`continuous-delivery`)

- **Fault.** "An endpoint that checks the dependencies the service really needs turns a bad release into a
  stalled rollout." A release that starts and then fails 20% of requests passes that check, and the
  page's own example has that release. A shared dependency that goes down marks each instance unready.
- **Change.** The step now says that the check stalls "a release that cannot start", that a shared
  dependency belongs in it "only if no request works without it", and that a release that fails some
  requests is a job for a canary.
- **Why.** The step sends the reader to the next lever for the case that this lever misses. The first
  draft contradicted the member page; a search of that page found it.

## A channel described as a boundary (`harness-engineering`)

- **Fault, HIGH.** "The mediated file and permission surface is where the sandbox boundary is drawn." The
  agent runs with the user's rights and can open a file without asking.
- **Change.** "It is a channel, not a boundary: the agent can open files directly, with your rights.
  Enforce the boundary with a process sandbox."
- **Why.** A later step names the real lever, so the step points to it and promises nothing.

## A figure that skips a condition of the prose (`continuous-delivery`)

- **Fault.** The branch "needs real traffic" went straight to a canary. `explain` picks a canary only when
  you can split traffic by weight and compare metrics. The branch "not compatible" ended with no
  release strategy, and the caption asks for one.
- **Change.** One node, "Can you split traffic by weight and compare metrics?", and one edge from "serve
  both versions" back into the choice. Nine nodes in all.
- **Why.** Each branch now ends at an answer to the caption's question.

## A promise of a price for each lever (`harness-engineering`)

- **Fault.** "Each lever has a price", then prices for three of the levers that the paragraph covers.
- **Change.** One clause for each missing price, and the promise narrowed to the levers of that axis. A
  sentence that repeated the two before it was cut to pay for the words.

## A "Runs as" line whose names do not all fit: give each its job (`harness-engineering`)

- **Fault.** Three of four names on the line score trained models, and the step is about an agent.
- **First change, which failed.** A sentence that said which name fits and which do not. The next two
  readers both filed it: the page now said itself that most of its examples do not fit.
- **Second change.** The step says what it needs: "run the whole agent on a fixed set of tasks, more than
  once, and score it". The names were reported for the member page. The next two readers filed the line again.
- **Third change, which held.** Each kind of product got a job in the step: one runs the suite, one scores the
  judging check against labels from reviewers, one compares two versions live when there are many users.
  Neither of the last two readers filed it here. One filed the same line as LOW on another theme.
- **Limit.** Do this only when the job is real. A source must support what the product does.

## A test that sends every reader to the costly lever (`dealing-with-contention`)

- **Fault, HIGH.** "When exclusivity must outlive a single transaction or be seen by more than one server",
  take a distributed lock. A row lock in a shared database is already seen by each server that uses it,
  so this sent every service with two servers to a lease.
- **Where.** The line under the title, `explain`, `tradespace`, the figure's first
  question, the tour step, the `decide` row, and the member page, which was reported.
- **Change.** "Must the claim outlive the transaction or guard work outside this database?"
- **Why.** The new test names the two things that a row lock cannot do. The number of servers is not
  one of them.

## A case study credited with a lever that it rejects (`dealing-with-contention`)

- **Fault.** The page cited one case study for a seat hold and another for a lock on a hot row. The first
  puts the hold out of scope. The second rejects that lock.
- **Change.** The sentence now says what each study does.
- **Why.** Nobody had reported it. The writer found it when it opened the studies. The first draft kept
  the study's own word, "judge", and both next readers stopped at it: "one process takes each auction's
  bids in order" replaced it.

## One sequence for three cases (`event-storming`)

- **Fault.** `explain` listed the passes of a session as one row of steps. The figure gives some of them
  to one scale of session only.
- **Change.** "After the events, any session can add actors. A process session adds commands and policies.
  A design-level session adds aggregates."
- **Why.** Each step now stands beside the scale that has it, and `explain` agrees with the figure.

## A method credited to the wrong source (`ml-system-design`)

- **Fault, HIGH.** The page credited its phases and their minutes to a book. Published notes on the
  book list seven other steps and no minutes. An interview-prep site has the same phases with the same minutes.
- **Change.** "The phases and times below come from Hello Interview, an interview-prep site."
- **Why.** The writer opened the site and compared the numbers. The new name has its meaning beside it.

## A fault that only the member page shows (`ml-system-design`)

- **Fault.** "Compute each feature as of the label time", in `tradespace` and in a `decide` row. The label is
  known after the prediction, so this puts later data into the training set.
- **Change.** "As of prediction time", in both places.
- **Why.** Neither reader of the loop reported it. The writer found it when it compared the step with its
  member page.

## A pattern where the language has the answer (`object-creation`)

- **Fault.** A row sent "a constructor takes a dozen arguments" straight to a builder. Many languages have
  named and default arguments, and the page never said so.
- **Change.** "Use named and default arguments if the language has them, else build in named steps." The
  example in `explain` has the same condition.
- **Why.** The simple option comes first, and the pattern keeps the cases that are left.
