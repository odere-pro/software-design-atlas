---
title: Fail Fast
description: Stop at the first broken assumption instead of running on with bad state
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, error-handling, validation, boundaries]
status: stable
aliases: [fail early, fail loudly, crash early, fail-fast principle, validate at the boundary]
solves: [a bad value from one API call surfaces as a null pointer three services later, the stack trace points at code that has nothing to do with the actual mistake, we shipped a config typo and only found out a week later when the numbers looked odd, half the rows in yesterday's import are garbage and I cannot tell where they came from, the service starts up healthy with a missing environment variable and dies on the first real request]
asks: ["How do I make my program reject wrong input immediately, with an error that names the faulty field?", "What is the rule called that says software should halt immediately when something is wrong, not limp along?", "Should my program stop right away when something looks wrong, or try to keep going?", "Should we assert invariants and check configuration at boot, rather than let corrupt values propagate downstream?"]
favourite: true
---

# Fail Fast

Check what you assume as early as you can check it, and stop loudly when a check fails. If the work carries on past a violated assumption, the failure can come later, in a place that can no longer explain what went wrong.

## What it says
<!--meta block=description-->

Detect a fault at the earliest point you can, and report it where the context that explains it still exists. The alternative is carrying on with state you no longer trust until something far away reports a symptom instead of a cause. Jim Shore made the case in "Fail Fast", Institute of Electrical and Electronics Engineers (IEEE) Software, 2004.

## Explained
<!--meta block=explain-->

Fail fast means you report a broken assumption at the first point you can, with the field, the value and the caller still attached. A malformed order stopped at the boundary is one rejected request naming the bad field. Failing fast decides where to notice, not what to do next, so the caller may still retry or fall back. Choose it over carrying on when a rejected request is cheaper than a wrong one, such as an unbalanced ledger entry. For a missing thumbnail, serve the page without it. Failing fast costs availability, because a rejected caller gets an error instead of a result. The error does not rule out a retry: after a timeout, the caller can call again if a repeat is safe. Failing a whole batch for one bad record is too wide when the records are independent. Park that record in a dead-letter queue (a holding area someone drains) and let the rest through.

**Example.** A billing job reads 1 million payment records each night. Record 412,008 has a negative amount. If the job carries on, the bad value flows into a total, and the books are off by 90 dollars. Finance finds it 6 days later, not knowing which record did it. If the whole job fails and rolls back, 999,999 good payments wait for a rerun. Instead the amount check rejects that single record at read time with its id and value. It writes the record to a dead-letter table and alerts someone. The job finishes in its usual 40 minutes. The cost is a person who must clear the dead-letter table each morning. Until then, the total leaves out that payment.

## Why it helps
<!--meta block=rationale-->

What a defect costs to diagnose depends mostly on how far it travels before anyone notices. Debugging then starts from the symptom and works backwards through everything the bad value touched.

Stopping early also makes the checks worth something. Where a system halts on the first violated assumption, a clean run shows the checked invariants held on that path; unchecked ones stay unknown. Where it keeps running after a fault, silence means nothing. You cannot tell a run with no problems from a run whose problems were swallowed. Every later diagnosis then starts by rebuilding what the state should have been.

## Applying it
<!--meta block=applying-->

Push each check as early as the information allows:

- Validate at the boundary and reject with the specifics — the field, the value, what was expected. Leave out a value that is secret or personal, such as a password. If no input can skip this check, the code behind it need not repeat it.
- Check configuration at start-up rather than on first use. If a secret is missing, exit with the error or fail the readiness check (the signal that a process can take traffic). No request then reaches that process. A dependency that is down at start-up can come back, so retry it.
- Parse once into a type, then rely on it. If the type can express “non-empty”, “positive” or “already validated” and cannot be built without the check, no illegal value exists past the boundary. Otherwise every call site must check again, and one can forget.
- Assert the invariants you would otherwise write as a comment. Assertions that fire in tests are cheap, but some runtimes can strip them in production. For input, and for each invariant that matters, use an explicit check that throws.
- Never swallow an error to keep going. If the work genuinely must continue, the failed item goes somewhere visible: a dead-letter queue, a quarantine table, a counter with an alert. The failure is then bounded rather than erased.
- At the process boundary, prefer restarting to repairing. A supervisor that brings the process back to a known-good state is more predictable than code that mends state it cannot inspect. This holds only if callers retry and the work is idempotent (a rerun does no harm). Making it idempotent costs design effort. Limit the restarts, because a fault that returns each time needs a person.
- In review, look for code that hides a fault from its caller. Examples are a catch that only logs, a default in a required field and a null returned for an error. Also flag a validation repeated at each call site, because a new call site can miss it.

Put each check at the earliest stage where it can work: compile time, start-up, the request boundary, then the code that uses the value. The earlier the stage, the less work has already run on the bad value.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Reject a malformed order at the boundary** — Check the order where the request enters. Send back one rejection that names the bad field and its value. The caller can fix it and resend. If you let it through, it can become a half-written row. A support ticket can arrive next week, with a stack trace that points to correct code.
- **Park the one bad record and finish the batch** — A nightly billing job reads 1 million payment records, and one has a negative amount. Check the amount at read time, write that record to a dead-letter table with its id and value, and raise one alert. The other 999,999 payments finish in the usual 40 minutes. You pay with a person who clears the dead-letter table each morning.
- **Stop waiting on a dependency that is known to be down** — Put a deadline on every outbound call. An unbounded wait then becomes a prompt failure the caller can act on. The caller can retry if a repeat is safe. Once a circuit breaker has marked the dependency down, fail each call at once until the breaker allows a trial call.
- **Bound the queue and reject when it is full** — Give a work queue a fixed size, and refuse new work once it fills. The producer is refused at once and can slow down or try later. An unbounded queue accepts all work. If work keeps arriving faster than the workers clear it, the queue exhausts memory far from the cause.

### Bad
<!--meta polarity=bad-->

- **Giving up on a fault that would clear** — A call times out once, and the caller gives up. The same input would have succeeded a moment later, so the request failed for nothing. The timeout itself is right: it reports the fault at the deadline. The caller can then retry after a pause, if a repeat is safe. Give up at once on a fault that cannot clear.
- **Failing the whole batch for one bad record** — The billing job stops at record 412,008 because its amount is negative, and rolls back. The fault is caught early and with context, but the scope is too wide: 999,999 good payments wait for a rerun. Fail the record, not the job, by parking it in a dead-letter table.
- **Failing a page because a thumbnail is missing** — The thumbnail is optional, yet its absence throws and the whole page errors. A rejected request costs the reader more than a page with one missing image. Degrade instead, with a fallback, wherever part of the answer is optional or an old answer is nearly as good.
- **Stopping early but reporting a vague error** — The check fires at the right point. The code then rethrows a generic error with no field, value or origin. The caller cannot tell a short fault from bad input, so it cannot decide whether to retry. Send the context with the fault, so the caller can choose what happens next.

## Use cases
<!--meta block=usecases-->

- **Writes where a wrong value costs more than a refusal** — You post an entry to a ledger. An unbalanced entry is worse than a rejected request. Check that debits equal credits before the write, and reject the whole entry if they do not.
- **Jobs that read records from a source you do not control** — A nightly job loads a large batch of independent records. Check each record as you read it. Park a bad one with its id and value, and let the rest through. Otherwise the bad value can surface days later as a wrong total.
- **Outbound calls with no time limit** — Your service calls another over the network. Without a deadline, a hung dependency holds your threads until they run out. With one, the caller gets a prompt failure that it can report, or retry if a repeat is safe.
- **Queues that can fill faster than they drain** — A burst of work arrives faster than workers clear it. Reject work at a fixed bound. The producer can then slow down, and the process does not run out of memory.
- **Rules a type cannot express** — A refund must not exceed the payment, but the type only says that it is a positive amount. Check it when the request arrives and reject it at once, naming the field and the value, so the caller can fix it and resend.
- **Workers that restart on a fault** — A worker hits a broken assumption and a supervisor restarts it. Stop at the fault rather than carrying on with state you no longer trust, and make the rerun idempotent so the restart does no harm. If the same item fails again and again, park it.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a payment record parsed into a positive amount at read time, bad ones parked with id and value"
type Cents = number & { readonly __brand: "Cents" };

class BadRecord extends Error {
  constructor(
    readonly id: string,
    readonly field: string,
    readonly value: unknown,
    readonly expected: string,
  ) {
    super(`record ${id}: ${field}=${String(value)}, expected ${expected}`);
  }
}

// The one intended way to get a Cents. A cast (x as Cents) skips the check, so reject one in review.
export function parseCents(id: string, raw: unknown): Cents {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw <= 0) {
    throw new BadRecord(id, "amount", raw, "positive integer cents");
  }
  return raw as Cents;
}

declare const records: { id: string; amount: unknown }[];
declare const deadLetter: { insert(e: BadRecord): void };
let total = 0;

// Records are independent: a bad one fails alone, and the rest go through.
for (const rec of records) {
  try { total += parseCents(rec.id, rec.amount); }
  catch (e) { if (e instanceof BadRecord) deadLetter.insert(e); else throw e; }
}
```

## Taken too far
<!--meta block=overreach-->

Failing fast means noticing early, not giving up early. Some faults can clear without a change to the input: a timeout, a rate limit, a rolling restart. If every caller gives up on such a fault, users see an outage that a retry could have hidden. So reporting a fault and giving up are two separate steps. The code that finds the fault reports it at once, also when a queue is full or a circuit breaker is open. Its caller then asks whether the identical input could succeed later. If it could not, stop. If it could, back off and retry a limited number of times, but only when a repeat is safe. For example, a payment provider may have taken the money although the call timed out. Without an idempotency key (one id that every attempt sends, so the server drops a duplicate), check what happened before you repeat it.

Granularity is the other trap. One malformed record should fail its own processing, not the batch of a million behind it. Put the failure boundary around the smallest unit that can fail on its own. The two sides of a transfer are one unit. Park the bad unit where someone will see it, and let the rest through. A check that halts the process suits a test harness or a worker that a supervisor restarts. On a public endpoint, a caller can use it for denial of service: one bad input stops the server. There, reject the request and keep the server up.

Decide the trade-off for each path: failing fast improves diagnosability (how easily you find the cause), but the rejected request gets no result. A ledger entry that does not balance should stop its own transaction. A missing profile thumbnail should not take down the page that would otherwise have rendered. The same service can do both, and choosing between them for each path is design work.

## Sources and cases
<!--meta block=wild-->

- **[ESLint no-empty](https://eslint.org/docs/latest/rules/no-empty)** — core rule since 2013; flags an empty `catch` that swallows an error, unless it holds a comment or `allowEmptyCatch` is set. {#wild-eslint-no-empty}
- **[Robustness principle](https://en.wikipedia.org/wiki/Robustness_principle)** — Jon Postel, 1980; "be liberal in what you accept" tolerates malformed input. Request for Comments 9413 warned against that in 2023. {#wild-robustness-principle}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Intercepting Validator](../patterns/security/intercepting-validator.md) — Reject bad input where it enters, before other code uses it
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — A deadline turns an unbounded wait into a prompt failure
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — Once the breaker marks a dependency down, calls fail at once
- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — Set the bad record aside, so only that row fails
- [Design for Self-Healing](./self-healing.md) — Failing fast detects the fault; self-healing then recovers from it
- [Make Illegal States Unrepresentable](./make-illegal-states-unrepresentable.md) — Where a type cannot rule out a bad state, fail fast checks for it at run time and stops at once
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Retry a fault that can clear, if a repeat is safe; give up at once on one that cannot
- [Idempotency](../patterns/messaging/idempotency.md) — Restart-on-fault is only safe if the rerun does no harm.
- [Load Shedding](../patterns/distributed/resilience/load-shedding.md) — A full bounded queue refuses work, as load shedding does
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — A bulkhead refuses calls at once when one dependency has used its share, so other calls keep theirs

**Alternative to**

- [Fallback](../patterns/distributed/resilience/fallback.md) — A fallback returns a lesser answer where fail fast reports the error at once; choose a fallback when part of the answer is optional or an old answer is nearly as good.
- [Null Object](../patterns/gof/extra/null-object.md) — A null object swallows an expected absence instead of stopping at it

**Prevents**

- [Unbounded Queue](../hazards/unbounded-queue.md) — A full bounded queue rejects new work instead of exhausting memory
- [Leaky Abstraction](../hazards/leaky-abstraction.md) — A check at the boundary reports bad input in the caller's own terms, before a lower layer fails with an error of its own
- [Cascading Failure](../hazards/cascading-failure.md) — Callers stop waiting on a slow dependency at a deadline, so it holds their threads only briefly

<!-- relationships:end -->
