---
title: Event Sourcing
description: "State is a replayable log of events, not a snapshot"
area: architecture
owner: Oleksandr Derechei
tags: [data-modeling, immutability, state-management]
status: stable
aliases: [ES, event store, event log, append-only log]
solves: [the balance is wrong and I have no idea which update did it, compliance wants to know what this record looked like last March and I overwrote it, my audit table drifted out of sync with the real data months ago, two users saved at once and one of the changes just vanished, I need to answer why this happened but all I stored was the final value]
asks: [How do I store every deposit and withdrawal as a fact and work out the current amount from them?, "What is it called when you never update a row, only add what happened, and rebuild the present from history?", "Can I save each change instead of the latest value, so I can go back to any past day?", "Rehydrating an aggregate from ten thousand entries is slow; how do snapshots, schema versioning and projections fit together?"]
favourite: true
---

# Event Sourcing

Every change to an entity is captured as an immutable event appended to a log. Current state is never stored on its own: you rebuild it by replaying that log and folding each event into the state before it.

## What it is
<!--meta block=description-->

The balance is wrong and nobody can say why, because each update overwrote the value before it. Instead, never overwrite: append every change, such as deposited or withdrawn, to an ordered log that becomes the record. Add the log up whenever you need the answer. The audit trail cannot drift from the data, because it is the data. You can also rebuild the state as it stood at any past moment.

## Explained
<!--meta block=explain-->

With event sourcing you never overwrite a value. You append each change to an ordered log that never changes, and you get the current state by adding the log up. Choose it over a normal table with an audit table beside it when the history is itself valuable. Examples are a legal record, or questions about the past. Another is several differently shaped read models, each built by a projection (code that reads the log and builds a copy for one screen). On a plain create-read-update-delete app it adds cost for no gain. When two writers change the same aggregate (the object whose rules decide each change) at once, each appends with the version it last saw. The second append then fails loudly instead of interleaving.

- **Long logs are slow to add up.** Save a snapshot every so many events and replay only the events after it.
- **Event shapes are forever.** Put a version number on every event from the first and decide how old shapes get upgraded.
- **Reads can lag the log.** Read the aggregate itself for the one screen that must show a user their own change.
- **Replay repeats side effects.** Switch off outside calls while replaying.

**Example.** An account has these events: deposited 100, withdrawn 30, deposited 50. Adding them up gives 120, and replaying only to the second event gives 70, the balance at that moment. Assuming 0.05 ms to apply one event (measure your own), 10,000 events take 500 ms for a full replay on every read. A snapshot every 500 events cuts it to at most 500 events, 25 ms. The cost is that the snapshot is a second thing to write and keep in step with every future event version.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a deposit reach the balance a client reads? Steps 1 to 4 write: the handler folds the last snapshot plus the events after it, then appends one event to the log, the only record. Steps 5 to 7 read: a projector updates a view that lags the log. Everything inside the box can be thrown away and rebuilt."
flowchart LR
    Client["Client"]
    App["Command handler"]
    Log[("Event log, append-only")]
    Proj["Projector"]
    subgraph Derived["Folded from the log — rebuildable"]
        Snap[("Snapshots")]
        View[("Read model")]
    end
    Client -->|"1 deposit 100"| App
    App -->|"2 load the last snapshot"| Snap
    App -->|"3 read events after it"| Log
    App -->|"4 append MoneyDeposited, expected version n"| Log
    App -->|"every 500 events, save a snapshot"| Snap
    Proj -->|"5 read new events"| Log
    Proj -->|"6 update the view"| View
    Client -->|"7 read the balance"| View
```

## Variations
<!--meta block=variations-->

- **Snapshotting** — Periodically persist the folded state so replay resumes from the latest snapshot instead of scanning the full log from event zero.
- **Per-aggregate stream versus single log** — One ordered stream per aggregate instance (per order, per account) scales writes and reads. A single global stream simplifies ordering across aggregates but becomes a bottleneck.
- **Event versioning / upcasting** — Old event shapes are transformed to the current schema when read. They are upcast, not rewritten, because events must stay immutable forever.
- **[Materialized View](../distributed/coordination/materialized-view.md) projections** — Fold the event stream into one or more read-optimized views instead of querying the log directly for every read.
- **Replay-safe side effects** — Handlers touch nothing outside the system on replay. Gate each outside call behind a flag the replay turns off, and store each time-sensitive outside value in the event.
- **Archival tier** — Move cold events off the hot store onto cheap [object storage](../distributed/routing/object-storage.md) on a schedule, keeping the recent tail where reads are fast.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Complete audit trail**: every change is recorded, not inferred after the fact. It is tamper-evident only with extra controls, such as chained entry hashes or write-once storage.
- **State at any past point in time** can be reconstructed by replaying up to that moment.
- **Multiple read models** can be built from the same log without touching the write side.
- **Lost updates fail loudly**: the expected-version check on each append turns a concurrent write into a failed append. One stream per aggregate makes that check natural.

### Cons
<!--meta polarity=con-->

- **Replaying a long stream from scratch** is slow without snapshotting.
- **Schema evolution is harder** — events are immutable, so shapes must be versioned or upcast forever. Put a version field on every event from the first one, because retrofitting it onto an unversioned log means guessing.
- **Querying "current state" is not a single row read**; it needs a projection or a fold.
- **Read models built from the log** lag the write side.
- **Replay re-runs whatever the handlers did**, so every call to an outside system has to be gated behind a flag the replay turns off. Every time-sensitive value read from outside has to be stored in the event that used it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need a reliable audit** trail or a compliance record of every change, not just its result.
- **Business rules genuinely depend** on the sequence of what happened, not just where things ended up.
- **You want to build several** independently evolvable read models from one write path.
- **You want to ask what-if** — replay the log with an event changed, added or removed and see where the state lands.

### Avoid when
<!--meta polarity=avoid-->

- **The domain is simple create, read, update, delete (CRUD)** with no real need for history, audit, or temporal queries.
- **The team cannot yet operate the extra machinery** — snapshotting, versioning, replay tooling.
- **Cross-aggregate reads must be current** — a query that spans many streams cannot wait for asynchronous projections, and no single stream can answer it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **An account ledger that appends with the version it read.** — Each withdrawal adds up the account's events and checks the rule. It then appends with the version it last saw. When two writers race, the second append fails loudly, so you re-read, re-check the balance and append again instead of losing an update. A version field on every event from the first one gives a later shape change something to upcast from.

  ```typescript
  type Event = { v: 1; type: "deposited" | "withdrawn"; amount: number };

  async function withdraw(id: string, amount: number) {
    const { events, version } = await store.read(id);
    const balance = events.reduce(
      (b, e) => (e.type === "deposited" ? b + e.amount : b - e.amount), 0);
    if (balance < amount) throw new Error("insufficient funds");
    // rejected if another writer appended after `version`
    await store.append(id, [{ v: 1, type: "withdrawn", amount }], version);
  }
  ```

- **Snapshots on a long account stream.** — Assume 0.05 ms to apply one event (measure your own). An account with 10,000 events then costs 500 ms to replay on every read. Save a snapshot every 500 events and a read replays at most 500 events, about 25 ms. You pay with a second thing to write, and it must keep up with every future event version.

- **Two read models projected from one payment log.** — A projection folds the payment events into a current-balance view for the account screen. A second projection builds a full history for disputes. You add or rebuild either one by replaying the log, and the write side never changes. For the one screen that must show a user their own payment at once, you read the aggregate itself, because the views lag.

- **Events that keep the outside value they used.** — A handler that reads a time-sensitive answer from another system stores that answer inside the event. Replay then folds the value that was true then, not today's value. Outbound calls sit behind a flag the replay turns off, so rebuilding state sends nothing twice.

### Bad
<!--meta polarity=bad-->

- **A settings form stored as an event log.** — The screen creates, reads, updates and deletes a few fields, and nobody asks about their history. Event sourcing still makes you build event versioning, replay tooling and a fold for every current-state read. You pay all of that for no gain, because a plain table answers every question the form has. Reaching for the log here is the golden hammer.
- **A replay that charges the customer again.** — The payment handler calls the outside processor every time it applies an event. Rebuilding a read model replays the log, so every past charge runs a second time. Gate each outside call behind a flag the replay turns off, before the first rebuild, not after the first refund.
- **Events with no version field.** — The first events go out without a version, and a year later the shape changes. Events never change, so the old shapes stay in the log forever. Without a version, the reader has to guess which shape each old event has, and a wrong guess folds into a wrong balance.
- **One stream ordered by each host's clock.** — Several hosts append events and the reader sorts them by wall-clock time. The hosts' clocks disagree, so a withdrawal can sort before the deposit that paid for it. The fold then breaks a rule that was never broken. Order each stream by its own version instead.

## Use cases
<!--meta block=usecases-->

- **A payment record you must defend in a chargeback.** — You rebuild the account as it stood on the payment day, from the record itself. No audit table can have drifted. It holds only if old event shapes upcast and each outside value sits in its event.
- **A compliance record of every change.** — The regulator asks for each step, not the end result. The log is the data, so the audit trail cannot fall out of step with it. Add chained hashes or write-once storage if it must also show tampering.
- **Rules that depend on the order things happened.** — An activity tracker stores start, pause and resume events. One fold computes both moving time and total time, with no extra column to keep in sync.
- **Crash recovery for a small, rule-heavy game.** — A chess game is a short list of moves. After a crash you replay them to get the board back, and the leaderboard rebuilds from the same log.
- **Counts you may need to compute again.** — A click aggregator keeps the raw events. When a count is wrong or a new count is needed, you replay the retained events instead of losing the input.
- **Testing a correction before you append it.** — A customer disputes a withdrawal of 30. Before you reverse it, you replay the account log without it. The balance comes to 150 instead of 120, and the real record is untouched.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — rebuilding state, deciding and appending with an expected version"
type AccountEvent =
  | { v: 1; type: "AccountOpened"; id: string; openingBalance: number }
  | { v: 1; type: "MoneyDeposited"; id: string; amount: number }
  | { v: 1; type: "MoneyWithdrawn"; id: string; amount: number };

interface AccountState { id: string; balance: number }

function apply(state: AccountState, event: AccountEvent): AccountState {
  switch (event.type) {
    case "AccountOpened":
      return { id: event.id, balance: event.openingBalance };
    case "MoneyDeposited":
      return { ...state, balance: state.balance + event.amount };
    case "MoneyWithdrawn":
      return { ...state, balance: state.balance - event.amount };
  }
}

// Current state is never stored — it's a fold over the log.
const log: AccountEvent[] = [
  { v: 1, type: "AccountOpened", id: "acc-1", openingBalance: 0 },
  { v: 1, type: "MoneyDeposited", id: "acc-1", amount: 100 },
  { v: 1, type: "MoneyWithdrawn", id: "acc-1", amount: 30 },
];

const state = log.reduce(apply, { id: "acc-1", balance: 0 }); // balance 70

// Decide, then append with the version you last read.
function withdraw(s: AccountState, amount: number): AccountEvent[] {
  if (s.balance < amount) throw new Error("insufficient funds");
  return [{ v: 1, type: "MoneyWithdrawn", id: s.id, amount }];
}
// store.append("acc-1", withdraw(state, 30), log.length) rejects if another writer appended first.
// Resume from a snapshot: events.slice(snap.version).reduce(apply, snap.state)
```

## In the wild
<!--meta block=wild-->

- **KurrentDB** — formerly EventStoreDB, renamed 2025; appends take an expected revision, and catch-up subscriptions feed projections that fold streams into state. {#wild-kurrentdb}
- **Marten** — a C# event store on PostgreSQL whose appends take an expected stream version and reject a mismatch. {#wild-marten}
- **Axon Framework** — Java, 5.x current; rebuilds event-sourced entities from their events, with Axon Server as the default event store. {#wild-axon}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **snapshot interval** — how many events between snapshots. Too sparse, and a cold load replays thousands of events. Too dense, and the snapshot store becomes a second write path to keep correct
- **stream granularity** — one stream per aggregate instance keeps replay short and writes parallel. Coarser streams give you cross-entity ordering, but they concentrate contention and grow without bound
- **event store partitioning** — the shard or partition key the store spreads writes and reads across. The log is the single hottest write path in the system. A key that concentrates traffic on one partition caps throughput, and more hardware does not raise that cap
- **expected-version check on append** — append with the version you last read. A mismatch means a concurrent writer got there first, so reject and retry rather than silently interleave events
- **archive threshold** — the age or offset past which cold events move to cheap object storage. It bounds the cost of a log that only ever grows. If you set it inside the range a real replay needs, those replays read from the slow tier
- **versioning strategy** — upcasters that transform old shapes in memory on read, or tolerant readers that ignore unknown fields. Either way the choice is forever, because written events never change

### Signals to watch
<!--meta polarity=signal-->

- **projection lag** — events appended minus events projected — the read model's staleness as a measured number, not an assumption
- **longest-stream replay time** — the aggregate with the most events sets worst-case load latency; it grows silently until someone opens a five-year-old account
- **append conflict rate** — expected-version failures per minute; a rising rate marks a hot aggregate that concurrent writers are fighting over
- **event store size and per-partition skew** — total retained bytes plus the spread across partitions. A single partition running ahead of the others reaches its throughput limit first

### Failure modes under load
<!--meta polarity=failure-->

- **unbounded stream growth** — an aggregate that lives forever, such as a ledger or a device, accumulates events until loading it takes too long. Such an aggregate needs snapshots
- **replay reaches the outside world** — a replay re-runs the handlers, and an ungated one re-sends the email, re-charges the card, or re-notifies the partner. The system under replay looks fine; the damage lands entirely outside it
- **replay reads today instead of then** — a handler asks an outside service for a rate, a price or a score. During replay it gets the current answer. The rebuilt state silently differs from the state that existed then
- **projection rebuild measured in hours** — fixing a projection bug means replaying the whole log. At 0.05 ms an event, a billion events is about 14 hours single-threaded before the view's own writes, so design for rebuild speed
- **schema regret** — a badly shaped event is permanent. Every future reader carries its upcast chain, and one missed upcaster folds wrong state without an error
- **personal data in an immutable log** — a deletion request meets a log that never deletes. Destroy the key that encrypts the person's events (crypto-shredding), or store personal data outside the events. Design this in before the first event is written

### Readiness checklist
<!--meta polarity=check-->

- design snapshotting before the first long-lived aggregate, not after the first slow load
- put an explicit version field on every event from the first one, because retrofitting versions onto an unversioned log means guessing
- every outbound side effect in a handler is behind a flag the replay can turn off
- every time-sensitive external read is stored in the event, so a replay reads the value that was true then
- keep personal data out of events, or encrypt it with a per-subject key you can destroy
- rehearse a full projection rebuild in staging and time it — that number is your recovery time when a projection bug ships
- append with an expected version so concurrent writers fail loudly instead of interleaving

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../themes/streaming.md) — A durable, replayable stream of events — the log is the state, so re-reading it rebuilds anything computed from it. {#fluency-streaming}
- [Event Storming](../../themes/event-storming.md) — Keep the discovered events as the record {#fluency-event-storming}
- [Event Modeling](../../themes/event-modeling.md) — The optional decision to store the model's events as the record {#fluency-event-modeling}

<!-- fluency:end -->

## Check yourself
<!--meta block=selfcheck-->

> **Why do long-lived aggregates need snapshots?**
>
> Replaying a long stream from the first event is slow, see [con 1](event-sourcing.md#tradeoffs-con-1).

> **Why is evolving an event schema harder than altering a table?**
>
> Events are immutable, so their shapes must be versioned or upcast for as long as the log lives, see [con 2](event-sourcing.md#tradeoffs-con-2).

> **When should you not event-source a domain?**
>
> When it is plain CRUD with no need for history, audit or temporal queries, see [avoid 1](event-sourcing.md#usage-avoid-1).

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Event-Driven Architecture](./eda.md) — Sourced events can also drive reactions
- [CQRS](./cqrs.md) — Often paired: write events, project read models
- [Outbox](../distributed/coordination/outbox.md) — Append the event, publish reliably
- [Immutability](../functional/immutability.md) — Events are append-only and never mutated
- [Materialized View](../distributed/coordination/materialized-view.md) — Project events into read views
- [Domain Event](../ddd/domain-event.md) — Persist the events the domain emits
- [Flux](../frontend/flux.md) — Flux/Redux is event-sourcing applied to client-side user interface (UI) state
- [Memento](../gof/behavioral/memento.md) — Snapshot the aggregate so replay need not start from event one
- [Minimize Coordination](../../principles/minimize-coordination.md) — An append-only log removes the contention a mutable record creates
- [Aggregate](../ddd/aggregate.md) — One aggregate is one event stream; a version check on append guards its rules
- [Object Storage](../distributed/routing/object-storage.md) — Cold events move to cheap object storage
- [Optimistic Concurrency Control](../distributed/coordination/optimistic-concurrency-control.md) — Append with expected version to catch writer races
- [Sharding](../distributed/routing/sharding.md) — Partition key spreads the event log writes
- [Architecture Styles](../../themes/architecture-styles.md) — Often one layer inside an architecture style

**Alternative to**

- [Event-Carried State Transfer](../messaging/event-carried-state-transfer.md) — In event sourcing the events are the owner's own record, not a copy for others.

**Composed of**

- [Domain Event](../ddd/domain-event.md) — The log is a sequence of domain events

**Often confused with**

- [CQRS](./cqrs.md) — Separate read/write models vs. store events — distinct ideas
- [Write-Ahead Log](../distributed/coordination/write-ahead-log.md) — Domain events as truth vs. a durability log
- [Change Data Capture](../distributed/coordination/change-data-capture.md) — The events are the state; change data capture instead builds a change stream from a database's transaction log

**Prevents**

- [Dual-Write Inconsistency](../../hazards/dual-write-inconsistency.md) — Dissolves the dual write by making the log the state

**Exposed to**

- [Golden Hammer](../../hazards/golden-hammer.md) — Can fall into golden hammer when the history log gets used where a plain table would do
- [Clock Skew](../../hazards/clock-skew.md) — Can fall into clock skew when ordering events from many hosts by wall-clock time scrambles the stream

**Demonstrated by**

- [Ad Click Aggregator](../../designs/ad-click-aggregator.md) — immutable events retained and replayed to rebuild the aggregates computed from them
- [Strava](../../designs/strava.md) — storing lifecycle events and computing state from them, so one fold gives both moving time and total time, is event sourcing at small scale
- [Google Docs](../../designs/google-docs.md) — document state is reconstructed by applying an immutable, ordered stream of edit operations on top of the last snapshot
- [Online Chess](../../designs/online-chess.md) — state-as-a-fold-over-events turns crash recovery into pure replay of a few hundred bytes, with no snapshot needed
- [Payment System](../../designs/payment-system.md) — payments show the contrast: rows stay mutable, and change capture from the database log keeps the history for audit
- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — a case study where the pattern gives a delivery guarantee: consumers read the event log directly, so no separate queue has to be kept in step with it

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — A purpose-built event store gives you the append, per-stream read and subscription that this pattern needs.

<!-- relationships:end -->
