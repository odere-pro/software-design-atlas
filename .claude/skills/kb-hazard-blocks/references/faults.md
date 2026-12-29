# The usual faults of a hazard page

From a review of all 45 hazard pages in November 2026: 114 accuracy faults at MEDIUM and 8 at HIGH, and no
page without one. More than a third are in `mitigation`. Most are one of two sorts: a claim
that is true only under a condition the page leaves out, or two places that disagree.

## Thirteen questions to ask of any page

Ask each one of the page as it stands, and write one line for each answer: what you compared, and what you
found. Each question has caught a real fault. Blind readers rate these at MEDIUM or above, also when
they look small to the writer.

1. **When does this move fail?** For each move in `mitigation`, name the case where it does not work.
   If a reader can be in that case, the condition belongs in the same sentence. Aging bounds
   a wait only while total demand fits capacity. Ask also which neighbour hazard the cure can cause, and name it:
   "load related objects only when needed" turns a list into one query for each row.
2. **Does each cause have a move?** Go through the `causes` list and the figure. A cause that no
   move answers is a gap: add half a sentence that does, or say that the page has no move for it.
   Then go the other way: a move must answer a cause that the page names.
3. **Is there one order, and one place to start?** `explain`, `mitigation` and the examples often
   each give a rule for the first step. They must give the same one, or say which rule wins when.
4. **Does the page hold itself to its own rule?** The worked example and the good examples must
   follow the rule in `mitigation`: the same check, the same length of a stage, the same cap. A good example that
   leaves out a step that `mitigation` asks for is a fault: "a one-week trial confirms it" on a page that wants a
   written pass criterion first. So is one that does the work where the rule says to skip it. When the rule
   is to say or write something in one line, let one example show that line.
5. **Is each absolute true?** "The only fix", "no cycle can form", "removes it by construction",
   "every call fails", "invisible without load". Look for the counter-case first on this page: the
   bad examples and the use cases often hold it.
6. **Does each test tell this hazard from its neighbour?** A sentence that says "if you see X, you have
   this" fails when a slow query, a normal peak or a partial deadlock also shows X. Write "points
   to", and name what to rule out.
7. **Do the sums add up?** Work out each number again, in `explain`, the examples and the use
   cases. Check that the harm follows from the numbers: if 40 of 100 connections are free, no caller
   queues. Run the fixed example in your head as a system: "the last 20 orders" needs a sort, and an index for the
   sort, or the store still reads every row. Check how many land, how long the stages take in all, and what the rate is after the fix. A
   measure and its stop rule must count the same thing: files per change does not tell when a change touches
   one module per tier. Can each trigger fire? A queue capped at "longest wait times drain rate" never gets deep
   enough for "add workers when the wait is longer than that". Does the system recover after the burst? Workers that
   drain exactly the normal load keep the backlog for ever. Does a limit leave spare capacity?
8. **Does the lead cover its list?** A lead such as "always the same three parts" or "all of these
   are necessary" must be true of each item under it. The same is true of a figure caption.
9. **Does the mechanism act where the page says it does?** A breaker stops new calls; it does not
   free a slot that is in use. A lock service issues a token; the store must reject the old one. A
   lease that is shorter than the slow case lets a second worker in. A check named as the guard of a rule must
   cover the whole rule: a check that stops storage from using the rules tier does not hold a direction between
   three tiers. A move that makes the output smaller does not make the work smaller: a layer that trims a
   response still reads the full record from the store. When a move splits a resource, ask what the parts still
   share: two connection pools still use one database. A move that fences the bad part does not repair it: say
   what happens behind the fence.
10. **Is the move of the right sort for the thing?** An interface isolates a library, not an
    architecture style. A type stops a swap only where the compiler compares types by name.

11. **Does each relation note say how?** Read each note under "How it relates" as a claim. A "Mitigated by" note must
    name the cause that the other page removes, and it must be able to remove it. A plug-in core does not stop a
    team from writing every plug-in with the same tool. If the page has no such effect, narrow the note to the
    effect it has.
12. **Can a reader who takes each word literally follow it?** List each figure of speech on the page: "turning on teams",
    "dead underneath", "the reflex owns them". Replace each one that carries a rule, a test or a cause: say when a
    platform is dead (its vendor stopped support, nobody can build it). A checker calls these MEDIUM.
    Read your own new sentences the same way, and say a sum as a sum: not "caps that fit the capacity together" but "add up the
    caps; if the sum is more than the capacity, the queue returns".
13. **Does each named tool do that job today?** Open the current documentation of every tool in `mitigation`. A check can move to
    another package in a new version: since version 3, Packwerk alone does not check the public entrance of a package.

## By block

| Block | Usual fault | What to do |
|---|---|---|
| intro, `description` | A sign that other hazards also show, given as the defining trait | Say what makes it this hazard |
| `explain` | A bound or a fix with no condition; an example that breaks the page's own rule; a sum that does not add up | Put the condition in; work out the sum again; make the example follow `mitigation` |
| `causes` | A lead or a caption stronger than the list; an opinion drawn as a fact in a figure label; a "cause" that is a failed fix | "Usually"; "seems easier"; move it or name it |
| `cost` | A partial loss called total; a cost that holds only in one case; a repair called impossible that `mitigation` prescribes | Name the case |
| `mitigation` | Questions 1 to 6, 9 and 10 | Narrow first, then add the condition |
| `examples`, `usecases` | The same claim in a harder or a softer form than `mitigation` | Make both say the same |
| `wild` | Over 25 words; no year; the worked example tells the same incident with other details | Trim; take the detail from the source |
| relation notes | A note that says what the page no longer says; a "mitigated by" note that tells a cause, not how the page helps | Change the record in `docs/data/relations.json` |

## Faults that a fix makes

- **The last sentence of the item stays as it was** and now denies the new start. Seen on
  `starvation`, as a HIGH.
- **The condition goes into one place** and the other places keep the bare claim.
- **A claim becomes narrower and the next step still uses the wide form.** Read the paragraph on.
- **The new sentence brings a new promise.** Each word that you add can be wrong. Remove first.
- **A new move is a new claim.** When a cause has no move and you add one, ask questions 1 to 6 of your own
  sentence. Three real ones, all on `spaghetti-code`: a cure by callback that seems to break the page's rule "calls go
  downward only"; a merge of copies that changes behaviour, on a page that keeps behaviour changes apart; a
  linter limit that fails on day one, because the old code already breaks it (record a baseline first).
- **A repair defends a doubtful move with one more sentence.** "The call still runs upward, but the check passes"
  told the reader that the page's own symptom is acceptable. When a move needs a defence, take a simpler
  move that needs none, or give the case where it applies.
- **The narrowed text and an old example part ways.** On 39 pages the second reader found 148 faults at MEDIUM or above, and the fix had made
  78 of them. These forms came back on most pages, so ask each one of your own new text:
  - **Where does it act?** One process, one app instance or the whole fleet; one cache copy or each of them, and in which order. "Delete the
    entry" clears one server when each server holds a copy. A CDN that refills from an app server is cleared after it.
  - **What if the process stops half way?** The holder of a lock, a reserved unit, a late writer with an old token. Say what expires or
    what returns it.
  - **Does it work only for a planned event?** "Load the hot keys first" and "run it at peak load" need the case of an unplanned restart, or
    the place and the way to stop.
  - **Which number?** "Many more", "a practical expiry", "a burst" decide something, so give the number or the sum. Compare like with like:
    a rate is not a count of calls in progress.
  - **Do two rules now match one case?** When you add a condition, run the page's main case through each rule. One rule must win.
  - **What did the cut take away?** A shorter sentence or relation note often loses the condition that made it true, or the only move for one
    cause. Compare it with the old text, and name the cause that each old move answered.
  - **What about the old data and the old instances?** A new check meets rows stored before it, and a new version runs beside the old one
    during a release. Say what happens to both.
  - **Is a new `wild` item this hazard?** Four items that writers put in were true but showed another problem. Hold each one against the
    defining trait in the description, not against the topic.
- **A block goes over its limit.** Run the validator after each edit, not at the end.
