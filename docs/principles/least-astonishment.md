---
title: Principle of Least Astonishment
description: Behave the way the people using your code already expect
area: principles-craft
owner: Oleksandr Derechei
tags: [api-design, readability, maintainability]
status: stable
aliases: [POLA, POLS, Principle of Least Surprise, Rule of Least Surprise, least surprise, least astonishment rule]
solves: [every new person on the team gets caught by the same weird behaviour in our helper, the method is called get-something but it also writes to the database, callers keep passing the arguments in the wrong order because nothing about the signature suggests it, our library does something clever behind the scenes and people only find out during an incident, review comments on this file keep saying I did not expect that]
asks: ["How do I choose a function's name, defaults and side effects so callers guess correctly what it does?", What is the design rule that says software should act as its users would predict?, "Why do people keep getting confused by what my function does, and how do I make it obvious?", Our findUser call silently inserts a row when nothing matches; should we rename it or split the API?]
---

# Principle of Least Astonishment

Names, signatures, defaults and side effects match what the intended users already assume. A caller can then predict what a call does without reading its source. Where behaviour and expectation disagree, change the behaviour or the name, unless the expected behaviour is unsafe.

## What it says
<!--meta block=description-->

Make a thing behave the way its users already expect. Where behaviour and expectation disagree, change the behaviour or the name. A documentation warning reaches only those who read it. In a 1968 talk on Programming Language One, Michael Sykes cites the "law of least astonishment". Eric Raymond's The Art of Unix Programming (2003) says "do the least surprising thing". Expectations come from language and codebase conventions. The principle governs names, signatures, defaults and side effects, not the code inside.

## Explained
<!--meta block=explain-->

Callers often predict what a call does from its name and signature, without opening the source. They see getBalance(), assume it only reads a value, and write a retry loop around it. The principle of least astonishment asks you to make that prediction correct. Expectation belongs to an audience, so first name whose it is. What is obvious in one language can astonish a newcomer from another. Rank the principle below correctness and safety. Where the expected behaviour is the unsafe one, ship the safe default and make callers ask for the other by name. The lasting cost is conservatism, because the principle favours what already exists, even a convention that is wrong. When you must break an expectation, make sure that callers notice. Use a new name or, where a compiler checks the calls, a required argument or an incompatible type.

**Example.** A function named findUser(id) also creates the user when none exists. A caller checks findUser(id) == null to detect a missing account before sign-up and never sees a null. A typo in an id adds a new account with no error. The fix splits the function: findUser only reads, and a separate getOrCreateUser says what it does. The team also widens findUser's return type to allow null. Under TypeScript's strictNullChecks, a caller that uses the result as a user without a check then fails to compile. The cost is an edit at each of those calls. A caller that ignored the result, and only wanted the account created, still compiles. The team must search for those calls.

## Why it helps
<!--meta block=rationale-->

JavaScript's `[10, 9, 1].sort()` returns `[1, 10, 9]`, because the default compares numbers as strings, and a caller who predicted a numeric sort has a bug. A correct prediction costs the caller nothing, and a wrong one is a defect. The name and the defaults decide which is more likely.

An interface that matches convention leaves a caller few facts to check. Each deviation adds one, which the caller learns only from the documentation, the source or an incident. The author already knows the exception and pays nothing for it, so surprising behaviour can pass review. The cost comes later, to somebody else. It also spreads: a reader who was surprised once can stop trusting the interface, and then opens the source of other calls too.

## Applying it
<!--meta block=applying-->

Let the name, the signature and the defaults tell the caller what the code does:

- Name for the effect, not the implementation. A function whose name promises only a read (`get`, `find`, `is`) must not change what a caller can observe later. For example, it must not write a record or send an email.
- Follow the local convention before your own preference: the language's idioms, the framework's lifecycle, the argument order the rest of your API already uses. One inconsistent signature can cost each new caller a lookup.
- Make the mistake hard to write. A caller can swap two adjacent arguments of the same type with no error. Where their order matters, use named parameters, or types that the compiler keeps apart, instead of documenting the order.
- Default to what most callers expect, and to the safe option where those differ. A caller who does not know that the option exists gets the default.
- Do not hide what a call does, such as a silent retry, a background write or an ignored error. If a hidden retry repeats a payment, the caller cannot see from the result that it ran twice.
- When established behaviour has to change, add a new name and deprecate the old one, so callers can move at upgrade time. Or, where a compiler checks the calls, change the return type to an incompatible one. With the same name and type, callers that relied on the old behaviour break with no warning.
- An interface with clients in several languages has no single convention to match. Generate each client from one specification, then adapt it to the idioms of its language.
- Check it in review. Flag a function whose name promises only a read and whose body causes an effect that a caller can observe later. Flag two adjacent arguments of the same type whose order matters. Flag a catch that returns a default and does not report the error.

The test is cheap. Show only the name and the signature to someone from your audience who has not seen the code, and ask what the call does. Where the answer is wrong, you have found the astonishment.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Give the side effect its own name.** — A lookup function also creates a record when none exists. Split it: the lookup only reads, and a second function named for get-or-create does the write. Move the callers that need the write to it. A caller who looks up a missing record now learns that it is missing, and a mistyped id no longer adds a stray account.
- **Break an expectation loudly when you must break it.** — You change what an existing function returns. In a statically typed language, change its return type to one that the compiler rejects where the old type is expected. Callers that use the result as the old type then fail to compile. In other languages, use a new name.
- **Ship the safe default and make the risky one ask by name.** — Where the behaviour callers expect is the unsafe one, safety wins. Keep the safe behaviour as the default and expose the other through a separately named option. A caller who wants the risk has to name it, so the choice is visible in the code.
- **Replace positional arguments with named steps.** — A constructor takes two values of the same type in a row. Callers can swap them without any error. Named steps or named parameters make each value say what it is. A reviewer can then see a swap.

### Bad
<!--meta polarity=bad-->

- **A read-named method that writes.** — A method named like a getter also adds a record. Callers assume it only reads, so they wrap it in a retry loop. When a reply is lost, the retry adds a second record. Nothing in the name warned them.
- **A documentation warning instead of a behaviour change.** — The team knows the function surprises people and adds a warning to its docs. The warning reaches only readers who look it up. A caller who trusts the name has no reason to look, so the incident can still happen. Change the behaviour or the name instead.
- **Same name and type, new behaviour.** — A function keeps its name and signature while what it does changes. Some callers depend on what it actually did, not on what the documentation said. Each of them breaks with no compile error and no warning.
- **Keeping a familiar but unsafe default.** — A team keeps a risky default because it is what users already expect. Ranking familiarity above safety ships the risk to every caller who never changes the default.

## Use cases
<!--meta block=usecases-->

- **Naming a public function or method.** — Callers predict behaviour from the name and signature without opening the source. Pick names that say whether the call reads or writes, so a caller knows before adding a retry whether it might repeat a write.
- **Choosing defaults for a library or tool.** — Match the default to what your audience already expects, and name that audience first. Where the expected option is the unsafe one, ship the safe default instead.
- **Changing a function other teams already call.** — Some callers depend on what the function actually does today, documented or not. Use a new name or, where a compiler checks the calls, a required argument or an incompatible type. Callers can then adapt at upgrade time.
- **Wrapping a subsystem behind a simpler interface.** — A simplified front door helps only when it behaves as its names promise. Check that each entry point does what a caller would guess from its name alone.
- **Building tools that operators run under pressure.** — An operator in an incident has little time to read the source. When commands and flags behave as their names suggest, the operator can predict the result before running a command.
- **Reviewing a change for hidden side effects.** — Look for calls with a read-only name that write, and for defaults that changed. Look also for adjacent arguments of the same type that a caller can swap.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — findUser that creates, then split by what the name promises"
// Before: a read-named function that writes.
function findUser(id: string): User {
  return users.get(id) ?? users.create(id);   // a typo in id adds an account
}

// After: the name says what it does, and the type says a user may be missing.
function findUser(id: string): User | null {
  return users.get(id) ?? null;
}
function getOrCreateUser(id: string): User {
  return findUser(id) ?? users.create(id);
}
// Under strictNullChecks, a caller that uses the result as a User without a check no longer compiles.
// A caller that ignores the result still compiles: search for it, and move it to getOrCreateUser.
```

## Taken too far
<!--meta block=overreach-->

Least astonishment is an argument about habits, and habits are sometimes wrong. Followed without exception, it preserves whatever the codebase already does. If most flags in a codebase are negative, such as `disableCache`, it asks for one more negative flag, even where readers misread them.

Used as a veto, it also blocks a better design because it is new. A new model can surprise each user at first and then become familiar. A worse model costs its users something for as long as they use it. So compare how long each cost lasts. If the surprise ends once users learn the new model, and the old one keeps causing errors, change it, under a new name.

## Sources and cases
<!--meta block=wild-->

- **[typescript-eslint require-array-sort-compare](https://typescript-eslint.io/rules/require-array-sort-compare/)** — 2019, v1.4.0; reports a sort with no compare function, which then orders numbers as text; skips string arrays by default. {#wild-require-array-sort-compare}
- **[Intuitive Equals Familiar](https://asktog.com/papers/raskinintuit.html)** — Jef Raskin, Communications of the Association for Computing Machinery, 1994; argues a better design must differ from the familiar one. {#wild-intuitive-equals-familiar}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Keep It Simple (KISS)](./kiss.md) — A simple design gives a reader fewer cases to predict, but an unfamiliar one can still surprise
- [Facade](../patterns/gof/structural/facade.md) — A facade helps only if it behaves as its name promises
- [Builder](../patterns/gof/creational/builder.md) — Named steps show which value is which, so a reviewer can see two swapped arguments
- [Idempotency](../patterns/messaging/idempotency.md) — Callers often retry a call that timed out; an idempotent one adds no second effect to surprise them
- [Design for Operations](./design-for-operations.md) — An operator who cannot read the source depends on commands that do what their names say
- [Convention over Configuration](./convention-over-configuration.md) — Users do not have to look up a default that is already what they expect
- [Command-Query Separation](./command-query-separation.md) — A read-only name on a method that writes astonishes its callers; command-query separation keeps reads and writes in separate methods
- [Hyrum's Law](./hyrums-law.md) — Callers depend on whatever you actually do, so a same-name behaviour change breaks them.

<!-- relationships:end -->
