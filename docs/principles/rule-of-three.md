---
title: Rule of Three
description: "Tolerate a second copy of look-alike code and extract at the third, when you can see what really varies"
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, abstraction, maintainability]
status: stable
aliases: [Three strikes and you refactor, rule of 3, premature abstraction, wrong abstraction, duplication is cheaper than the wrong abstraction]
solves: [I merged two similar functions and now every new caller needs another flag, should I extract this helper now or wait until it appears again, a shared abstraction we made too early fits none of the new cases, I keep copy-pasting a block and cannot tell when to unify it]
asks: [How do I judge the right moment to pull repeated logic out into one common function?, "What is the refactoring guideline that says repeating yourself once is fine, but the next repeat means generalise?", "I wrote almost the same code twice, so is it okay to leave it like that for now?", Two CSV exporters differ only in columns; should we generalise today or wait until another exporter reveals the variation?]
---

# Rule of Three

Copy look-alike code the second time, and extract the shared piece the third time, when you can see what really varies.

## What it says
<!--meta block=description-->

The rule of three says: do a thing once, tolerate the duplicate the second time, and refactor on the third. Martin Fowler credits it to Don Roberts in his book Refactoring (1999), as "three strikes and you refactor". It is often misread as an order to merge anything that appears three times. The count only says when to look. Two similar pieces can be a coincidence, and a third is better evidence of what they share.

## Explained
<!--meta block=explain-->

You wait because an abstraction built from one or two cases guesses what varies. A wrong guess can cost more to undo than a copy. Three cases usually show what is the same and what differs. The shared code then holds the same part and takes the different part as an argument. Wait for the third case when you cannot yet tell whether the copies change for the same reason. Extract at the second copy when both state one fact, such as a tax rate. [The principle of not repeating yourself (DRY)](dry.md) then matters more than waiting. The cost of waiting is that a bug in the copied code can need a fix in both copies. Leave a comment that names the other copy, and act on it when the third case comes.

**Example.** Suppose a team writes a CSV export for orders, then copies it for refunds, changing two columns. Nobody knows yet whether refunds will keep the same quoting. At the third request, invoices, the three cases show that columns vary and the joining and quoting do not. One toCsv function with a column list now serves all three, and a quoting bug is fixed in one place. If they had extracted with only orders written, they would have guessed the orders layout. Refunds and invoices could then have needed extra flags. The cost was one extra copy kept for a few weeks, marked with a comment so nobody forgot it.

## Why it helps
<!--meta block=rationale-->

Suppose you extract a shared function from one or two cases, and the guess about what varies is wrong. The next caller does not fit, so someone adds a flag, and the caller after that needs another. The defect is in the function's parameters, which were chosen from too little evidence. It can cost more to undo than the duplication it replaced, because every caller now depends on it.

Waiting for the third case gives you one more real difference to compare. What stays the same goes into the shared code, and what differs becomes an argument. You keep two copies in the meantime. For look-alike code, that is usually cheaper than a shared function that does not fit.

## Applying it
<!--meta block=applying-->

Count real cases, then decide:

- **First time: just write it.** Do not design for a reuse you cannot yet see.
- **Second time: copy, and mark it.** Leave a comment that a search can find, such as `// copy of csvOrders: merge when a third appears`. The exception is one fact that must stay in sync, below.
- **Third time: check the reason to change (next item), then extract.** Compare the three, keep what is identical in the shared code and turn each difference into an argument.
- **Check the reason to change.** Extract only if the copies change for the same reason. Three look-alike pieces that change for different reasons stay apart. Test: does a likely change, such as a quoting fix, have to reach all of them? For older copies, look in the git history for commits that edited them together.
- **Do not wait when the copies state one fact.** A business rule or constant that must stay in sync gets one home at the second copy.
- **Read the signs in review.** A shared helper that gains a flag for each new caller was probably extracted too early. Copy its code back into each caller, delete what that caller does not use, and compare again. Three near-identical blocks that change for the same reason mean that the extraction is late.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Extract the CSV writer at the third export** — Orders came first, and refunds copied it with two columns changed. When invoices arrive, the three cases show that columns vary and joining and quoting do not. Replace them with one toCsv function that takes a column list. A quoting bug is then fixed in one place.
- **Mark the second copy with a comment** — You copy the export for refunds. Above it you leave a comment that a search can find: // copy of csvOrders: merge when a third appears. When the third request lands, a search for the marker shows both copies, and whoever picks it up extracts the shared piece.
- **Extract a shared tax rate at the second copy** — A tax rate typed in two places is one fact. While you wait for a third copy, someone can change one value and miss the other. Pull it into one constant now, as [DRY](dry.md) asks. Keep the rule of three for look-alike code whose reason to change is not yet clear.

### Bad
<!--meta polarity=bad-->

- **Extracting with one case written** — The team builds a shared exporter while orders is the only case. The exporter assumes the orders layout, so refunds and invoices each need extra flags. Every caller now depends on a wrong guess.
- **Merging on the count alone** — A reviewer flags any block repeated three times, whatever it does. Three similar blocks that change for different reasons get merged into one helper. A change for one caller can then break the other two. The third copy is the time to ask why each one changes, not proof that they belong together.
- **Letting the third case pass** — The second copy carries no comment, and the third request is built as another copy. Nobody treats it as the trigger, so the next request is copied too. The duplicates can stay indefinitely, and every quoting fix has to land in each copy.

## Use cases
<!--meta block=usecases-->

- **A second request that looks like the first** — A second report or endpoint asks for almost what the first did. Copy it and mark the copy, because a third case will show more of what really varies. If the shared part is a rule that must stay in sync, such as a tax rate, extract it now.
- **Reviewing a new shared helper** — A change pulls two call sites into a common function. Ask whether the two change for the same reason before you accept it, since a wrong merge is costly to split later. If nobody can tell yet, ask for a marked copy instead.
- **Deciding when to add an extension point** — You expect more variants of a behaviour. Wait until two real ones exist and a third is due, as [open-closed](open-closed.md) advises. The extension point then fits real cases.
- **Code duplicated across feature slices** — Two features carry similar handlers in a [vertical slice](../patterns/architecture/vertical-slice.md) layout. Unless they state one business rule, leave them apart until a third copy. Then extract only what changes for the same reason in all three.
- **Pushing back on speculative reuse** — Someone wants a framework for a need seen once. Point to [the principle of building only what you need now (YAGNI)](yagni.md) and wait for the second and third case.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a too-early helper grows flags; two marked copies, then one extraction on the third"
type Order = { id: string; total: number; status: string };
type Refund = { id: string; amount: number; reason: string };
type Invoice = { id: string; number: string; due: string };

// Too early: extracted with only orders written, it guessed the orders layout and grows a flag per caller.
declare function toCsvEarly(rows: (Order | Refund)[], opts: { header?: boolean; quoteAll?: boolean; refund?: boolean }): string;

// Two near-copies, tolerated and marked. Nobody knows yet whether refunds will keep this quoting.
const csvOrders = (rows: Order[]) =>
  rows.map(r => [r.id, r.total, r.status].map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
// copy of csvOrders: merge when a third appears
const csvRefunds = (rows: Refund[]) =>
  rows.map(r => [r.id, r.amount, r.reason].map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");

// A third copy (invoices) shows the real shape: columns vary; joining and quoting do not.
const quote = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
function toCsv<T>(rows: T[], columns: (r: T) => (string | number)[]): string {
  return rows.map(r => columns(r).map(quote).join(",")).join("\n");
}
const orders   = (rows: Order[])   => toCsv(rows, r => [r.id, r.total, r.status]);
const refunds  = (rows: Refund[])  => toCsv(rows, r => [r.id, r.amount, r.reason]);
const invoices = (rows: Invoice[]) => toCsv(rows, r => [r.id, r.number, r.due]);
```

## Taken too far
<!--meta block=overreach-->

The number three does not prove anything, and the rule fails when you follow only the count. Three copies that change for different reasons are still not one thing, and merging them makes the wrong abstraction. Two copies of a rule that must stay in sync, such as a tax rate, are already one fact written twice. If you wait for a third, a change can miss one of the two.

The rule also hides a cost, because each tolerated copy is another place to fix a bug. A team that never notices the third one can keep the duplicates indefinitely.

## Sources and cases
<!--meta block=wild-->

- **[SonarJS no-duplicate-string](https://github.com/SonarSource/SonarJS/blob/master/packages/analysis/src/jsts/rules/S1192/config.ts)** — In eslint-plugin-sonarjs 4.2.3 (2026), default threshold 3. It counts equal strings, not reasons to change. {#wild-sonarjs-no-duplicate-string}
- **[Avoid Hasty Abstractions (AHA) Programming](https://kentcdodds.com/blog/aha-programming)** — Kent C. Dodds, 2020; calls a fixed count dogmatic. Code with many uses can still have a bad abstraction. {#wild-aha-programming}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [You Aren't Gonna Need It (YAGNI)](./yagni.md) — Waits for evidence before building a shared abstraction
- [Vertical Slice](../patterns/architecture/vertical-slice.md) — Tolerates duplicated code until a third copy shows what is really shared
- [Design for Evolution](./design-for-evolution.md) — Lets the right abstraction emerge from real cases, not guesses
- [Open/Closed Principle](./open-closed.md) — Wait until two real variants exist and a third is due before you add the extension point.
- [Don't Repeat Yourself (DRY)](./dry.md) — Says when to remove duplication: on the third copy for look-alike code, at the second for one fact kept in sync.

**Prevents**

- [Shotgun Surgery](../hazards/shotgun-surgery.md) — Extracts copies that change together, at the third copy at the latest, so one fix stops needing an edit in every copy

<!-- relationships:end -->
