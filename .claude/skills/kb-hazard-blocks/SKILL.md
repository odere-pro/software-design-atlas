---
name: kb-hazard-blocks
description: "Write, review or fix any block of a hazard page: description, causes, cost, mitigation, wild. Use when someone says 'write the causes block', 'what does this hazard cost', 'fix the faults on this hazard page', or a mitigation disagrees with its causes. Not for the fixing pattern (kb-pattern-blocks) or the mitigated-by edge (kb-edit)."
---

# The blocks of a hazard page

Ten blocks, fixed order, `examples`, `usecases`, `wild` and `selfcheck` optional:

```
description  explain  causes  cost  mitigation  examples*  usecases*  wild*  selfcheck*  relationships
```

`selfcheck` (optional) is three blockquotes, each one bold question of at most 25 words and an answer of at most 60 words that links a `#element-id` it rests on (KB-016).

`explain` is the **kb-explain** skill; `relationships` is **kb-edit** (`kb.mjs link` writes
both sides of a `prevents-hazard` / `mitigated-by` edge); the diagrams are **diagram-draw**.
This skill owns `description`, `causes`, `cost`, `mitigation` and `wild`. `examples` and `usecases` are written through `kb.mjs examples` and `kb.mjs usecases`, under
the bounds in `.claude/rules/markdown-authoring.md`.

**A hazard names the problem; it does not fix it.** The fix lives on the pattern one
`mitigated-by` hop away. Every block on this page is written from inside the failure, in the
words of the person suffering it — not from the vantage of the pattern that would have
prevented it.

Read before you write — the block, never the file:

```
node scripts/kb.mjs get <id> --block <name>
node scripts/kb.mjs get god-object            # the exemplar, whole
```

Register rules for all of it: second person, active voice, imperative for advice; one
concept per sentence, 2–3 per paragraph; every claim carries its consequence; no hedging
stacks and no unpriced adjectives. Emphasis is `**bold**`; **no `*italic*` or `_italic_` emphasis in
`docs/**.md`**.

## The markup

Every block is a `## <heading>` with `<!--meta block=<name>-->` on the next line (KB-003,
KB-006). The headings are conventional per kind — "What it is", "How it happens", "What it
costs" (or "Why it hurts"), "Getting out" (or "How to avoid it"). One heading is fixed:
`wild` is always **"In production"** ([KB-021](../../../docs/reference/page-rules.md#KB-021)),
and `kb.mjs wild` writes it. Prose, lists and figures sit directly under it.

````markdown
## How it happens
<!--meta block=causes-->

```mermaid caption="…"
flowchart LR
    …
```

- …
- …
````

The build issues the element ids (`mintIds`) from the markdown structure; nothing runs before you cite one.

## description — recognise it, then name what makes it one

One paragraph of at most 80 words ([KB-015](../../../docs/reference/page-rules.md#KB-015)),
whose sentences do different jobs, in this order. **Do not open with a taxonomy.** What does
not fit belongs in `causes` and `cost`, not in a second paragraph.

1. **What the thing is**, concretely, and how it gets built — usually by a sequence of
   individually reasonable decisions.
2. **How you recognise it in your own system.** The symptoms someone would actually
   report: which file the merge conflicts cluster in, which query the p99 comes from.
3. **The defining trait**, separating it from the things it resembles. A god object is not
   defined by length; a stale cache is not defined by having a TTL.

The third move is what keeps the page from being a scold. Without it the reader
cannot tell whether they have this hazard or just a large class.

## causes — the loop, not a list of mistakes

3–10 items, median 6. Each names a **pressure or a missing control**, not a moral failing:
"deadline pressure rewards the fastest change, and extending an existing class beats
designing a new collaborator" beats "developers are lazy".

Most hazard pages open this block with a `flowchart` (28 of 36 carry one) showing the
**reinforcing loop** — why the hazard makes its own repair more expensive each cycle. That
figure is the block's argument; the list is its evidence. If the hazard has no loop, say so
in the list and skip the figure rather than drawing a straight line.

Name the control that is missing, because that is what the `mitigation` block will install.

## cost — what it costs the person paying it

2–7 items, median 5, each a flat `- ` item. State the cost in the terms the sufferer feels:
lost hours, blocked deploys, an incident at 3am, a test suite nobody runs. **Not** in terms
of design purity — "violates the single responsibility principle" is a diagnosis, not a
cost, and it belongs on the principle page.

Order them by who notices first. The engineer's costs come before the organisation's, and
the last one or two (onboarding, hiring, institutional memory) come last because only a staff reader is asking about them.

## mitigation — narrative, and it carries no typed edges

2–7 paragraphs, median 4, as prose. Three moves, in this order:

1. **Stop the growth before you try to reverse it.** The hazard is a loop, and shrinking
   while the loop still runs is a treadmill.
2. **How to choose the first cut** — from evidence, not from taste. Commit history,
   latency traces, the queue that actually backs up.
3. **What the half-finished repair looks like**, and how it fails again. A facade that
   starts holding state is the same class with better manners.

**The typed edges do not live here.** `mitigation` is the narrative; the patterns that
prevent the hazard are declared in `relationships`, and `kb.mjs link <pattern>
prevents-hazard <hazard>` writes both sides. Naming a pattern in this prose is good — link
it the first time — but a named pattern with no typed edge is a gap no gate can see.

The mitigation block carries no neighbour figure, because the relationships block already lists the mitigating pages.

## wild — "In production": the hazard on the record

2 or 3 items that prove the hazard happens to real systems, each one of:

- **A named incident** — a public postmortem, with the operator and the year.
- **The paper that named it** — authors and year, when the hazard has a founding paper.
- **A shipped fix** — a product feature built against this hazard, with the version or year.

Each item reads **name, year or status, one clause**, in at most 25 words:
`**AWS EBS outage, US-East-1**` then "2011; a re-mirroring storm saturated the control plane".
Web-check every item before you add it, and keep the URL in the source ledger: an invented
incident is the worst lie a hazard page can tell. Write the block with the writer, which
replaces the whole list and sets the heading:

```
node scripts/kb.mjs get <id> --block wild --json   # → .items.wild, the writer's own shape
node scripts/kb.mjs wild <id> --items '[{"id":"ebs-2011","name":"AWS EBS outage, US-East-1","note":"2011; …","href":"https://…"}]'
```

The block holds references, not narrative: the mechanism stays in `causes`, and the fix in
`mitigation` and on the pattern. A shipped fix names the product here; its pattern still needs
the typed edge.

## Worked example

`god-object` is the exemplar. Read it whole before writing a new hazard:

```
node scripts/kb.mjs get god-object
node scripts/kb.mjs get god-object --block causes
```

Its shape in one line each: description recognises the class by its gravity and then denies
that size is the trait; causes draws the loop where each shortcut raises the refactor's
price; cost runs from "any change risks unrelated behaviour" out to "onboarding stalls"; and
mitigation says stop growing, cut from commit history, and expect the facade to relapse.

## What these blocks are not

- `causes` is not `mitigation` reversed. "No owner enforces one responsibility per class" is
  a cause; "give each extracted responsibility a named owner" is the mitigation. Writing
  each list as the negation of the other produces two blocks that say one thing.
- `cost` is not `description`. The description says how you recognise it; the cost says what
  it takes from you once recognised.
- `mitigation` is not a pattern page. Do not re-explain Dependency Injection here — link it,
  declare the typed edge, and let its own page carry the mechanism.
- `solves` on a hazard is **symptom** vocabulary, and it points the other way from a
  pattern's: the phrases are what the sufferer observes ("we restart the service every night
  to keep it healthy"), never the fix. Keep it distinct from the terse `description`.
  `solves` rule: 3 to 5 phrases, each one problem stated problem first, at most 20 words, short common words, specific to this page, never a product choice or the page's name. Write them with `node scripts/kb.mjs set <id> --solves '[…]'` (the writer refuses a longer phrase); full rule in [markdown-authoring.md](../../rules/markdown-authoring.md).

## Fix a page

A hazard page goes wrong in a known way: the `mitigation` says more than is true, or says
something that `causes`, `explain`, an example or the next sentence denies. A fix that mends
one sentence often leaves the same claim standing in three other places. These steps fix a
page that is given with a list of faults, or with none. The target is a page with no
confirmed fault at HIGH, and as few at MEDIUM as small changes can reach.

`H` below is the script [scripts/hazard_page.py](scripts/hazard_page.py) of this skill, run with
Python 3 from the repo root. It changes no file. It is not on the allow list, so it asks for
permission the first time. Without it, use the commands in brackets.

1. **Read the whole page and its numbers.** Run `node scripts/kb.mjs get <id> --diagrams`,
   then `H check <id>` (or `node .claude/skills/kb-ste/ste.mjs <id> --profile kb`, with the limits in
   [references/where-to-edit.md](references/where-to-edit.md)). The check prints each long sentence, each size limit, the figure and
   the `wild` items. Read the block of a linked page (`kb.mjs get <other> --block <name>`) when a
   sentence here states what that page does.
2. **Make the list of faults.** Start from the faults you were given. Then ask the thirteen
   questions in [references/faults.md](references/faults.md), with `H claims <id>` beside you:
   it prints each sentence that holds an absolute word or a test. Add a fault only when you
   can show it by two quotes, a sum or a source. A matter of taste is not a fault. Your
   report has one line for each question, so that a skipped one shows.
3. **Write the truth first.** For each fault, write in your notes one sentence that is true in
   every case the page describes, with its condition. If the fault is a fact about a product, an
   incident or a paper, find the source first: [references/sources.md](references/sources.md).
4. **Find every place that states it.** Run `H find <id> <word> …` with two or three words of the
   claim (or `grep -n` on the page file and on `docs/data/relations.json`). It searches all blocks
   and both sides of each relation note. A claim in
   `mitigation` is usually also in `explain`, one example, one use case and one relation note.
5. **Make the smallest change, in all of those places.** Narrow the claim or add its condition
   before you add a sentence. Add no product, number or promise that the fault does not need.
   Which file holds which text, and how each block is written:
   [references/where-to-edit.md](references/where-to-edit.md). For code, write a test that
   fails on the old code and passes on the new.
6. **Bring the page to a clean `H check`.** Long sentences, an edge with no label, a `wild` item with no
   year: change these also where the text is old, because one of them holds a dimension at 3.
   Change the form and nothing else. After a split, read the second half alone: "It happens when"
   needs a subject that the reader still has.
   `H check` names them. Split at the second idea; keep the
   condition in the same sentence as its claim. Leave no sentence over 25 words, also in the
   text you wrote. Replace an idiom or a clever phrase that you meet with the plain statement.
7. **Read each changed element again, whole.** Run `H changed <id>` (or `git diff`). For each one, read it with the
   sentences before and after it, and with the elements that step 4 found. Ask: does the
   last sentence still agree with the first? Does an example still show what the rule now says?
   Is each condition the same everywhere? This step catches the fault that a fix makes.
8. **Give the change to a second reader.** A fix makes its faults in new advice, and its
   writer does not see them. If you can start a subagent, give it the output of
   `H changed <id>`, the full page and the list of faults, with
   [references/second-reader.md](references/second-reader.md). It checks the change, then reads the full
   page once for faults that nobody has listed. Repair what it proves, then do step 7 again,
   and let the second reader read the repaired sentences too: a repair can hold a new fault.
   With no subagent, ask yourself the same questions, one element at a time.
9. **Check and build.** Run `node scripts/kb.mjs validate <id>`, `H check <id>` until it has no
   finding, then `make gen`. Run `git status --short`: only this page, the data files you
   changed, what `make gen` wrote and the pages on the other side of a changed note are in it, unless another writer works in
   the same tree.

Real fixes, each with the fault, the change and the reason:
[examples/fixes.md](examples/fixes.md). The tested pages are in `evals/cases.json`.

## Self-check

1. Does `description` name the defining trait, so a reader can rule the hazard out?
2. Is every `causes` item a pressure or a missing control, with no blame in it?
3. Is every `cost` item something the sufferer feels, not a design-purity violation?
4. Is every pattern in `mitigation` that prevents the hazard also a typed `prevents-hazard` edge
   (`node scripts/kb.mjs refs <id>`)? One that only limits the damage or moves the work safely gets a link and no edge.
5. Does every `wild` item carry a year or status, and did you open its source yourself?

## Done means

- After a fix: `hazard_page.py check <id>` prints `no finding`, you read each element that
  `hazard_page.py changed <id>` prints, and your report names each fault with its change and the
  other places changed with it, or says why it stays.
- The page holds no `*italic*` or `_italic_` emphasis.
- `make gen && make validate` exits 0.
