# The usual faults of a pattern page, by block

The counts are the findings at MEDIUM or above in one read of all 255 pattern pages (2026-12).
Use the list in the sweep (step 5 of "Fix a page"): go through the page block by block and ask
the question on each row.

| Block | Accuracy faults | The question to ask |
|---|--:|---|
| `production` | 158 | Does each knob, signal and checklist item say what the setting really does, and under which condition? |
| `sketch` | 149 | Does the code hold when a call fails, comes late, comes twice or finds nothing? |
| `examples` | 125 | Does each item agree with `explain` and `tradeoffs`? Does its small sketch run? |
| `explain` | 96 | Do the numbers add up at each step, also after the last change the example makes? |
| `variations` | 91 | Does each form do what its line says, and is its limit named? |
| `tradeoffs` | 88 | Is each pro true without a condition? If not, is the condition there? |
| `relationships` | 53 | Does the note agree with the page after the fix? It lives in a data file. |
| `wild` | 42, and 108 on examples | Does the product do this today, under this name? Is the item 25 words or fewer? |
| `structure` | 68 on the diagram | Does the figure show the same steps, in the same order, as the prose and the sketch? |

## production

- **A setting that does something else.** A read timeout limits the gap between two reads, not the
  whole response. Look up each named parameter before you repeat what it does.
- **A signal with one cause named.** "A widening gap points at the proxy" is wrong when a slow
  client also widens it. Name the other common cause, or say "often".
- **A rule with no condition.** "Aging bounds the wait" holds only when there is spare capacity.
- **A checklist item that contradicts a knob** or a failure mode of the same page.
- **A knob that only defines the dial.** Give where to start, which way to turn it, and the sign that it is
  wrong. Give this for the product that a team runs today, not only for the one the page calls legacy.
- **A choice with no basis.** "Eager or lazy" needs the case for each.
- **A safeguard that the same fault stops.** A process that pauses sends no heartbeat and answers no probe,
  so two kinds of probe do not save it.

## sketch, and each fence in examples

- **The failure path.** The code handles success, and an exception leaves a lock held, a job lost or
  a promise that never settles.
- **The late or second call.** A late success closes an open breaker. Two workers claim one row.
- **The comment promises more than the code does.** Change the code or the comment, then test it.
- **A comment that tells the reader to do the wrong thing** in the branch it stands in.
- **A call that hangs.** A fallback in `catch` runs only when the call rejects. An outage often hangs, so
  the call needs a time limit.
- **Code that does not show the main claim of the page.** The sketch must show the point that
  `description` makes, not only the names of the parts.
- **State made for each call.** `new Breaker()` in the request handler never opens.
- **A limit with a way around it.** "Ask again at the refresh time" holds with a full list. With an empty
  list, or with every instance failed, each call asks again.
- **One error code stands for all failures.** A dead process refuses the connection. A dead host answers
  nothing, so the call waits for its timeout, and a retry on "refused" never runs.
- **A guarantee that needs a transaction, an ack or an index** which the sketch does not show.

## explain

- **The example stops too early.** Take its numbers one step further: after the fix it describes, does
  the backlog drain, does the quorum still hold? Write a small script when there is a rate or a queue.
- **"The only", "never", "always", "every".** Search for one case that breaks it. Then narrow the word.

- **"The same shape", "works the same way".** Compare it with what `usecases` and `variations` say about the
  same case.

## examples and usecases

- **An item with no scene.** "When families differ only in configuration, swap the registered examples"
  names no system. A reader cannot picture it. Name the system, the input and the result.
- **The code does not do what the text above it orders.** The text says "alert on every fallback boot" and
  the `catch` returns the file with no log.
- **A list of losses or limits that leaves out the silent one.** A JSON round trip turns a map into `{}` with
  no error. Run the call on one value of each type.
- **A number that does not fit the code below it.**

## variations, tradeoffs, usage

- **A form that is missing** though the sketch or an example uses it.
- **A pro that is a cost,** or a pro that needs a condition which only a con names.
- **An avoid item that gives the wrong alternative.**
- **A simpler form that loses something.** DNS in place of a registry client gives an address and no port.
  Ask what the full form returns and the simple one does not.

## structure

- **The figure leaves out the path that the prose calls the point of the pattern,** such as the retry,
  the relay or the failure branch.
- **One box for a thing that each instance has,** such as a local cache. The figure then says it is shared.
- **An arrow that does not say who calls whom.**
- **The step numbers of the figure and the prose differ.**
- **A flow that stops before its result,** such as a rollback with no instance that picks up the old value.
- **An edge with no label,** also in a class diagram.
- **The caption asks two questions,** states none, or answers one that the figure does not show.

## wild and other product facts

- **The best-known example is missing.** Ask which product a senior engineer names first.
- **A renamed, retired or merged product.** Check each name on the web, see
  [limits-and-sources.md](limits-and-sources.md#sources-for-a-product-fact).
- **More than 25 words.** 79 pages had one. Cut the second clause.

## Text the page does not own

One fault in five sits in a generated block: a relation note or a tour line. The usual note faults: it
does not mention the other page's subject; it repeats another note; it describes a different mechanism
than the pattern it links to; it says "here" or "this". See the map in
[limits-and-sources.md](limits-and-sources.md#where-the-text-of-a-generated-block-lives).

## English

A MEDIUM here is nearly always one of three things: a pronoun with no noun in the item ("every read
crosses it"), a term that only another page explains ("every fourth claim"), or a compound made up on
the spot ("bulk fold-over-everything"). `kb-ste` finds none of them.

One LOW costs a point too, and most of them are here: "with extra steps", "from day one", "crunch", "arms all
50", "the part worth arguing about". Replace each with the plain fact.

A word used in two senses is a fault of its own: "drain" for emptying a queue and for taking capacity,
"interface" for a class and for a service.
