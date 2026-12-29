---
name: kb-comparison-blocks
description: "Write, fix or review a comparison page or any block: description, contenders, matrix, choosing. Use when asked to \"fix this comparison page\", \"fill the comparison matrix\", \"is the matrix still accurate\", \"add a product comparison\", or to review one. Not for a capability page (kb-capability-blocks) or a verdict under constraints (alt-pick)."
---

# The blocks of a comparison page

Eight blocks, fixed order, only `examples` and `usecases` optional:

```
description  explain  contenders  matrix  choosing  examples*  usecases*  relationships
```

`explain` is the **kb-explain** skill; `relationships` is **kb-edit** — a comparison joins
the graph through `specializes` (its capability page is the wider subject) and `implements`
(these products ARE the pattern, runnable or buyable). This skill owns `description`,
`contenders`, `matrix` and `choosing`. `examples` and `usecases` are written through `kb.mjs examples` and `kb.mjs usecases`, under
the bounds in `.claude/rules/markdown-authoring.md`.

**A comparison takes ONE product decision as its subject** — the managed services and
open-source contenders for a single capability area, side by side, compared on the
conditions that decide the choice. The subject is the decision, not any product; the page
never ranks, it routes.

**Anti-fabrication bites hardest here, and decays fastest.** The matrix and contender
cards carry license, ownership, managed-offering and scale claims about named products —
and licenses change (Redis did, RabbitMQ changed owners, Redpanda's BSL converts on a
clock). Every such claim must be one you are sure of at time of writing; when unsure, omit
the claim rather than the contender. These pages are standing **kb-fact-check** targets.

Read before you write — the block, never the file:

```
node scripts/kb.mjs get <id> --block <name>
node scripts/kb.mjs get message-brokers       # the exemplar, whole
```

Register rules: second person, active voice; every claim carries its consequence; no
unpriced adjectives. Emphasis is `**bold**`; **no `*italic*` or `_italic_` emphasis in `docs/**.md`**.
Comparison pages carry `solves` in their frontmatter like a pattern, take product names
as `aliases` (that is how "alternative to Kafka" resolves here), live flat in
`docs/comparisons/`, and their hub order is the order of their rows in the `comparisons`
area of `docs/data/site-structure.json` — ordered to shadow the `capabilities` area, so a
comparison sits where its capability area sits.

`solves` is 3 to 5 phrases. Each is one problem, problem first, at most 20 words, in short common words, specific to this page, never a product choice or the page's own name. Write it with `node scripts/kb.mjs set <id> --solves '[…]'`. Full rule: [markdown-authoring.md](../../rules/markdown-authoring.md#field-rules).

## Fix a page

Use these steps when a comparison page has faults, a list of findings or a low score. The
result to reach: no fault at MEDIUM or above, for a reader who has not seen the list.

**Three things make this kind different.** A product fact goes out of date, so memory is not a
source. One fact stands in up to eight places, so a fix in one place makes a contradiction. And
each new product fact is a new risk: in three tests, the check of the changed text found 15 new
faults, and the fix had made 10 of them.

1. **Read the page whole**, then the files that the steps use: the
   [usual faults](references/faults.md), the [rules for a source](references/sources.md), the
   [limits and the data map](references/limits-and-data.md) and the
   [worked fixes](examples/fixes.md).
2. **Fill one fact sheet for each product**, also for a product that no finding names. The ten
   questions are in [faults.md](references/faults.md#the-fact-sheet). Search the web for each
   answer, and read the vendor's own page. Then compare the sheet with each place where the page
   speaks of the product. The ten questions decide the choice, so they come first; stop there.
3. **Check the rest of the facts by risk.** The `facts` command of
   [comparison.py](scripts/comparison.py), run with Python 3 and the page id, lists each claim.
   Check each "no", "only", "none", "every" and "cannot", then each number and date. Leave a claim
   that is general knowledge about the kind of product.
4. **Plan before you edit.** Take the given findings first, then what the sheets showed to be
   wrong. For each one, run `places` of the same script with the product name and the key term,
   and write down each place that states the fact. Add `--page` to leave out the other pages.
5. **Edit all the places in one pass.** Make the smallest change that removes the fault. Correct
   the fact first; narrow the claim only when no source gives the fact. Follow the
   [rules for new text](references/faults.md#rules-for-new-text): the page grows by 10% at most.
6. **Change a relation note in its record.** Edit `note_a` or `note_b` in
   [relations.json](../../../docs/data/relations.json), only on an edge of this page, then run
   `make gen`. The far side of the edge is a correct place to fix too: the command then changes the
   generated block of that other page, and you commit it.
7. **Test the advice.** For each "Choose X", ask what breaks if the reader does only that, with
   the default settings. Name the condition: the retention cap, the number of servers or copies,
   the paid tier, the license clause, the managed service that does not offer it. Then do the
   [choice test](references/faults.md#the-choice-test), and read the whole table with the
   [matrix test](references/faults.md#the-matrix-test), also the cells that no finding names: 6 of the
   11 faults that were left after the third test were in the matrix.
8. **Split each sentence over 25 words** that the English checker names. Split at the second
   idea and keep each fact. Define an abbreviation in prose, not in a table cell: the checker does
   not read tables.
9. **Read each changed paragraph again, whole,** with the sentences before and after it, and the
   matrix row beside it. A changed first sentence can make the last one false.
10. **Run `check` of the script.** It runs `kb.mjs validate`, the English checker and the word
    limits, and prints the growth of the page. Repeat steps 5 to 9 until it exits 0. The growth is
    printed and does not fail the command: above 10%, cut a repeat, or say in the report why not.
11. **Have a fresh agent check the page** with the prompt in
    [fresh-check.md](references/fresh-check.md). It has not seen your reasons. If you cannot start
    an agent, say so in the report: the person who called you must start it.
12. **Repair what it confirms, by cutting first.** Check its source yourself. Then run `check`
    again, and give the repaired passages to the same agent one time.
13. **Plan for more than one round.** On six pages, one round of these steps gave a mean of about 3.8, and
    further rounds gave 4.3. Start each round with new readers, and look first for the forms in
    [what two more rounds found](references/faults.md#what-two-more-rounds-on-six-pages-found).

**Never add or remove a contender or a matrix column.** The owner confirms the list of products.
Put the change as a question in the report. What you can add is one sentence on what the page
does not compare; [faults.md](references/faults.md#rules-for-new-text) has its form.

## The markup

Every block is a `## <heading>` with `<!--meta block=<name>-->` on the next line (KB-003,
KB-006). Eight of the ten pages use the same headings: "What this compares", "The contenders", "How they compare", "Choosing between
them".

## description — the one distinction that decides most of the choice

One paragraph of at most 80 words ([KB-015](../../../docs/reference/page-rules.md#KB-015))
under "What this compares"; the three moves are its sentences, each short.

1. **The products hiding behind the vague ask**: several products hide behind "we need a
   queue" — name the self-hosted contenders and the managed services in one breath each.
2. **The one distinction that decides most of the choice**, priced in consequences: a queue
   deletes on acknowledgement, a log keeps records — "pick the queue, then need replay, and
   the records were acknowledged away".
3. **What the rest is**: degree. Name the remaining axes (routing, operational attention,
   protocols, ownership) so the matrix's criteria arrive expected.

## contenders — one honest card per product

A list in the card shape of a pattern's `variations` (`- **<product>** — <body>`), 4–7
items. Each bold heading is the product; each body is 2–6 short sentences carrying, in rough
order:

- **what shape it is** (partitioned log, AMQP broker, small pub/sub core);
- **license and owner**, stated plainly — "Apache-2.0, from the Apache Software
  Foundation", "MPL-2.0, owned by Broadcom since the VMware acquisition" — including the
  clause that bites, and what it forbids: "it ships under the Business Source License: you
  cannot sell it as a hosted streaming service, and each release becomes Apache-2.0 after four
  years". Never only "read that clause";
- **where to rent it**, or that no hyperscaler sells it.

The cloud's own services usually share one card ("The cloud's own services") that maps the
job across AWS / Azure / Google Cloud in a sentence each. Deeper contenders (Redpanda, Pulsar) follow the headline ones.

## matrix — conditions down the side, contenders across the top

A table, under "How they compare". Columns: Criterion,
then one per contender (the minor ones may fold into a shared "Cloud-native services"
column — 5–7 columns total). Rows: 6–11 criteria, each with a build-issued id (`matrix-row-N`).

The rules:

1. **Every criterion is a condition that decides the choice**, phrased operationally —
   "After a consumer reads it", "Adding throughput", "Running it yourself" — never a
   feature checklist ("supports pub/sub: yes/yes/yes" decides nothing).
2. **Every cell is a fact with its consequence**, compressed: "More partitions; a group
   cannot exceed them". No marketing adjectives, no scores, no ✓/✗.
3. **One row carries license and owner** — the row that decays, and the reason fact-check
   sweeps land here.

The **alt-pick** skill reads this block cell by cell to strike contenders against a user's
constraints, and cites rows by id (`…#matrix-row-3`) — a vague cell breaks that filter.

## choosing — verdicts per condition, opening with "run none of them"

5–7 paragraphs of prose under "Choosing between them". The shape:

1. **Start with the null option** where one honestly exists: "start by running no broker" —
   a job table in the database you already have — and the metric that tells you to move
   off it.
2. **Then the default** (usually the cloud's own service) and the specific reasons to
   leave it — "you must replay records a consumer has read, or you must run the same
   design on another cloud".
3. **Then one paragraph per remaining contender**, each opening "Choose X when…" with the
   condition, not the feature — and pricing the operational bill ("budget people before
   machines"; "staff for BookKeeper").
4. **Close with the decision that outlives the product**: "write every consumer to survive
   seeing a message twice — that decision outlives the broker you chose it for."

Minority-case paragraphs come after the null option and the default.

## Worked example

`message-brokers` is the exemplar. Read it whole before writing a new comparison:

```
node scripts/kb.mjs get message-brokers
node scripts/kb.mjs get message-brokers --block matrix
```

Its shape in one line each: description reduces "we need a queue" to consumed-versus-
replayed; contenders gives six cards each carrying shape, license, owner and where to rent
it; the matrix runs eight operational criteria across five columns; choosing starts at "no
broker", defaults to the cloud queue, and hands each contender its one condition.

## What these blocks are not

- `contenders` is not the `capabilities` taxonomy. A capability page names **shapes** with
  no products; a comparison names **products** — that is the split `specializes` records,
  and why the two kinds exist.
- `matrix` is not a scorecard. No winner column, no totals; the reader's conditions do the
  ranking, in `choosing`.
- `choosing` is not a review roundup. Each verdict is "choose X **when**" — a condition
  the reader can test against their own situation, with the bill attached.
- The `solves` frontmatter key is the problem in plain words ("our queue deletes messages we
  later needed"), never a product choice; `aliases` carry the product names — that is what
  routes "alternative to Kafka" to this page. Rule: [markdown-authoring.md](../../rules/markdown-authoring.md#field-rules).

## Self-check

1. Is every license, owner and managed-offering claim one you are certain of today — and
   is anything you were unsure of omitted rather than guessed?
2. Is every matrix criterion a deciding condition, every cell a fact plus consequence?
3. Does `choosing` open with the null option or the default, and does every contender
   verdict start from the reader's condition?
4. Do the product names appear in `aliases`, so alt-pick can resolve "alternative to X"?
5. Are `specializes` (to the capability page) and `implements` (to the patterns these
   products sell) both declared (`node scripts/kb.mjs refs <id>`)?

## Done means

- After a fix: each finding is gone in each place that stated it, the ledger has a link and a date
  for each product fact that changed, `check` of [comparison.py](scripts/comparison.py) exits 0, and
  a fresh agent found no fault at MEDIUM or above in the last text.
- The page holds no `*italic*` or `_italic_` emphasis.
- `make gen && make validate` exits 0.
