---
title: Intercepting Validator
description: Validates and sanitizes input before it reaches logic
area: security
owner: Oleksandr Derechei
tags: [security, validation, boundaries, separation-of-concerns]
status: stable
aliases: [input validation, request validation, validation filter, validation middleware, input validator]
solves: [a user typed a quote character into a search box and broke everything downstream, every controller starts with twenty lines checking that fields are not empty or too long, a request with a missing field exploded deep in the domain code with a useless stack trace, we tightened a length limit on one endpoint and forgot the three others taking the same payload, people skip my nice client-side checks by calling the API directly with curl]
asks: [How do I reject malformed or oversized payloads in one central place before any handler runs?, What is the approach where a checkpoint in front of the application inspects incoming data and turns away bad values?, How do I stop people from sending junk in my forms before it gets into the rest of my program?, "Should schema and length rules for parameters, headers and uploads run in a filter chain before controllers dispatch?"]
---

# Intercepting Validator

Places a dedicated checkpoint between untrusted input and business logic. A request that breaks a rule is rejected before it reaches code that assumes clean data.

## What it is
<!--meta block=description-->

An intercepting validator is a checkpoint in front of business logic that inspects every incoming request before it proceeds. Validation is split into validator objects, often one per concern, that a controller or filter invokes before dispatching. A request that fails any rule is rejected on the spot, so bad input never reaches domain code. The rules live in one place, testable and auditable apart from the logic.

## Explained
<!--meta block=explain-->

Run a chain of rules on every incoming request and reject bad input before any handler sees it. Form fields, query parameters, headers and uploads all come from outside your control. A handler that trusts them is open to injected commands, oversized values and malformed data. Choose it over checks written inside each handler when many endpoints take input. A rule added once then applies everywhere, and every rejection is logged in one place.

- **Per-request overhead.** Every request pays for the chain; keep rules cheap and run the quickest first.
- **Rule drift.** Rules diverge from what the logic expects, rejecting good input or passing bad; test them against the handlers they guard.
- **False safety.** Passing the gate does not make input safe downstream; still use parameterised queries and encode output.
- **Rule sprawl.** One big rule set becomes a second program of special cases; keep each rule small and separate.

**Example.** A signup form takes a username that must match 3 to 20 letters, digits or underscores. An attacker sends admin'-- hoping to cut off the rest of a login query. The validator rejects it with a 400 before any database call. A search box, however, must accept free text, quotes included, so it passes the validator. The parameterised query is what stops an injection there: the value reaches the database as data, never as part of the command. The cost appears when product decides usernames may contain a dot: you must change both the rule and the handler that assumed no dots.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does a bad field get stopped? At step 5, inside the gate, so step 6 hands business logic only input that passed every rule and no handler repeats the check; passing is not proof of safety."
flowchart LR
    Cl["Client"]:::ext
    Rules[("Rule set")]
    subgraph Gate["One choke point every request crosses"]
        F["Request filter"]
        V1["Size and encoding check"]
        V2["Shape and type check"]
    end
    BL["Business logic"]
    Cl -->|"1 request with untrusted fields"| F
    Rules -->|"2 the rules the chain enforces"| F
    F -->|"3 run the chain, cheapest first"| V1
    V1 -->|"4 passed, next concern"| V2
    V1 -->|"5 failed: 4xx, nothing dispatched"| Cl
    V2 -->|"5 failed: 4xx, nothing dispatched"| Cl
    V2 -->|"6 every rule passed"| BL
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Programmatic validators** — Validation rules are written directly in code as a chain of validator objects. Each object tests one concern, such as presence, type, length or format, and the chain stops at the first failure.
- **Declarative validators** — Rules are expressed as configuration or schema — annotations, a JSON Schema, an XML rule set. Annotations keep each rule beside its type but ship with the code; a schema or rule file loaded at runtime can change without a redeploy.
- **Allow-list or deny-list** — An allow-list rejects anything not described as good. A deny-list of known-bad patterns passes any new variant until someone adds it.
- **Client- and server-paired validation** — Client-side checks give fast feedback and cut round trips, but a direct call to the API bypasses them. Only the server-side interceptor enforces the rule.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Centralizes validation logic** in one place instead of scattering ad hoc checks across handlers.
- **Stops malformed or malicious input** — injection payloads, oversized fields, bad encodings — before business logic ever sees it.
- **Reusable across endpoints**; a new rule is added once and applies everywhere the chain runs.
- **Gives a single point** to log and audit what was rejected, and why.

### Cons
<!--meta polarity=con-->

- **Adds a layer every request pays** for, even the vast majority that are already valid.
- **Rules can drift out** of sync with what business logic actually needs, producing false positives or false negatives.
- **Rule chain becomes a monolith** — special cases pile up into a second program.
- **Passing the gate is not proof** of safety further down — it does not replace parameterized queries or output encoding.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Input arrives from an untrusted source** — a public API, a web form, an upload, request headers.
- **Multiple endpoints share the same validation rules** and duplicating the checks by hand is error-prone.
- **You need one enforced choke point for format**, size, and encoding rules before anything is dispatched.

### Avoid when
<!--meta polarity=avoid-->

- **The input is already fully trusted and internal**, with no crossing of a trust boundary.
- **The check needs deep business context** that only the domain logic itself can evaluate correctly.
- **A neighboring pattern already** validates the same request earlier, such as the [Gatekeeper](../distributed/routing/gatekeeper.md) or [API Gateway](../distributed/routing/api-gateway.md), and this service sits inside the same trust boundary. A service across a different boundary must still validate.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One username rule ahead of every handler** — Signup, profile edit and invite all take a username. Put the 3-to-20 letters, digits or underscores rule in one validator that runs before each handler. An input like admin'-- gets a 400 before any database call. When usernames may later contain a dot, you change one rule and the handlers that assumed no dots. No endpoint is left on the old rule.

  ```typescript
  type Rule = (req: Req) => string | null;

  const username: Rule = ({ body }) =>
    typeof body?.username === "string" && /^[A-Za-z0-9_]{3,20}$/.test(body.username)
      ? null : "username";

  function validate(rules: Rule[]) {
    return (req: Req, res: Res, next: () => void) => {
      for (const rule of rules) {
        const failed = rule(req);
        if (failed) return res.status(400).json({ field: failed });
      }
      next();
    };
  }
  ```

- **Small rules in a chain, cheapest first** — Write one [validator per concern](../gof/behavioral/chain-of-responsibility.md): presence, type, length, format. Run the length check before the costlier format check, so an oversized field is rejected without paying for the rest. Keep each rule small enough to test alone against the handler it guards. The chain then does not grow into a second program of special cases.

- **Allow-list the shape, still parameterise the query** — Validate a username against the shape it must have, so anything unexpected is rejected. A search box must accept quotes, so free text passes the validator. The parameterised query stops injection there, because the value reaches the database as data. Treat the gate as one [layer](../../principles/defense-in-depth.md), and keep output encoding and parameterised queries behind it.

- **Every rejection logged in one place** — Every request crosses the same checkpoint. Write each rejection and the rule that fired to a [secure log](secure-logger.md). Probing attempts then show up as a run of rejections in one record. Checks scattered across handlers log only where each handler remembers to, so the same run is split or missing.

### Bad
<!--meta polarity=bad-->

- **Trusting the gate downstream** — A handler builds its SQL by string concatenation because the search text already passed the validator. Free text must allow quotes, so the validator cannot reject an injection payload there. Passing the gate is not proof of safety further down. Only the parameterised query keeps the value data instead of command.
- **Business rules moved into the validator** — The validator checks whether an order fits the customer's account limits. That check needs domain context only the domain logic holds, so the validator copies it and drifts out of sync. Good orders get rejected and bad ones pass. Keep format, size and encoding at the gate, and leave decisions on domain state to the domain code.
- **A deny-list of known-bad strings** — The validator rejects input that matches a list of known attack patterns. A new variant is not on the list until someone adds it, so it passes meanwhile. You keep adding entries and the rule set sprawls into special cases. Validate against an allow-list of known-good shapes instead, which rejects anything unexpected.
- **Browser checks as the only check** — A form validates its fields in the browser, and the server skips its own check. Anyone calling the endpoint directly bypasses the browser, so the rule never applies. Keep client-side checks for fast feedback. Enforce the rule on the server, at the interceptor.

## Use cases
<!--meta block=usecases-->

- **A public signup or login form** — Every field comes from outside your control. Reject a malformed username or an oversized value with a 400 before any database call. The handler then sees only values that meet the format and size rules. Free text still needs parameterised queries.
- **Many endpoints taking the same fields** — Several handlers accept the same inputs. One rule chain replaces checks duplicated by hand. A rule added once applies to every endpoint the chain runs in front of.
- **Uploads and request headers** — Enforce size, format and encoding limits at one choke point before anything is dispatched. An oversized upload or a badly encoded header is rejected before a handler spends work on it.
- **A service across a different trust boundary from the gateway** — The [API gateway](../distributed/routing/api-gateway.md) validates at the edge, but your service trusts different callers. Validate again at the service, because the gateway's check covers only its own boundary. Inside the same boundary, skip the second check.
- **An audit trail of rejected input** — You need to show what was rejected and why. Send each rejection to a [secure logger](secure-logger.md), so the record lives in one place instead of in every handler.
- **Functions after the gate re-checking the same fields** — Each function past the validator checks the username again. Parse input that passes into a strict type, so later functions need not re-check its shape. The [type](../../principles/make-illegal-states-unrepresentable.md) carries the format check only; parameterised queries and output encoding still apply.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a validator chain guarding a handler"
class ValidationError extends Error {}

type Rule<T> = (input: T) => string | null; // returns an error message, or null

class ValidationChain<T> {
  constructor(private readonly rules: Rule<T>[]) {}

  run(input: T): T {
    for (const rule of this.rules) {
      const error = rule(input);
      if (error) throw new ValidationError(error); // reject on first failure
    }
    return input; // only reaches here once every rule has passed
  }
}

interface SignupRequest { email: string; age: number; }

const signupValidator = new ValidationChain<SignupRequest>([
  (r) => (typeof r.email === "string" && r.email.length <= 254 ? null : "email missing or too long"), // cap length before the regex runs (RFC 5321 limits an address to 254 characters)
  (r) => (/^[^@]+@[^@]+\.[^@]+$/.test(r.email) ? null : "invalid email"),
  (r) => (typeof r.age === "number" && r.age >= 13 ? null : "must be 13 or older"),
]);

function handleSignup(raw: unknown) {
  const req = signupValidator.run(raw as SignupRequest); // intercepted here; raw as SignupRequest stands in for parsing, parse raw first in real code
  return createAccount(req); // business logic never sees invalid input
}
```

## In the wild
<!--meta block=wild-->

- **Pydantic in FastAPI** — v2, required by current FastAPI; parses each body into a declared model before the endpoint runs, rejecting mismatches with 422. {#wild-pydantic-fastapi}
- **Hibernate Validator (Bean Validation)** — 9.0, 2025; Spring runs it on a controller's @Valid request body, checking @NotNull, @Size and @Pattern on the fields. {#wild-hibernate-validator}
- **express-validator** — 7.x, current; chains body() and check() rules as Express middleware ahead of the handler, which reads validationResult(req) to reject. {#wild-express-validator}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Payload and field size limits** — Caps on request body size, nesting depth, field length and array count. Cap body size before parsing and nesting depth in the parser. Check field length and array count in the parser or right after it, before other rules. Too low rejects legitimate large inputs; absent, an attacker can exhaust memory or CPU with an oversized or deeply nested payload. Set each cap from the largest legitimate payload seen in logs, plus headroom. Enforce the body-size cap at the edge or in the server config.
- **Allow-list or deny-list strictness** — Whether rules accept only known-good shapes or reject known-bad patterns. An allow-list can reject unusual good input; a deny-list passes each new attack variant until someone adds it. Default to an allow-list.
- **Reject-unknown-fields mode** — Whether a payload carrying fields the schema does not declare is rejected or silently dropped. Strict rejection surfaces client drift and mass-assignment attempts; lenient mode is more forgiving but hides them. Pydantic rejects with `extra="forbid"`.
- **Error-response verbosity** — How much a rejection tells the caller. Detailed field-level errors help legitimate clients, but they also show an attacker exactly what the validator expects. Terse errors reveal less but are harder to integrate against.

### Signals to watch
<!--meta polarity=signal-->

- **Validation rejection rate** — Share of requests bounced at the gate (the 4xx/422 rate). A sudden spike is either an attack probing inputs or a validator rule that has drifted out of sync with a legitimate client change.
- **Rejections by rule / field** — Which specific rule or field is doing the rejecting. A single field dominating the rejections points at either a client contract mismatch or a targeted probe.
- **Added validation latency (p99)** — Per-request time the validator chain adds before dispatch. Complex regexes or large payloads raise it, and a regex under attack causes a sudden, large rise.

### Failure modes under load
<!--meta polarity=failure-->

- **Rules drift from downstream expectations** — The validator and the business logic disagree about what is valid. Rules that are too strict reject good traffic. Rules that are too lax pass input the logic cannot handle.
- **Deny-list gap lets a payload through** — A deny-list misses a new encoding or injection variant. The malformed input passes the gate and reaches domain code, which assumes it was already checked.
- **Catastrophic regex backtracking (ReDoS)** — A validation regex with nested quantifiers hits exponential backtracking on a crafted string, pinning a CPU. The validator meant to protect the system becomes the denial-of-service vector.
- **Client-side-only reliance** — Validation runs in the browser for user experience (UX) but is not repeated on the server. A direct call to the API bypasses the check, so nothing enforces the rule.

### Readiness checklist
<!--meta polarity=check-->

- Enforce every rule server-side; treat client-side validation as UX only, never as the enforcement point.
- Prefer allow-listing known-good shapes over deny-listing known-bad patterns.
- Cap body size before parsing and nesting depth in the parser. Check field length and array count no later than right after parsing, before other rules.
- Confirm passing the validator does not substitute for parameterized queries and output encoding downstream.
- Review validation regexes for catastrophic backtracking on adversarial input, or bound their execution.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Auth & Access](../../themes/auth-and-access.md) — Reject bad input before it reaches logic {#fluency-auth-and-access}
- [API Design](../../themes/api-design.md) — Reject malformed and hostile input at the edge {#fluency-api-design}
- [Securing Availability](../../themes/securing-availability.md) — Stop malformed input from becoming load {#fluency-securing-availability}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Gatekeeper](../distributed/routing/gatekeeper.md) — Screen before forwarding
- [API Gateway](../distributed/routing/api-gateway.md) — Validate input at the edge
- [Secure Logger](./secure-logger.md) — Rejections become audit records instead of vanishing
- [Chain of Responsibility](../gof/behavioral/chain-of-responsibility.md) — Chained validators are one link per concern
- [Fail Fast](../../principles/fail-fast.md) — Validating at the edge is fail-fast made concrete
- [Postel's Law](../../principles/postels-law.md) — Enforces the strict half at the point of entry
- [Quarantine](./quarantine.md) — Validates data crossing the wire; quarantine validates code crossing into the build
- [Defense in Depth](../../principles/defense-in-depth.md) — The validator is one layer; the service behind it still needs parameterised queries and output encoding.
- [Authorization Enforcer (RBAC)](./authorization-enforcer.md) — Once input is valid, the authorization enforcer decides what that caller may do with it.
- [Make Illegal States Unrepresentable](../../principles/make-illegal-states-unrepresentable.md) — Once input passes, the strict type keeps every later function from re-checking it.
- [Single Access Point](./single-access-point.md) — Runs its rule chain at the one choke point every request crosses.

**Implemented by**

- [Networking](../../capabilities/networking.md) — A managed web application firewall (WAF) applies rule sets to every request before it reaches the application, so the checks exist even on the endpoint whose handler forgot them.

<!-- relationships:end -->
