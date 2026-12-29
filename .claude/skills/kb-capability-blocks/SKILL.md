---
name: kb-capability-blocks
description: "Write, review or fix any block of a capability page: description, capabilities, mapping, choosing, portability. Use when asked to \"write the capabilities taxonomy\", \"fill the cross-cloud mapping\", \"what does AWS/Azure/GCP call this\", to fix its faults, or to review one. Not for product-versus-product decisions (kb-comparison-blocks)."
---

# The blocks of a capability page

Nine blocks, fixed order, only `examples` and `usecases` optional:

```
description  explain  capabilities  mapping  choosing  examples*  usecases*  portability  relationships
```

`explain` is the **kb-explain** skill; `relationships` is **kb-edit** — a capability joins
the graph through `implements` ("Implemented by" on the pattern; the cloud sells the
pattern ready-made) and `prerequisite` where the platform **demands** a discipline instead
of providing it. This skill owns the other five. `examples` and `usecases` are written through `kb.mjs examples` and `kb.mjs usecases`, under
the bounds in `.claude/rules/markdown-authoring.md`.

**A capability takes the category as its subject and the vendors' products as evidence.**
The capability column is the durable part of every table; the product columns are
replaceable evidence. Naming decay is the standing cost of these pages — prefer the stable
capability-level answer to the newest brand.

**Anti-fabrication bites hardest here.** Every cell of the mapping table is a factual claim
about a named product. The three legal cell values: a service name you are sure of, "no
first-party equivalent" / "no direct open-source equivalent", or no row at all. An invented
product feature is a lie that ships to a public site. When unsure, omit.

Read before you write — the block, never the file:

```
node scripts/kb.mjs get <id> --block <name>
node scripts/kb.mjs get storage               # the exemplar, whole
```

Register rules: second person, active voice; every claim carries its consequence; no
unpriced adjectives. Emphasis is `**bold**`; **no `*italic*` or `_italic_` emphasis in `docs/**.md`**.
Capability pages carry `solves` in their frontmatter like a pattern, always carry the
`cloud` tag, live flat in `docs/capabilities/`, and their hub order is the order of their
rows in the `capabilities` area of `docs/data/site-structure.json`.

`solves` is 3 to 5 phrases. Each is one problem, problem first, at most 20 words, in short common words, specific to this page, never a product choice or the page's own name. Write it with `node scripts/kb.mjs set <id> --solves '[…]'`. Full rule: [markdown-authoring.md](../../rules/markdown-authoring.md#field-rules).

## The markup

Every block is a `## <heading>` with `<!--meta block=<name>-->` on the next line (KB-003,
KB-006). Nine of the ten pages use the same headings: "What the cloud gives you here", "The capabilities", "What each cloud calls it",
"Choosing between them", "What does not port".

## description — the shapes, then the trap, then what is not mechanical

One paragraph of at most 80 words ([KB-015](../../../docs/reference/page-rules.md#KB-015))
under "What the cloud gives you here"; the three moves are its sentences, each short.

1. **The shapes every cloud sells**, each in one sentence, and why the choice binds: "the
   shape you pick decides the API you write against for the life of the system".
2. **The most-misread member**, priced: archive "is a bargain until you read it".
3. **What the mapping cannot do mechanically** — the settings (redundancy scope, access
   control) where two providers use the same words for different guarantees. This sets up
   `portability`.

No product names in the description. They arrive in `mapping`.

## capabilities — the provider-neutral taxonomy

A list in the card shape of a pattern's `variations` (`- **<name>** — <body>`), ~11–12
items. Each bold heading is a capability name; **no product names anywhere in this block** — the block
is the durable half of the page and it must survive every rebrand.

Each body is two sentences: what the capability is, then when to reach for it or the trap
in it ("never the only copy of anything", "a tier is only cheaper if your guess about
future reads was right"). When a heading names a pattern page the KB has, link the page-name
portion — `storage` links its first card to the `object-storage` pattern.

## mapping — the cross-cloud table, and every cell a claim

A table, columns exactly **Capability / AWS / Azure / Google Cloud / Open source**, 12–16
rows. Rows carry build-issued ids (`mapping-row-N`).

The rules, in force order:

1. **Anti-fabrication**: a name you are sure of, or "no first-party equivalent", or no
   row. Never a guessed product, never a feature attributed on hope.
2. **Capability column first, brands second**: name the row by the durable capability
   ("Delegated access URL"), and let each cell carry that cloud's brand (pre-signed URL /
   shared access signature / signed URL).
3. A cell may link a comparison page where one exists — `storage` links MinIO to
   `object-stores`.

The **stack-pick** skill reads this table by column (`kb.mjs get <id> --block mapping`) to
build vendor stacks — a wrong cell propagates into recommended architectures.

## choosing — the default, then the questions that move you off it

Prose plus a table, under "Choosing between them".

1. **Open with the default and the burden of proof**: "start from object storage and
   justify anything else" — then the one or two questions that move you off it.
2. **The decision table**: If you need… / Choose / Because — situations, not features, with
   the Because column carrying the mechanism or the bill.
3. **The quiet failure mode** gets its own paragraph: the tiering trap, the minimum
   storage duration — the mistake the bill will not explain.
4. **Where the money actually goes**: "the bill for storage is rarely storage" — name the
   dominating charge and its counter-move.

## portability — what breaks when you move, each item priced

A list of 5–7 items under "What does not port". Each item: a **bold claim** stating the
difference, then the mechanism and what it costs — "**A cross-region copy is not always a
readable copy**: … a disaster-recovery plan that assumes the first and gets the second does
not work on the day it matters."

The items are the non-mechanical residue the description promised: same words, different
guarantees (redundancy scope), different layer counts (access control), different
lifetimes (signed URLs). Close with the honest one: egress pricing is the real lock-in.

## Worked example

`storage` is the exemplar. Read it whole before writing a new capability:

```
node scripts/kb.mjs get storage
node scripts/kb.mjs get storage --block mapping
```

Its shape in one line each: description names the four shapes and flags redundancy scope as
the non-mechanical part; capabilities runs eleven provider-neutral cards from object
storage to managed backup; mapping fills the four vendor columns with names or an honest
"no equivalent"; choosing defaults to object storage and prices the tiering trap; and
portability lists seven ways the same words mean different guarantees.

## What these blocks are not

- `capabilities` is not `mapping` in card form. The taxonomy is provider-neutral by
  contract; a product name inside it is a defect, not a convenience.
- `choosing` is not a comparison page. It picks a **shape** within one category; picking a
  **product** within one shape is the `comparison` kind (**kb-comparison-blocks**), joined
  via `specializes`.
- `portability` is not a list of vendor complaints. Every item is a checkable difference
  with a cost, phrased so the reader can verify it against their own targets.
- `implements` is not `demonstrates`. "Implemented by" is a product category you can buy;
  "Demonstrated by" is a worked case study. And where the platform requires the pattern of
  you (elastic compute needs stateless services), the verb is `prerequisite`.

## Fix the faults of a page

Use these steps when you have a list of faults, or when a page has a score under 4.1. The goal is
no fault at MEDIUM or above, and an English check that passes. Without the steps, a fix goes wrong
in three known ways: it stops at the page while the same fact stays in a relation note, it puts one
unsure product fact in place of another, and it splits a sentence and loses its condition.

1. **Read the page and the faults.** `node scripts/kb.mjs get <id>` once, then
   [faults-by-block.md](references/faults-by-block.md).
2. **Find the source before you write.** For each product fact that a fault names, open the vendor's
   page and record it, by the rules in [sources.md](references/sources.md). Check the other cells of a
   `mapping` row that you touch: a reader compares across the row.
3. **Find each place that states the fact.**

   ```bash
   python3 .claude/skills/kb-capability-blocks/scripts/fix_page.py places <id> "<word>" "<other word>"
   ```

   It searches the page and the relation notes. Search with the product name and with the key noun.
4. **Make the smallest change that removes the fault,** in all these places together. Narrow or
   delete a claim before you add one. A cell of `mapping` stays short: a name, then at most one limit.
   See [regions.md](examples/regions.md), [loop-1.md](examples/loop-1.md),
   [loop-2.md](examples/loop-2.md) and [loop-3.md](examples/loop-3.md) for real changes.
5. **Change a generated line through its data file,** then run `make gen`. The map and the size limits
   are in [limits-and-generated.md](references/limits-and-generated.md).
6. **Read the whole paragraph again** after each change, with the sentences next to it. The last
   sentence of an item often still states the old fact. For each new sentence, ask whether it is true on
   all three clouds: most faults that a fix makes are a sentence that is true on two of them.
7. **Sweep the rest of the page.** A list of faults is never complete: new readers find new faults in
   text that nobody changed. Run the eleven tests in [sweep.md](references/sweep.md), and check that
   each `mapping` cell is current. Fix a line only when it fails a test, a source proves it false, or
   two blocks disagree. Do not rewrite for taste.
8. **Split the long sentences last,** when the facts are settled. Run
   `node .claude/skills/kb-ste/ste.mjs <id> --profile kb` and split each sentence that it names.
   - Split at the second idea. Keep the condition in the same sentence as its claim.
   - Repeat the noun. Do not start the new sentence with "This" or "It" when two nouns came before.
   - Keep each number, product, link and each "only", "usually" and "on some providers".
9. **Run the checks** until they pass:

   ```bash
   python3 .claude/skills/kb-capability-blocks/scripts/fix_page.py check <id> --base HEAD --sources <file>
   ```

10. **Have the change checked.** Give a fresh agent the text in
    [change-check.md](references/change-check.md). If you cannot start an agent, say so in your reply
    and the caller runs it. The agent also reads the whole page with the sweep tests. Mend all that
    it finds and do steps 6 and 9 again. The mended sentences need the same source and the same three-cloud
    check as the first ones.
11. **Do a second round.** One round is not enough: after it, the six test pages had a mean of 3.38, and none
   passed 4.1. Mend what the first round left. Then read the whole page once with the
   eleven tests, and rewrite each example with no number or name, each "it differs" with no values, and each figure
   of speech. After that round the mean was 3.83, with three of the six pages at 4.25.
   Two more rounds on the same pages gave 4.33. Most new faults then were a limit, feature or charge with
   no default or condition: tests 10 and 11 of the sweep look for them.

Report each fault with its key, what you changed, the other places you changed and the source. Name
each fault that you left, with the reason.

## Self-check

1. Zero product names inside the `capabilities` block.
2. Every `mapping` cell is a name you are sure of or an explicit "no equivalent".
3. Does `choosing` open with a default and the questions that move you off it, situations
   not features?
4. Does every `portability` item carry a bold claim, a mechanism and a price?
5. Is every ready-made pattern declared as an `implements` edge, and every demanded
   discipline as `prerequisite` (`node scripts/kb.mjs refs <id>`)?

## Done means

- The page holds no `*italic*` or `_italic_` emphasis.
- `make gen && make validate` exits 0.
- After a fix: `fix_page.py check` passes, each changed product fact has a link and a date, and a
  fresh agent has read the changed paragraphs.
