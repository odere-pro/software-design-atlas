---
title: Aggregate
description: A cluster of objects treated as one consistency unit
area: ddd
owner: Oleksandr Derechei
tags: [domain-modeling, validation, encapsulation]
status: stable
aliases: [aggregate root, consistency boundary, transactional boundary, DDD aggregate, aggregate boundary]
solves: [my order total does not match the sum of its line items and I cannot find who broke it, two concurrent requests both passed the balance check and the account went negative, I do not know how much data one save is supposed to write atomically, some code path updated a child row without going through the parent and skipped the rules, every write locks half my database because the transaction touches too many tables]
asks: [How do I force every change to an order's lines to go through the order so its rules always hold?, "In domain-driven design, what is the group of objects that is loaded, checked and saved together through one entry point?", How do I stop other code from changing one part of an order and making the whole thing wrong?, How large should the invariant boundary be when optimistic version conflicts on a parent entity block unrelated commands?]
---

# Aggregate

A cluster of entities and value objects bound behind one root and saved as a unit, so a rule that spans them is never left half-enforced.

## What it is
<!--meta block=description-->

A rule that spans several objects, such as an order total equal to the sum of its lines, has no owner if any code can edit a line directly. An aggregate groups the objects and lets outside code reach them only through one root. The root checks the rule on every change, and the whole group is loaded and saved as one unit.

## Explained
<!--meta block=explain-->

An aggregate is a group of objects, such as an order and its lines, that you change only through one main object, the root. A rule spanning the group is then checked in one place and saved in one transaction, so no path can skip it. Choose the boundary by the rules that must hold at every instant and let everything else agree later, because that choice sets how much each write locks.

- **Wide boundaries lock** A boundary around a busy field makes unrelated commands wait; split that field into its own root or budget retries.
- **Eventual agreement** Agreement between roots needs an outbox (an event row saved in the same transaction) and readers that tolerate a window of disagreement.
- **Costly redraws** Refer to other roots by id, never by object, so redrawing a boundary changes one root only.

**Example.** The rule is that an order's total never exceeds 5,000. Two clerks load order 12 at version 7 with a total of 4,200. One adds 600, the other adds 500, and each passes the check alone, though together they reach 5,300. The first save writes version 8. The second save is rejected because it was based on version 7, so that clerk reloads, sees 4,800, and the root refuses the 500 line. The cost is that retry. Putting the customer's address inside the order would make address edits collide with line edits, so the order holds only a customer id.

## How it works
<!--meta block=structure-->

```mermaid caption="How may outside code change the cluster? Only through its root, which checks invariants before any mutation lands."
flowchart TB
    Ext["External caller"] -->|"method call, e.g. addItem"| Root["Aggregate Root"]
    Root -->|"enforce invariants, then mutate"| E1["Entity inside boundary"]
    Root -->|"replace"| V1["Value Object inside boundary"]
    Ext -.->|"blocked: no direct reference"| E1
```

## Variations
<!--meta block=variations-->

- **Reference by identity** — An aggregate holds other aggregates by ID, never by object reference, so each cluster stays small and independently transactional.
- **[Domain events on commit](./domain-event.md)** — The root records events as it mutates; they are published only after its save commits. Save an outbox row in the same transaction and publish from it, so a crash after commit loses nothing.
- **[Event-sourced](../architecture/event-sourcing.md) aggregate** — State is rebuilt by folding a stored stream of past events rather than loaded as a snapshot; a command only ever produces new events, never a direct field write.
- **Aggregate factory** — Multi-step construction — assembling an Order from a cart, say — is delegated to a dedicated factory, so the root's constructor stays a valid-by-construction call.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Invariants spanning multiple objects** are enforced in one place, not scattered across services.
- **A clear transaction boundary** — one aggregate is one atomic load and save, so no partial updates within it; effects on other aggregates arrive later.
- **[Encapsulation](../../principles/encapsulation.md)**: internal entities are hidden, so outside code cannot bypass their rules.
- **Concurrency control stays tractable** — version or lock the root, not a web of related tables.

### Cons
<!--meta polarity=con-->

- **An aggregate that grows too large** drags unrelated data into every transaction and lock.
- **Cross-aggregate consistency is eventual**, since each transaction covers one root; closing it takes events, an outbox or a saga with compensation.
- **Choosing the boundary is hard**, and a wrong one is expensive to redraw; ids keep a redraw to one root.
- **Loading a large aggregate** can pull in far more data than one command needs.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several objects share an invariant** that must hold on every write within one cluster, like a total matching its parts.
- **You need a clear transaction boundary** for saving and loading a related cluster.
- **The domain has a natural grouping** that only makes sense together, like an order and its line items.

### Avoid when
<!--meta polarity=avoid-->

- **The objects share no real invariant** — plain [Entities](./entity.md) or [Value Objects](./value-object.md) suffice.
- **You want to widen the boundary** "just in case" — that is how aggregates balloon and lock contention appears.
- **The true consistency requirement is eventual**, not immediate — reference the other side by ID and let a [Domain Event](./domain-event.md) synchronize it later.

Prevents the smell of an [Anemic Domain Model](../../hazards/anemic-domain-model.md), where the rules that belong on the root leak into service code.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A version on the root stops two clerks from breaking the cap** — Your rule is that an order's total never exceeds 5,000. Two clerks load order 12 at version 7 with a total of 4,200; one adds 600, the other 500. The first save writes version 8. The second is rejected because it read version 7, so that clerk reloads, sees 4,800, and the root refuses the 500 line. You pay one retry.

  ```typescript
  class Order {
    private lines: Line[] = [];
    constructor(readonly id: string, public version: number, private total: number) {}
    addLine(line: Line): void {
      if (this.total + line.amount > 5000) throw new Error("total cap exceeded");
      this.lines.push(line);
      this.total += line.amount;
    }
  }
  // save: UPDATE orders SET ..., version = version + 1
  //       WHERE id = ? AND version = ?  -- 0 rows means reload and retry
  ```

- **The order holds a customer id, not the customer** — An address edit has no rule in common with the order's lines. Keep only the customer's id inside the order, so an address change locks the customer root and never collides with a line edit. If you later redraw the customer boundary, only the customer root changes, because the order never held the object.

- **A shipped order tells the stock count through an outbox** — The order root saves an outbox row in the same transaction as its change. A relay publishes the row after commit, and the stock root applies it in its own transaction. A crash after commit loses nothing, because the row is saved. The relay may then send it twice, so stock skips an event it already applied. See [domain events](domain-event.md).

- **Every rule lives on the root, so no service can skip it** — A checkout path and an admin path both add lines through order.addLine, never by writing a line row. The total check runs in one place for both. A new path cannot skip the rule while lines are reachable only through the root. Load and save the order through one [repository](../enterprise/repository.md) per root.

### Bad
<!--meta polarity=bad-->

- **Code that edits a line row directly** — One path inserts a line and forgets to update the total. Another writes a total from a stale read. Each passes its own tests, and a customer finds the mismatch on the invoice. The rule had no owner because the lines were reachable without the root. This is the [anemic domain model](../../hazards/anemic-domain-model.md): the rules leak into service code, one copy per caller.
- **A boundary widened just in case** — You put the customer's address and the order's lines in one aggregate, because they appear on the same screen. Now every address edit bumps the order's version, so a clerk adding a line gets rejected for a change they never touched. Every load also pulls data the command does not need. Draw the boundary by the rules that must hold at every instant, and reference the rest by id.
- **One transaction across two roots** — A command reserves stock and confirms the order in a single transaction to keep both in step. Both roots now lock together, so busy stock items stall order writes. The boundary has silently grown to cover both. Let each transaction cover one root, and close the gap with events and an outbox, or a [saga](../distributed/coordination/saga.md) with compensation when a step can fail.
- **An aggregate over objects with no shared rule** — You wrap a product and its review list in one root, though no rule spans them. Every new review now loads and locks the product, and concurrent reviewers retry against each other. The boundary bought contention and protected nothing. Plain [entities](entity.md) and value objects suffice when the objects share no invariant.

## Use cases
<!--meta block=usecases-->

- **A total that must match its parts on every write** — An order and its lines, a cap on the sum, a count that must equal its items. Put the rule on the root, so it is checked once per change and cannot drift between callers.
- **Concurrent edits to the same cluster** — Two users change one order at the same moment. Version the root, so a stale save is rejected and the loser retries against fresh state. If one field draws most collisions, split it into its own root or budget the retries.
- **Saving an order and its lines in one write** — A checkout writes the order, its lines and the new total together. A half-saved order would show a total its lines do not match. Load and save the root as one unit, so a failed write leaves the old order whole.
- **Finding service boundaries in a growing system** — A cluster that shares one consistency rule must stay inside one service, because its rule needs one transaction. See [service boundaries](../../themes/service-boundaries.md): draw seams between aggregates, never through one, and the traffic across them becomes events, not shared transactions.
- **A model that persists as its history** — When you need every change as a record, store the root as the events it emitted, not as a row. [Event sourcing](../architecture/event-sourcing.md) rebuilds the state by folding the stream. A command appends events to that one root's stream, so the boundary still sets what each write locks.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an Order aggregate root"
const LIMIT = Money.of(5000);
class CustomerId { constructor(readonly value: string) {} }

class Order { // aggregate root
  private readonly items: LineItem[] = [];
  private version = 0; // repository.save(order) writes only if the stored version equals this.version
  private readonly customerId: CustomerId; // another aggregate, held by id

  constructor(customerId: CustomerId) { this.customerId = customerId; }

  addItem(sku: string, quantity: number, unitPrice: Money): void {
    if (quantity <= 0) throw new Error("quantity must be positive");
    const item = new LineItem(sku, quantity, unitPrice);
    if (this.total.add(item.subtotal).greaterThan(LIMIT)) throw new Error("order total would exceed the limit");
    this.items.push(item);
  }

  get total(): Money {
    return this.items.reduce((sum, i) => sum.add(i.subtotal), Money.zero());
  }
}

// LineItem is reachable only through Order.
class LineItem {
  constructor(readonly sku: string, readonly quantity: number, readonly unitPrice: Money) {}
  get subtotal(): Money { return this.unitPrice.times(this.quantity); }
}
```

## In the wild
<!--meta block=wild-->

- **Axon Framework** — 5.0 since November 2025; an `@EventSourcedEntity` class takes the commands for its cluster, and `@EntityMember` marks the entities inside the boundary. {#wild-axon-framework}
- **Spring Data** — Current; one repository per root, and `AbstractAggregateRoot` events fire inside `save()`, so use `@TransactionalEventListener` or an outbox for post-commit delivery. {#wild-spring-data-aggregate}
- **Marten** — Current C# event store on PostgreSQL; `FetchForWriting` loads one aggregate stream and rejects the append when another writer moved its version. {#wild-marten}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Aggregate boundary size** — How much sits inside one root. Wider locks more on every command; narrower pushes invariants out into service code.
- **Optimistic concurrency version** — A version field or timestamp on the root that each write checks against the loaded value, rejecting the save on mismatch. The alternative, pessimistic locks held across the transaction, avoids retries but makes writers wait, cutting throughput and risking deadlock when roots are locked in different orders.
- **Conflict retry policy** — How many times a command is replayed when an optimistic version check fails before the failure surfaces to the caller. Set it by watching the command retry count: raise it only while retries still clear the conflict.
- **Snapshot frequency** — For an event-sourced root, how many events accumulate before a state snapshot is written, so a load does not re-fold the entire history every time. Pick the count from measured hydration time against your latency budget; no universal figure exists.

### Signals to watch
<!--meta polarity=signal-->

- **Version-conflict rate** — How often a save is rejected because another writer changed the same root first. A climbing rate flags a hot root.
- **Aggregate hydration cost** — Rows or bytes pulled to reconstruct one aggregate, and the time to do it. Growth signals a boundary that has ballooned.
- **Command retry count** — Retries per command driven by conflict, a proxy for contention on the hottest roots.

### Failure modes under load
<!--meta polarity=failure-->

- **Hot aggregate contention** — Commands crowd onto one root — a shared counter, say — and retries pile up until throughput collapses there.
- **Oversized aggregate** — A boundary drawn too wide loads and locks unrelated data on every command, so writes queue behind each other.
- **Unbounded event replay** — An event-sourced aggregate with a long history and no snapshotting re-folds the full history on each load, so load time grows with event count until snapshots cap it.

### Readiness checklist
<!--meta polarity=check-->

- Reference other aggregates by identity, never by object reference.
- Guard the root with an optimistic version and settle the conflict-retry policy before load appears.
- Publish domain events only after the aggregate transaction has committed, never inside it.
- Confirm each invariant spans the cluster; if it does not, the boundary is too wide.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Service Boundaries](../../themes/service-boundaries.md) — The strongest service candidate already on the board {#fluency-service-boundaries}
- [Event Storming](../../themes/event-storming.md) — The cluster of events sharing one consistency rule {#fluency-event-storming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Repository](../enterprise/repository.md) — One repository per aggregate root
- [Domain Event](./domain-event.md) — Aggregates emit domain events on change
- [Encapsulation](../../principles/encapsulation.md) — Applies encapsulation to a cluster of objects rather than to one
- [Law of Demeter](../../principles/law-of-demeter.md) — An aggregate root is the only object others may call, which keeps the chain of dots short
- [Specification](../enterprise/specification.md) — Specifications express rules that span or select aggregates.
- [Context Map](./context-map.md) — An aggregate's visibility to other contexts is a decision made on the context map
- [Domain Service](./domain-service.md) — Cross-aggregate rules that no root owns live in a domain service
- [Event Sourcing](../architecture/event-sourcing.md) — An aggregate can persist as the events it emitted, not a row
- [Saga](../distributed/coordination/saga.md) — A saga sequences changes across several aggregates, each kept consistent on its own.
- [DTO](../enterprise/dto.md) — Crosses a boundary as a DTO, never as itself
- [Service Layer](../enterprise/service-layer.md) — A service layer is the caller that loads and saves it
- [Outbox](../distributed/coordination/outbox.md) — Saves its events as an outbox row in the same transaction

**Alternative to**

- [Transaction Script](../enterprise/transaction-script.md) — Behaviour on the model vs. one procedure per business transaction

**Composed of**

- [Entity](./entity.md) — An aggregate is a graph of entities and values
- [Value Object](./value-object.md) — Values live inside the aggregate boundary

**Part of**

- [Bounded Context](./bounded-context.md) — An aggregate's invariants hold inside one context's model

**Often confused with**

- [Iterator](../gof/behavioral/iterator.md) — Same word, two senses: a consistency boundary here, the collection an iterator walks there

**Prevents**

- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — Behavior on the aggregate keeps the model rich
- [Distributed Monolith](../../hazards/distributed-monolith.md) — Aggregate-sized services can release alone; split ones cannot.

<!-- relationships:end -->
