---
title: Hyrum's Law
description: "With enough users, every observable behaviour becomes a dependency, whatever the contract says"
area: principles-craft
owner: Oleksandr Derechei
tags: [api-design, maintainability, boundaries]
status: stable
aliases: [Law of Implicit Interfaces, xkcd 1172 workflow, implicit contract]
solves: [we changed behaviour the docs never promised and a client team broke, users parse our error message text and every wording change breaks them, callers rely on the order of results that we documented as unordered, a harmless internal refactor changed response timing and downstream code failed]
asks: [How do I stop API consumers from relying on quirks that I never documented?, What is the saying that clients of a popular API will come to rely on every accidental quirk?, Why did people get upset when I fixed something that was never supposed to work that way?, Should we randomise unspecified ordering in our public API sandbox so integrators cannot couple to incidental index order?]
---

# Hyrum's Law

With enough users, every observable behaviour of your system becomes something somebody depends on, whatever the contract says.

## What it says
<!--meta block=description-->

Hyrum's Law says that once an API has enough users, somebody depends on every observable behaviour, whatever the contract promises. Titus Winters named it after Hyrum Wright, who made the observation as an engineer at Google. Their book Software Engineering at Google (2020) states it. It is often read as a complaint about careless callers. It describes the interface that callers really use: the documented promise plus everything else they can see, such as order, timing and error text.

## Explained
<!--meta block=explain-->

Hyrum's Law matters once an API has many callers. With thousands of them, someone depends on the order of results, the timing of a response, the wording of an error or an undocumented field. A change to any of these breaks that caller. So you cannot treat the documentation as the full interface. A warning in the docs is not enough, because callers also rely on what they see. Shrink what they can observe: return narrow types and give errors stable codes. Make unpromised behaviour vary, for example by shuffling unordered results in the sandbox that callers test against. Before you change a behaviour, use [contract tests](../patterns/testing/contract-testing.md) and that sandbox to find who relies on it. Then ship the change with [API versioning](../patterns/distributed/routing/api-versioning.md) and a deprecation period.

- **Effort** Narrowing the surface and writing contract tests take work that grows with your user base.
- **Noise** A sandbox shuffle and an explicit order option add code, and a caller's test can pass once and fail the next time.

**Example.** A search API documents results as unordered, but they come back sorted by id because of an index. Say, over 4 years, 3 of 40 client teams start using the first result as the oldest record. A database upgrade changes the plan, and the order flips. Three teams see wrong data and file bugs against an unbroken contract. If the sandbox had shuffled unordered results, those 3 teams would probably have seen wrong records within a few test runs.

## Why it helps
<!--meta block=rationale-->

Without this law you change something the docs never mentioned and call it safe. A caller who relied on it breaks, and from their side you broke the interface, because the interface they could see included it. The defect is in the gap between the promised interface and the observed one, and no test of the documented behaviour looks there.

When you apply the law, you shrink that gap. You decide which behaviours you promise, and you make the rest hard to depend on. You also plan each change knowing that callers use more than the documented interface. The larger the user base, the more of the undocumented part is in use, so the cost of an unplanned change grows with success.

## Applying it
<!--meta block=applying-->

Shape what callers can observe, because you cannot control what they notice:

- **Expose less.** Return a narrow type instead of your internal object, and keep fields and helpers private, so there is less to depend on.
- **Make unpromised behaviour vary.** If order is not guaranteed, shuffle it in a build that callers' tests run against, such as a sandbox, staging or a client test mode. Callers who rely on it then usually fail early instead of years later. Go 1 (2012) does this in the language itself: map iteration order is unpredictable, even when the same loop runs again.
- **Give errors a stable code.** Callers will parse messages if that is all there is, so return a machine-readable code such as USER_NOT_FOUND. Add codes but never rename them. Give callers time to move to the codes before you change the text. Any caller that still matches the text then breaks.
- **Record what is promised.** Write down which behaviours are guaranteed and which are not, and link that note from the places callers look.
- **Plan breaking changes.** Use [versioning](../patterns/distributed/routing/api-versioning.md), deprecation periods and a contract test per consumer, which covers only what that consumer recorded. Request logs show who calls, not which response fields, order or error text they use. Count reads per field only where requests name their fields, as in GraphQL. Elsewhere, make the change in the sandbox first and ask the callers in the logs.
- **Review check.** For each diff, ask whether it changes order, timing, error text, field names, defaults or extra fields the docs never promised. If so, find who relies on it before you merge. If you cannot list every caller, plan it as a breaking change.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Shuffle unordered results in the test sandbox** — Your search API documents results as unordered, but an index returns them sorted by id. Shuffle them in the sandbox client teams test against. A team that reads the first result as the oldest record will probably see wrong records within a few test runs.

  ```typescript
  function search(q: Query): Result[] {
    const rows = index.lookup(q);
    // Order is not promised, so do not let it look stable.
    return env.sandbox ? shuffle(rows) : rows;
  }
  ```

- **Give every error a stable code** — Return a code such as USER_NOT_FOUND beside the message, and document the code as the contract. Callers who branch on the code survive a reword or translation, and only those still matching the text break. Without it, someone matches on the text, and your next wording fix is a breaking change.

- **Return a narrow type, not your internal object** — Map the internal record to a response type that carries only the fields you promise. A field callers never see is a field nobody can depend on. You keep the freedom to rename or drop internal fields.

- **Run contract tests before you change behaviour** — Before the database upgrade, start a copy of the search API on the new version. Run each client team's contract tests against it. A test that fails on result order names a team that relies on it, so you warn that team first. A run with no failures can still miss teams that recorded nothing, so keep the sandbox shuffle as well.

### Bad
<!--meta polarity=bad-->

- **Trust the documentation to set the contract** — You write "results are unordered" and treat that as the full interface. Say that over 4 years, 3 of 40 client teams start reading the first result as the oldest record. A database upgrade changes the plan, the order flips, and those three teams see wrong data. The docs were right and the callers still broke, because they relied on what they saw.
- **Call a change safe because the docs did not mention it** — You remove an undocumented field or make a slow call faster. You ship it without a new version. With enough users, somebody has read the field or the timing, and their code breaks on a change you classed as internal. Ask who reads it before you ship, and weigh a new version against how many callers you have.
- **Blame the callers who broke** — You close the bug reports as "you relied on unpromised behaviour". The callers are still down. Pointing at the docs restores nothing. Shrink what callers can observe and make unpromised behaviour vary before they start depending on it, so fewer of the next reports reach you.

## Use cases
<!--meta block=usecases-->

- **Swapping the database or index under a query API** — A new query plan can change the result order, even when the contract promises none. Run callers' contract tests on the new version before you ship the upgrade.
- **Rewording or translating error messages** — Callers who match on error text break on a wording change. Add stable codes first, give callers time to move to them, then change the text.
- **Removing an undocumented response field** — A field you never promised can still be read by some caller. Drop it in the sandbox first, and ask the callers that your request logs list. Count its reads only if requests name their fields, as in GraphQL.
- **Making a call faster, slower or asynchronous** — Timing is observable, so a caller may rely on it. Treat a timing change as a possible break for callers that assume it.
- **Changing a default value** — A default is observable behaviour too. Callers who never set the option depend on the old value, and a new default changes their results without warning.
- **Designing an API that many teams will call** — Decide what callers can observe before the first release. With enough callers, somebody depends on each behaviour you expose. A later change then costs a search for those callers or a new version.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — an unpromised order that callers start to rely on, and a sandbox that shows them"
// Before: the docs say "unordered", but the array happens to come back sorted by id.
function listUsers(db: Db): User[] {
  return db.query("SELECT id, name, created FROM users"); // today: id order, by accident of the index
}
// A caller takes users[0] as "the oldest". It works for years, then an index change breaks it.

// After: the sandbox makes the unpromised order unreliable, and the promised one is explicit.
function listUsers(db: Db, opts: { order?: "id" | "created" } = {}): User[] {
  const rows = db.query("SELECT id, name, created FROM users");
  if (opts.order) return sortBy(rows, opts.order);   // order only when asked for
  // Production keeps its accidental order, so callers must run their tests against the sandbox.
  return process.env.API_ENV === "sandbox" ? shuffle(rows) : rows; // their tests show hidden reliance
}
```

## Taken too far
<!--meta block=overreach-->

Hyrum's Law does not mean that you must freeze every observable behaviour. An API where no detail may ever change cannot be fixed, sped up or made safer. The law is a reason to choose which surface to protect, not a ban on change. Treating every accidental behaviour as a promise leaves you with promises you never meant to make.

Spend the effort in proportion to your user base. For an internal helper with three callers, search the code for them and tell their owners about the change. A public library with thousands of users needs the narrow surface, the deliberate variation and the deprecation path. Applying the public-library discipline to a private module costs shuffles, wrappers and versions for callers you could simply update.

## Sources and cases
<!--meta block=wild-->

- **[protobuf-go protojson random whitespace](https://go.googlesource.com/protobuf/+/582ab3de426ef0758666e018b422dd20390f7f26%5E%21/)** — Google, 2019; adds random spaces to JSON output, to deter users from comparing it byte for byte. {#wild-protojson-random-whitespace}
- **[All means are fair except solving the problem](https://www.yosefk.com/blog/all-means-are-fair-except-solving-the-problem.html)** — Yossi Kreinin, 2026; says the law holds because callers will not fix their code. {#wild-all-means-are-fair}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Postel's Law](./postels-law.md) — With enough callers, somebody depends on every observable behaviour, even on malformed input that a tolerant reader accepts
- [API Versioning](../patterns/distributed/routing/api-versioning.md) — A change that keeps the documented contract can still break callers, so versions need a deliberate policy
- [Contract Testing](../patterns/testing/contract-testing.md) — Callers use more than the documented contract, so test what consumers really use
- [Encapsulation](./encapsulation.md) — Callers depend on whatever leaks out of an interface, so expose less
- [Principle of Least Astonishment](./least-astonishment.md) — Callers come to depend on surprising behaviour too, so remove a surprise before many callers use it
- [Convention over Configuration](./convention-over-configuration.md) — Defaults are observable behaviour too, so a convention is a dependency to keep stable.
- [Message Encoding](../patterns/messaging/message-encoding.md) — Field names and shape are observable, so agree what may change

<!-- relationships:end -->
