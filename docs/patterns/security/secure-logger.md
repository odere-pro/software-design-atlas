---
title: Secure Logger
description: Records events for audit without leaking sensitive data
area: security
owner: Oleksandr Derechei
tags: [security, separation-of-concerns]
status: stable
aliases: [audit logger, log redaction, log masking, audit log, PII scrubbing in logs]
solves: [we found customer passwords sitting in plaintext in our log search tool, a stack trace dumped the whole request object including a card number, an auditor asked who opened this record back in March and I have nothing to show them, our logs ship to a third-party service and I cannot promise there are no secrets in them, anyone with database access could quietly edit the history to hide what they did]
asks: [How do I stop tokens and personal details from being written to our log files?, What is the component called that masks confidential fields and keeps a tamper-resistant record of who did what?, How can I keep notes of what users did without saving their private information?, "Should our logging wrapper use a field allowlist, strip newlines against log forging and write to append-only storage?"]
favourite: true
---

# Secure Logger

Captures the events an audit trail needs — who did what, when — while masking or stripping the passwords, tokens, and personal data that should never survive into a log file.

## What it is
<!--meta block=description-->

A secure logger is the one component that decides what gets written down and what gets masked, so call sites stop deciding. Code hands it a structured event (actor, action, target, metadata); it applies a sensitivity policy, masks anything that must not leave the process in the clear, and writes to an append-only, access-controlled store. It closes two gaps: secrets copied verbatim into a weakly protected aggregator, and missing records of who did what.

## Explained
<!--meta block=explain-->

Every security-relevant event passes through one function that takes a structured event (who, what, on which target) and masks or drops sensitive fields before anything is written. Without it, every call site decides alone what to write, and a debugging line that prints the whole request puts a password in a log that far more people can read than the database. Choose it over trusting each developer to remember, because the decision is then made once and call sites cannot override it.

- **Allowlist upkeep.** A denylist (banned fields) misses new secrets; allow only named fields and mask the rest, and add each new field.
- **Lost detail.** Redaction can remove what an investigator needs; log stable ids in place of identities.
- **Bypass.** One stray console.log skips it; add a lint rule that bans it.
- **Log forging.** Outside text with line breaks can forge entries; strip control characters on the way in.

**Example.** A login handler used to run console.log(request). The request holds the password and a session token, and the log aggregator is readable by 200 engineers while the database is open to 5. After the change, the handler calls audit with userId, ip and outcome, the only three fields on its allowlist. The password is not on the allowlist, so it is masked as \[REDACTED\]. An attacker who submits the username bob followed by a line break and a fake success entry has the line break stripped, so the log shows one entry. The cost is upkeep: a new field stays invisible in logs until someone adds it. The sketch below shows the denylist form; an allowlist inverts its test.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a password typed into a login form stay out of the log aggregator? Every record reaches a sink through step 3, so masking is decided once instead of at every call site."
flowchart LR
    App["Application code"]
    subgraph Gate["One chokepoint — nothing reaches a sink unmasked"]
        SLog["Secure logger"]
        Pol[("Sensitivity policy")]
    end
    Store[("Append-only audit store")]
    Agg["Log aggregator"]:::ext
    App -->|"1 structured event: actor, action, target"| SLog
    SLog -->|"2 look up each field"| Pol
    SLog -->|"3 mask or tokenize, then append"| Store
    Store -->|"4 ship onward"| Agg
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Which fields leave the process unmasked? Only those the sensitivity policy does not match: each field is checked at write time, before any sink sees it, not cleaned up after the fact."
flowchart LR
    EV["Raw event, request, or exception"] -->|"emitted"| SL["Secure Logger"]
    SL -->|"inspect field"| CK{"Sensitive field?"}
    CK -->|"yes"| RD["Mask or redact"]
    CK -->|"no"| KEEP["Keep as-is"]
    RD -->|"redacted value"| OUT["Structured audit record"]
    KEEP -->|"raw value"| OUT
    OUT -->|"append"| STORE["Append-only, access-controlled store"]
```

## Variations
<!--meta block=variations-->

- **[Wire Tap](../messaging/wire-tap.md)** — Intercept an existing message flow with a non-invasive tap and route a copy into the secure logger, instead of instrumenting every call site by hand.
- **Allowlist or denylist redaction** — Denylist known-sensitive keys like password or token and mask anything matching, or allowlist only fields explicitly cleared for logging. Allowlists survive schema drift better but need active upkeep as fields are added.
- **Tokenization and hashing** — Replace an identifier with a stable hash or token instead of blanking it outright, so an investigator can still correlate events for the same user without ever seeing the raw value.
- **Tamper-evident / hash-chained entries** — Chain each entry's hash to the previous one, so an after-the-fact edit or deletion of a log record is detectable — protecting integrity, not just confidentiality. A signature on each entry alone catches edits only; deletion needs the chain or signed sequence numbers.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Centralizes masking and redaction** in one place instead of trusting every call site to remember it.
- **Gives auditors and incident responders a trail they can trust**; non-repudiation (the actor cannot later deny the action) needs the signed or hash-chained variant.
- **Lowers the risk of shipping logs to lower-trust systems**, as far as the ruleset covers the fields: security information and event management systems (SIEMs), third-party aggregators, support tools.
- **Tamper-evident variants turn the log itself** into forensic evidence, not just a debugging aid.

### Cons
<!--meta polarity=con-->

- **Adds latency and CPU** to the logging hot path — scanning and redacting nested objects costs time.
- **A denylist cannot catch** what it does not know about. A new field carrying a raw secret slips through silently. An allowlist masks an unknown field by default, so you pay in upkeep instead of in breaches.
- **Over-aggressive redaction can strip** the very detail an investigation needed, trading audit value for false safety.
- **Only as strong as its adoption** — one stray `console.log` bypasses it entirely, which makes this a lint rule and a review habit rather than a design you can install once.
- **An asynchronous sink buys** the hot-path latency back and pays in records dropped under [backpressure](../concurrency/backpressure.md), exactly when an incident is producing them. Put security events on a durable path even where debug logs stay buffered.
- **Redaction alone leaves the inbound direction open**: values from another trust zone can carry carriage returns, line feeds, or delimiters that forge log entries. The same chokepoint must also neutralize control characters it did not generate. Structured output such as JSON-lines closes the door structurally.
- **Append-only, tamper-evident storage conflicts** with erasure duties, so keep personal data out of the trail (ids, tokens): an immutable record cannot be edited later.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You log security-relevant events** — authentication, authorization decisions, admin actions, data access.
- **Requests or domain objects carry passwords**, tokens, session IDs, or PII (personally identifiable information) that must never land in a general-purpose log store.
- **Compliance asks for an access-controlled audit trail**, often one protected from alteration. Check what your rules require, such as PCI (Payment Card Industry), HIPAA (health privacy), SOC 2 (service controls audit) or GDPR (data protection).

### Avoid when
<!--meta polarity=avoid-->

- **Nothing sensitive ever flows through the log path** — plain structured logging is enough and redaction is dead weight.
- **Logs are purely local debug output** that never leaves the developer's machine.
- **You already write to a single, encrypted**, access-controlled store — field-level redaction may be redundant.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Mask by allowlist at one chokepoint** — Replace console.log(request) in a login handler with an audit call that allows only userId, ip and outcome. Every other field, the password included, is written as \[REDACTED\], so the secret never reaches an aggregator that 200 engineers can read. You pay in upkeep: a new field stays invisible in logs until someone adds it to the allowlist.
- **Hash identifiers instead of blanking them** — Replace a user identifier with a stable hash or token rather than removing it. An investigator can still follow every event for the same user. Blanket redaction would strip that thread. In an append-only trail, use a token whose mapping you can erase.
- **Give security events a durable path** — Keep debug logs on a buffered, asynchronous sink to save hot-path latency, and send security events down a durable path. A buffered sink drops records under backpressure, and an incident is exactly when those records pile up. Only security events pay the durable path's latency. Debug traffic does not.
- **Strip control characters on the way in** — Neutralize line breaks and delimiters in any value from another trust zone before you write it. A username of bob followed by a line break and a fake success entry then lands as one entry, not two. Structured JSON-lines output closes the same door by construction.

### Bad
<!--meta polarity=bad-->

- **A denylist that never learns** — You mask password and token by key name and call the job done. A new field carrying a raw secret matches no rule, so it slips through silently into every downstream store. An allowlist inverts the default: an unknown field is masked, and you pay in upkeep instead of in a breach.
- **A secure logger beside stray console.log** — You build the logger but leave direct console.log calls in place. One debugging line that prints the whole request bypasses every rule, and the password lands in the general log anyway. Adoption is the control, so enforce it with a lint rule that bans the direct call and a review habit.
- **Redacting everything to be safe** — You mask every field that might be sensitive, ids included. The log no longer says who did what to which target, so the investigation it was kept for stalls. You traded audit value for false safety; log stable ids or hashes in place of identities instead.
- **Personal data in a tamper-evident trail** — You write names and emails into an append-only, hash-chained audit log. An erasure request then has no answer, because an immutable record cannot be edited later. Keep personal data out of the trail and record ids or tokens that point to a store you can erase.

## Use cases
<!--meta block=usecases-->

- **Authentication and admin actions** — You record every login attempt, authorization decision and admin action as actor, action, target and outcome. Incident responders get a trail of who did what, and the password and session token stay out of it as long as every call site goes through the logger.
- **Logs shipped to lower-trust systems** — Your logs flow to a security information and event management system (SIEM), a third-party aggregator or a support tool. Masking at the source keeps the fields your rules cover inside the process, so a wider audience does not see them.
- **A compliance audit trail** — An auditor asks for an access-controlled record protected from alteration. Chain each entry's hash to the previous one, so an edit or a removed entry inside the chain is detectable. A signature on each entry alone catches edits only.
- **A message flow you cannot instrument** — The events you must record already travel on a message channel. Tap the flow and route a copy into the secure logger, so you avoid editing every call site by hand.
- **A workflow that handles personal data** — An identity-verification workflow passes raw personal data between steps. Each log line carries only flow and person ids, so the log does not become a second copy of the data store.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one door, and it masks on the way through"
// Denylist form. An allowlist inverts the test: keep only named keys, mask the rest. Nested values need the recursive redact below.
const SENSITIVE = new Set(["password", "token", "ssn", "dateofbirth"]);

// One function decides what is written down. Call sites do not get a vote.
function audit(actor: string, action: string, details: Record<string, unknown>) {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details)) {
    const v = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ") : value;
    safe[key] = SENSITIVE.has(key.toLowerCase()) ? "[REDACTED]" : v;
  }
  auditStore.append(JSON.stringify({ ...safe, ts: new Date().toISOString(), actor, action }));
}

audit("user-42", "login.succeeded", { ip: "203.0.113.7", password: "hunter2" });
// written: ip is kept, password is "[REDACTED]" — the call site did not have to know

```

```typescript summary="TypeScript — an audit logger that emits references, not identities"
interface AuditEvent {
  flowId: string; personaId: string;  // safe handles stand in for who the subject is
  action: string; metadata?: Record<string, unknown>;
}

// The vault is the one place raw PII exists; a log line carrying it is a second, unguarded copy.
const SENSITIVE_KEYS = new Set(["fullname", "dateofbirth", "dob", "documentnumber", "address", "photo"]);

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) =>
      [k, SENSITIVE_KEYS.has(k.toLowerCase()) ? "[REDACTED]" : redact(v)]));
  }
  return value;
}

class SecureLogger {
  constructor(private readonly sink: (line: string) => void) {}
  audit(event: AuditEvent): void {
    const safe = { ...event, metadata: redact(event.metadata) };
    this.sink(JSON.stringify({ ts: new Date().toISOString(), ...safe }));
  }
}

new SecureLogger(line => auditStore.append(line)).audit({ flowId, personaId,
  action: "idVendor.verified", metadata: { documentNumber: "X1234567", dob: "1984-02-11" } });
// written: documentNumber and dob are "[REDACTED]"
```

## In the wild
<!--meta block=wild-->

- **AWS CloudTrail** — Log file integrity validation since 2015; hourly signed digests of SHA-256 hashes make a modified or deleted log file in S3 detectable. {#wild-aws-cloudtrail}
- **Pino (redact option)** — Built in since v5; masks dot- and bracket-notation field paths with a censor value, or removes them, at serialization. {#wild-pino-redact}
- **OpenTelemetry Collector redaction processor** — In collector-contrib, alpha for logs; an `allowed_keys` allowlist drops other attributes, and `blocked_values` regexes mask matching values. {#wild-opentelemetry-collector-redaction}
- **Linux auditd** — Kernel audit daemon, current; auditctl rules send security events to an access-controlled /var/log/audit/audit.log that ausearch and aureport query. {#wild-linux-auditd}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Redaction ruleset (allowlist or denylist field paths)** — The set of field paths masked before a record is written — a denylist names what to hide, an allowlist names what may be shown.
- **Event selection / audit level** — Which events are captured as security audit records rather than ordinary debug logs, which sets both what an investigation can reconstruct and how much store you pay for.
- **Retention period** — How long audit records are kept before expiry, usually set by a compliance regime (PCI-DSS, HIPAA, SOC 2) rather than by you.
- **Sink write mode (sync or async buffering)** — Whether records are written synchronously or buffered and flushed asynchronously — the hot-path latency of the logger against the durability of the trail.
- **Integrity mechanism** — Whether entries are hash-chained, which reveals an edit or a deletion, or only signed, which reveals edits alone; and how often the chain is anchored.

### Signals to watch
<!--meta polarity=signal-->

- **Logging hot-path latency / CPU** — Cost the logger adds per event — worth watching where high event rates meet deep object graphs, since that is where redaction is most expensive.
- **Audit-log ingestion rate / volume** — Records written per unit time. A spike can be an attack, a runaway loop or log flooding; a drop toward zero usually means the audit path broke without saying so.
- **Dropped / queued log events** — Depth of the buffer feeding the sink and any drop count — gaps here are gaps in the trail.
- **Redaction match rate** — How often the ruleset actually masks a field. A drop can mean a renamed or newly added field is now going through in the clear.

### Failure modes under load
<!--meta polarity=failure-->

- **Denylist gap leaks a secret** — A field the denylist does not name reaches the aggregator unmasked. Watch the redaction match rate for a drop.
- **Bypass via stray console.log or stack trace** — Code logs a request object or dumps an exception outside the secure logger, so the policy never runs and sensitive fields land in the clear.
- **Sink backpressure drops audit records** — Under load the sink cannot keep up and the buffer overflows, so security events are discarded precisely when the trail matters most and non-repudiation quietly stops holding.
- **Over-aggressive redaction destroys evidence** — A too-broad rule masks the identifiers or context an investigation needed, leaving a trail that is safe and useless.
- **Forged entries from injected control characters** — An untrusted value carrying carriage returns or line feeds writes what reads as an additional log line, so the record an investigator trusts was authored by the attacker.

### Readiness checklist
<!--meta polarity=check-->

- The ruleset was tested against a real log line for a field added since it was written, not only against the fields it already knew
- The audit sink is append-only and access-controlled — at least as protected as the system it records
- The codebase was searched for log calls that bypass the logger, and the search is repeatable rather than a one-off
- Retention matches the governing compliance requirement, and someone can say which requirement that is
- Where integrity is required, tamper-evidence was verified by altering a record and seeing the check fail
- Security events sit on a durable path whose behaviour under backpressure is blocking or alerting, not silent discard

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Observability](../../themes/observability.md) — Audit without leaking secrets {#fluency-observability}
- [Health Modeling](../../themes/health-modeling.md) — Log generously without creating a compliance incident {#fluency-health-modeling}
- [Securing Availability](../../themes/securing-availability.md) — Keep the record without creating a second incident {#fluency-securing-availability}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Wire Tap](../messaging/wire-tap.md) — Tap to an audit log
- [Intercepting Validator](./intercepting-validator.md) — A rejected request is an event worth recording
- [Single Access Point](./single-access-point.md) — One entry point is where the audit trail can be complete
- [Design for Operations](../../principles/design-for-operations.md) — Operable logging is logging that is safe to keep and to share
- [Backpressure](../concurrency/backpressure.md) — When the sink overflows, backpressure drops records; security events need a durable path beneath it.
- [Authorization Enforcer (RBAC)](./authorization-enforcer.md) — Logs each authorization decision it makes

**Implemented by**

- [Observability Platform](../../capabilities/observability-platform.md) — Managed collectors ship redaction and masking as pipeline configuration
- [Identity & Access](../../capabilities/identity.md) — CloudTrail, the Azure activity log and Cloud Audit Logs record control-plane changes by default; CloudTrail can also validate its log files, so a later deletion shows.

<!-- relationships:end -->
