# Real fixes on hazard pages

Each has the fault, the change and the reason. Read one or two before a first fix.

## 1. A fix that made a new fault: `starvation`, fair queueing (HIGH)

**Fault.** The item said that fair scheduling "serves in arrival order, so no policy can prefer anyone and
starvation is removed by construction". The `causes` block names first-come admission as a cause:
one noisy client takes the pool. So arrival order cannot remove the hazard.

**First fix.** The start of the item was split in two: a fair lock serves in arrival order; fair scheduling takes turns
across callers. The last sentence stayed: "Under overload every class waits instead of one, because
order is bounded, not delay."

**New fault.** That sentence is true of arrival order. It is false of fair scheduling, which the same item now
describes. Two new readers and a checker called it HIGH.

**Repair.** "Under overload, arrival order makes every waiter wait instead of one: order is bounded, not
delay. Fair scheduling makes only the class over its share wait."

**Reason for the rule.** The first writer read only the sentence it changed. Step 7 of the fix is there for this.

## 2. A bound with no condition, in three places: `starvation`, aging (MEDIUM)

**Fault.** `explain` said that aging and a reserved share "both bound the wait". The worked example ran at 105
jobs a second against a capacity of 100, where no wait is bounded.

**Change.** `explain` got one sentence: "Aging needs total demand to fit capacity, and a reserve must cover its
class's arrival rate." The `mitigation` item got "while total demand fits capacity" after its claim. The example
now says that a tie goes to the older job, and that the 20 s grows too until capacity is added.

**Reason for the rule.** The condition is short, and it stands in each place that makes the promise.

## 3. A relation note that kept the old claim: `starvation` and `deadlock`

**Fault.** The page was corrected to say that a partial deadlock stops only some threads. The relation note
still said "Under deadlock nobody progresses".

**Change.** In `docs/data/relations.json`: "Under deadlock the threads in the cycle never progress; under
starvation the system progresses fine while one victim never does". Then `make gen`.

**Reason for the rule.** The note is not in the page file, so a search of the page file does not find it.
`hazard_page.py find` searches both.

## 4. Two rules for one choice, and a sign that proves too much: `spaghetti-code`, cycles (MEDIUM)

**Fault.** "The cycle you cannot remove marks the module holding two concerns, so split that one first." Two modules with
one job each can also call each other. And three sentences later the same block gave another rule for the first module.

**Change.** One rule for the start: "Among the modules you already have to edit, start with the one in the most cycles. On a
tie, take the one that changes most." Then the cure by cause: split only a module that mixes two concerns; else let
the lower module declare an interface, or move the shared part out. The relation note of `single-responsibility`
said that a split removes the cycles in general, so it changed too.

**Reason for the rule.** The start rule also agrees with `explain` and a good example, which both say to
work only on code that you already edit. The writer looked for them before it wrote.

## 5. A promise in four places: `golden-hammer`, the port (MEDIUM)

**Fault.** "Replacing it later is one adapter rather than a rewrite." A port hides the interface of the tool, not its
behaviour or its data.

**Change.** "A later swap changes one adapter instead of every call", in `mitigation`, a good example, a use case and both sides of the
relation note with `hexagonal`. The condition (ordering, transactions, stored data) stands in the first three. The note is one
clause, so it only has the narrower claim.

**Reason for the rule.** The new claim compares two things that the reader can count, and needs no defence.

## 6. A cure that causes another hazard: `extraneous-fetching`, related objects (MEDIUM)

**Fault.** "Load related objects only when the operation reads them, rather than joining them on every load." Read literally, that
is lazy loading. On a list it runs one more query for each row, which is the N+1 Query hazard.

**Change.** The move now depends on the shape: join a single related object, and fetch a collection of children in one second
query for all the parents. Then the warning: "Do not leave a list to lazy loading", with a link to the hazard page.

**Reason for the rule.** Do each move word for word on the example of the page, here a list of twenty rows, and count the queries.

## 7. A cure that stops one step early: `extraneous-fetching`, the Backend-for-Frontend (MEDIUM)

**Fault.** "A Backend-for-Frontend returns only the fields its client shows." It trims the answer to the client. The
store still reads every field, and the page measures the hazard at the store.

**Change.** "But that alone leaves the read from the store as wide as before. Narrow the query behind it to the same fields."

**Reason for the rule.** Put the page's own measure (here, bytes read from the store) on each move, before and after it.

## 8. A trigger that can never fire: `busy-front-end`, scaling the workers (HIGH)

**Fault.** The queue was capped at "the longest acceptable wait times the drain rate". The next sentence added workers "when depth
divided by the drain rate exceeds that wait". The cap stops the depth before that point, so the rule never adds a worker.

**Change.** "Add workers before the queue reaches that cap, for example when depth passes half of it", and earlier when
workers start slowly. A good example repeated the old rule, so it changed too.

**Reason for the rule.** Put the page's own numbers in: a cap of 100 jobs at 4 a second is a wait of 25 s, and the trigger needed more than 25 s.

## 9. A burst that never ends: `busy-front-end`, the worked example (MEDIUM)

**Fault.** Three uploads a second arrived and the workers finished exactly three. After a burst, 30 jobs waited, "and the last one finishes
about 10 s late". With no spare capacity that backlog stays for ever.

**Change.** The workers now finish 4 a second. The example says how many jobs wait and when the backlog is gone, and `mitigation`
says that workers need more capacity than the normal load.

**Reason for the rule.** After each burst in an example, work out the time until the system is normal again.
