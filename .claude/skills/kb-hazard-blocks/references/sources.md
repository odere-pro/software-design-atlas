# Sources for a hazard page

A hazard page states three sorts of outside fact: an incident, a paper or book, and what a product does.
Each has a source that you opened yourself.

1. **Search the web** with words about the product or the incident only. Never put the name of this
   repository or a person in a query.
2. **Open the first-party page:** the operator's own postmortem, the paper, the vendor's
   documentation. A news story or an encyclopedia page is a second choice. Use it when the first-party
   page is gone, and say so in your report.
3. **Check four things:** the name, the year, the detail in the clause, and that the event is an
   instance of this hazard and not of its neighbour.
4. **Link it.** In `wild` the `href` is the source. In other blocks, state the fact so that it is true of the
   version you read, and put the link and the date you read it in your report.
5. **No source, no claim.** Narrow the sentence until it needs no source, or remove it. An empty place is
   better than an invented incident.
6. **An old year or detail that you cannot confirm comes out.** Search twice. If no source has it, remove it: do not keep
   it, and do not put a guess or another date in its place. This is the owner's rule. A `wild` item that then has no year takes a
   status that its source shows, such as "current" for a guide that the vendor still publishes. Say in the report what stood there.

## What `wild` needs

Two or three items, at most 25 words each: a named incident, the paper or book that named the
hazard, a shipped fix. Aim for one of each sort. Each reads name, year or status, one clause. Do not swap an item
that is true for another one unless a much better known case is missing.

When `explain` or an example tells the story of a `wild` item, the details must be the same in both places: the
same lock, the same number, the same year.

## Product behaviour

- Name the setting or the version when the behaviour depends on it.
- A default changes between versions. Write "by default" only when the documentation of the current version
  says so.
- When a fault says that a move names no tool, name one current tool, what it shows, and the setting it needs.
- A tool named as an example ("such as …") must exist today and do the job in the sentence.
