---
title: Null Object
description: A do-nothing stand-in instead of a null check
area: gof-extra
owner: Oleksandr Derechei
tags: [low-level-design, polymorphism, readability, error-handling]
status: stable
aliases: [no-op object, null pattern, NoOp, do-nothing object]
solves: [every method starts with three lines of guards before the real work begins, I keep getting crashes because someone forgot to check for nothing again, the same absence check is copy-pasted at forty call sites and one of them is wrong, an optional logger forces me to test it exists before every single call, my business logic is buried under branches that only handle the missing case]
asks: [How do I give callers a harmless default implementation when an optional collaborator is not configured?, What is it called when you pass a dummy that has the same methods but quietly ignores every call?, "Can I use an empty helper that does nothing, so I can stop asking whether it is there?", "Should guests get a mailer with an empty send method, or should the dependency be an Optional that callers unwrap?"]
---

# Null Object

Replaces a null reference with an object that has the same interface and does nothing. Callers drop the guards and treat "absent" as one more valid collaborator.

## What it is
<!--meta block=description-->

Without it, every caller of an optional collaborator repeats an `if (x != null)` guard, and one missed guard crashes the call. A null object is a real object with the same interface whose methods do nothing or return a harmless value. A factory or default returns it instead of null. Callers then run one code path and need no guard for the missing dependency.

## Explained
<!--meta block=explain-->

Swap null for an object that does nothing, and every caller drops its `if (x != null)` guard and keeps one code path. Code that would get null calls the stand-in like any other object. Choose it over a null check when having nothing is a normal state and doing nothing is the correct response. A logger with no output is one case.

- **Silent failure.** A real failure becomes a write that goes nowhere, with no stack trace. Count or log calls where absence would be a surprise.
- **Extra class.** It adds one empty class per interface; where callers must notice and decide on absence, an optional type keeps that branch visible.

**Example.** A checkout sends a receipt through a Mailer. Guests have no email, so the code uses a NullMailer whose send does nothing, and checkout loses its 6 null checks. That works for guests. Then a bug gives registered users a NullMailer too, because their profile lookup failed. 400 receipts are never sent and nothing throws. The fix is to let the lookup throw, and to give each call site its own NullMailer that counts calls under that site's name. The cost is one extra class and a counter.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the null object come from, and why does the caller never branch? The factory returns the real logger or the one shared NullLogger, and the caller calls log() on whichever it gets."
classDiagram
    class Caller {
        +run()
    }
    class LoggerFactory {
        +get() Logger
    }
    class Logger {
        <<interface>>
        +log(msg)
    }
    class FileLogger {
        +log(msg)
    }
    class NullLogger {
        +log(msg)
    }
    Logger <|.. FileLogger : implements
    Logger <|.. NullLogger : implements
    Caller --> LoggerFactory : 1 asks for a logger
    LoggerFactory ..> FileLogger : 2a returns when a sink is configured
    LoggerFactory ..> NullLogger : 2b returns the shared instance otherwise
    Caller --> Logger : 3 calls log(), no null check
    note for NullLogger "log does nothing, returns nothing"
```

## Variations
<!--meta block=variations-->

- **Do-nothing or safe-default** — Some null objects only do nothing. Others return a neutral value, such as an empty collection, a zero or the unchanged input, so later arithmetic and loops still work.
- **Special Case** — Fowler's generalisation: instead of one "nothing" object, return a dedicated object per known condition. UnknownCustomer and MissingUser are two, each with its own behaviour.
- **Shared [singleton](../creational/singleton.md) instance** — When a null object holds no state, one immutable instance can serve every call site, with no new allocation.
- **[Strategy](../behavioral/strategy.md)** — Wire a do-nothing implementation as the default strategy, so a component behaves harmlessly before anyone configures the real algorithm in.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Gets rid of the repetitive null checks** scattered across every caller.
- **Leaves a single code path with no branches** — just call the object and move on.
- **One unchanging instance** serves every call site while the object holds no state, so nothing is allocated per use.
- **Turns "nothing here" into real, testable behaviour** instead of a special case.

### Cons
<!--meta polarity=con-->

- **Can hide real errors**: a missing value quietly turns into a do-nothing call, so the call fails without a trace.
- **Needs a new class** for every interface you want a do-nothing version of.
- **The do-nothing behaviour can surprise callers** who expected a failure.
- **Hides absence from the caller**: code that must act on a missing value cannot see it, and needs an extra test or an optional type.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A collaborator is optional**, and when it is missing the right response is simply to do nothing.
- **The same null check** is copy-pasted across many call sites.
- **You want a safe default** in place before the real dependency is wired in.

### Avoid when
<!--meta polarity=avoid-->

- **A missing value is an error** the caller must notice and handle. Throw, or return an optional type; when each kind of absence needs its own behaviour, use Special Case.
- **The do-nothing behaviour would mask a bug** or silently drop data.
- **There is only one call site**, where a single plain guard is simpler and clearer.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A library that logs without forcing a config on its host** — Attach a do-nothing handler to the library's top-level logger. Python's logging.NullHandler is meant for this. The library then logs unconditionally on one code path. When the host application has configured no logging, every record is discarded and nothing prints. The host keeps full control of its own logging setup.

- **Guest checkout with a do-nothing mailer** — Guests have no email, so hand their checkout a mailer whose send does nothing. Checkout drops its 6 null checks and runs one path for every customer. Keep the null mailer for guests only, so a missing address on a registered account still surfaces as an error.

- **A safe default that returns a neutral value** — Having no discount rules can be a valid state. Then make the null version return an empty list. Callers loop over the result without a branch, because an empty list loops zero times. Where a missing rules source means a misconfiguration, throw instead.

  ```typescript
  interface DiscountRules {
    rulesFor(cartId: string): Rule[];
  }

  const NO_DISCOUNTS: DiscountRules = Object.freeze({
    rulesFor: () => [],
  });

  function rulesSource(configured?: DiscountRules): DiscountRules {
    return configured ?? NO_DISCOUNTS;
  }
  ```

- **One shared instance when it holds no state** — A null object with no state is built once and frozen, and the factory returns it. Every caller shares it, and nothing is allocated per use. A null object that counts calls by call site cannot be shared this way, because the call does not say who made it. The factory then builds one per call site, with that site's tag and the counter.

### Bad
<!--meta polarity=bad-->

- **A failed lookup that falls back to the null mailer** — A bug gives registered users the do-nothing mailer when their profile lookup fails. The result is that 400 receipts are never sent, and nothing throws. The null object turned a real failure into a silent no-op. Let the failed lookup throw, and give each call site its own counting null mailer, so a hit on the registered-user path raises an alert.
- **A do-nothing writer where data must land** — You return a null repository whose save does nothing when the database client is missing. Every write then succeeds from the caller's view and is discarded. Absence here is an error the caller must notice, so throw or return an optional type instead.
- **One null object for several kinds of absence** — You use one empty customer object for both a guest and a deleted account. The two cases need different behaviour, so one of them now gets the wrong answer. Use Special Case: one dedicated object per known condition, each with its own behaviour.
- **A new class to replace a single guard** — Only one call site checks for the missing collaborator. A do-nothing class adds a type to read and maintain in exchange for removing one guard. Keep the plain guard until the same check appears at several call sites.

## Use cases
<!--meta block=usecases-->

- **A shared library that logs** — Your library logs on every path, but the host application decides whether logging is configured. A do-nothing handler lets the library log unconditionally and print nothing when the host has set up no logging.
- **Silencing output without touching call sites** — You want log or console output gone without editing the code that writes it. Swap in a do-nothing sink: the slf4j-nop provider silences all SLF4J output in the process, and a redirect to /dev/null silences one command. The program keeps writing, and the output is discarded.
- **A component that runs before its dependency is wired** — The real implementation is configured later, or not at all in some deployments. Wire a do-nothing default, as the OpenTelemetry API is without an SDK, so the component runs harmlessly until then. Count calls to it where the real one should be wired, so a missed wiring shows up.
- **A fallback default with the same call shape** — A dependency fails, and an empty result is an acceptable answer for the caller. Return a null object such as an empty list as the fallback, so callers keep one call shape. Count each fallback call, so the failure still raises an alert.
- **An optional feature most users never turn on** — An audit hook or notifier is off for most accounts. Give those accounts a do-nothing implementation. The core code then calls the hook on one path, with no null check at each call site.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a null logger as a safe default"
interface Logger {
  info(message: string): void;
  warn(message: string): void;
}

class ConsoleLogger implements Logger {
  info(message: string): void { console.log(`[info] ${message}`); }
  warn(message: string): void { console.warn(`[warn] ${message}`); }
}

// The do-nothing stand-in: same shape, every method an empty body.
// It holds no state, so one frozen instance is shared everywhere.
const NULL_LOGGER: Logger = Object.freeze({
  info(_message: string): void {},
  warn(_message: string): void {},
});

// Logging is optional, so it defaults to the null object.
function processOrder(id: string, logger: Logger = NULL_LOGGER): void {
  // No `if (logger)` guard anywhere below — just call it.
  logger.info(`processing order ${id}`);
  // ... work ...
}

processOrder("A-1");                       // silent — uses NULL_LOGGER
processOrder("A-2", new ConsoleLogger());  // logs to the console
```

## In the wild
<!--meta block=wild-->

- **Python logging.NullHandler** — Stdlib since 3.1. Its `emit()` does nothing, so a library logs unconditionally and prints nothing until the host configures logging. {#wild-python-nullhandler}
- **SLF4J NOPLogger** — The slf4j-nop provider (a binding before 2.0). Every log call does nothing, so the jar silences all output. {#wild-slf4j-nop}
- **OpenTelemetry API** — Tracing stable since 2021. With no SDK installed it records nothing, and instrumented libraries run unchanged. {#wild-opentelemetry-noop-api}
- **/dev/null** — The Unix null device. Writes succeed and are discarded, and reads return end of file. A redirect to it silences a command. {#wild-dev-null}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Shared instance or new each time** — A stateless null object can be a single shared instance.
- **What counts as absent** — Which lookup results become a null object and which stay errors. Expected absence, such as a guest with no email, becomes a null object. A failed or timed-out lookup of something that should exist stays an error.
- **Detection method** — Whether callers may ask if an object is a null object, or never need to. Default to never asking, because a null-test method brings back the branch you removed. Allow it only for the rare caller that must act on absence.

### Signals to watch
<!--meta polarity=signal-->

- **Null checks left in callers** — Null checks on this type that remain in callers mean adoption is partial.
- **Silent no-op counts** — How often the null object handles a call. A rise can mean data is going missing. Unless the call carries a tag, a shared null object cannot know its caller. In that case have the factory build one per call site, with that site's tag and an injected counter. Alert on any hit from a path that should hold a real object, and on a rise over that site's baseline.
- **Wrong-reason absence** — Cases where the null object stood in for an error and not an expected absence. Record the reason where the factory picks the null object, and count the failed-lookup reason.

### Failure modes under load
<!--meta polarity=failure-->

- **Masked failure** — A lookup that failed returns a null object, and work silently does nothing. Log when it is used in a place that needs the real thing.
- **Wrong default** — The null object returns a value the caller then treats as real, such as an empty total.
- **Mixed conventions** — Some methods return null and some return the null object, so callers check both.
- **Broken contract** — The null object breaks the interface contract and a caller crashes on its return value.

### Readiness checklist
<!--meta polarity=check-->

- Every method on the null object returns a safe value for its contract
- Callers have no null checks for this type left
- Places where absence is an error use an exception, not a null object
- A null object that reports no calls is stateless and shared. One that counts calls by call site is built per call site, with its tag and an injected counter.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Return a harmless do-nothing object instead of null. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Strategy](../behavioral/strategy.md) — Null Object is a neutral strategy
- [Singleton](../creational/singleton.md) — A null object with no state needs only one shared instance for every call site
- [Factory Method](../creational/factory-method.md) — A factory hands back the neutral instance instead of a null
- [Liskov Substitution Principle](../../../principles/liskov-substitution.md) — Doing nothing is only a valid substitute where the contract allows nothing as an answer
- [Circuit Breaker](../../distributed/resilience/circuit-breaker.md) — A breaker decides when to serve the stand-in
- [Fallback](../../distributed/resilience/fallback.md) — A fallback's static default, such as an empty list, can be a null object, so callers keep one call shape

**Alternative to**

- [Fail Fast](../../../principles/fail-fast.md) — Where absence is an error, stop at it instead of swallowing it

**Often confused with**

- [Dummy Object](../../testing/dummy-object.md) — Ships in production; a dummy never leaves the test

<!-- relationships:end -->
