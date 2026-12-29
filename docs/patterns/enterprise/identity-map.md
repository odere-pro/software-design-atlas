---
title: Identity Map
description: "One in-memory object per database row within a unit of work, found by key"
area: enterprise
owner: Oleksandr Derechei
tags: [persistence, data-access, state-management]
status: stable
aliases: [first-level cache, session cache, persistence context, change tracker, managed entities]
solves: ["I loaded the same row twice and my two objects disagree, so one edit overwrote the other on save", the same record is queried over and over inside one request, an object graph with parent and child pointing at each other loops forever when loaded, I changed a field on one object and the same record elsewhere in the request still shows the old value]
asks: [How do I make sure that loading a record a second time in a request returns the very same object?, What is the ORM feature that remembers loaded entities by primary key and hands back the existing instance?, "My program has two copies of one customer in memory, so how do I keep only one?", "In a hand-written data mapper, how do I guarantee reference equality for entities reached through different relations in one session?"]
---

# Identity Map

Keep a map from each row's key to the object already loaded for it, and check the map before every read. A unit of work then holds at most one in-memory object per database row.

## What it is
<!--meta block=description-->

Loading the same row twice gives two objects for one record. Edit the second copy and the first still shows the old value, and when both save, the later write overwrites the earlier. An identity map is a lookup table, kept for one request or session and keyed by type and primary key, that returns the object already loaded instead of building another.

## Explained
<!--meta block=explain-->

Every read by key checks the map first and loads from the database only on a miss, so a [unit of work](unit-of-work.md) such as a request holds one object per row. Choose it when the same row can be reached by several routes in one request, such as a list, a customer's history and a relation. Two copies of one row disagree, and the later save overwrites the earlier. The map is thrown away with its unit of work, so unlike a cache shared across requests it never serves another user's stale data. Its job is identity, not speed.

- **Stale for the unit.** A row changed by someone else is not seen again, so keep the unit short and reload on purpose.
- **Grows with every load.** A batch over a million rows holds a million objects, so clear the map or split the batch.
- **Not thread-safe.** Give each thread its own unit of work and its own map.

**Example.** A request loads order 42 for the page, then the pricing code loads order 42 again from a relation. Without the map the second load builds a second object. Pricing sets the total to 120 on its copy, the page's copy still says 100, and the save writes whichever was last, so one edit is lost. With the map the second read returns the first object, there is 1 query instead of 2, and both see 120.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a read avoid loading the same row twice? The repository asks the map at 2, and only a miss at 3 goes to the mapper at 4, which selects the row at 5. The repository registers the object at 6 and returns it at 7, so every later read gets the same object."
flowchart LR
    Code["Business code"]
    subgraph UoW["One unit of work"]
        Repo["Repository"]
        Map[("Identity map")]
        Mapper["Data mapper"]
    end
    DB[("Database")]
    Code -->|"1 find order 42"| Repo
    Repo -->|"2 look up Order:42"| Map
    Map -->|"3 miss"| Repo
    Repo -->|"4 load order 42"| Mapper
    Mapper -->|"5 select row 42"| DB
    Repo -->|"6 store object under key"| Map
    Repo -->|"7 same object returned"| Code
```

```mermaid caption="What happens when two callers ask for the same key in one unit of work? The first call misses and loads through the mapper; the second is a hit that never reaches the database, and both callers hold the same object."
sequenceDiagram
    autonumber
    participant A as Caller A
    participant B as Caller B
    participant R as Repository
    participant M as Identity map
    participant P as Data mapper
    participant D as Database
    A->>R: find Order 42
    R->>M: get Order:42
    M-->>R: miss
    R->>P: load order 42
    P->>D: select row 42
    D-->>P: row
    P-->>R: new Order obj
    R->>M: put Order:42 = obj
    R-->>A: obj
    B->>R: find Order 42
    R->>M: get Order:42
    M-->>R: obj (hit)
    R-->>B: obj (same instance)
```

The map is keyed by the type and the primary key, so `Order:42` and `Customer:42` stay apart. Every path that creates an object from a row, whether a direct lookup, a query result or a lazily loaded relation, must check the map before building a new one. A query by a non-key column still goes to the database, because the map cannot tell which keys match. Each returned row is then swapped for the object the map already holds for its key.

## Variations
<!--meta block=variations-->

- **Per unit of work** — One map for each business transaction or request, thrown away when it ends. It is the common form, and it cannot serve one user's data to another.
- **One map per class** — Each class keeps its own map keyed by primary key, and the lookup picks the map by type. It is simple and typed, and a type hierarchy needs care so a subclass row and its base class use the same map.
- **One map for all types** — A single map keyed by type and id. It is easier to clear and to inspect, at the cost of a composite key and less specific types.
- **Weak references** — The map holds objects through weak references, so an object nobody uses can be collected. It bounds a long unit's memory, and identity holds only while something still refers to the object.
- **Explicit or implicit** — An explicit map is one the code calls itself. An implicit map lives inside the data mapper or the ORM (object-relational mapper), so the guarantee holds without any caller remembering to ask.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One object per row** — two references to the same record always see the same state, so one edit cannot hide behind another copy.
- **Fewer queries as a side effect** — a repeat read by key already in the map costs a hash lookup instead of a round trip.
- **Cycles end** — an order registers in the map before its customer loads, so the customer's link back finds it instead of recursing without end.
- **Cleaner change tracking** — a unit of work can track one object per row, so a commit writes each changed row once.

### Cons
<!--meta polarity=con-->

- **Stale for the length of the unit** — a row changed by someone else is not seen again, so keep the unit short or reload the object on purpose.
- **Memory grows with the unit** — every loaded object stays in the map until the unit ends, so clear it or split large batches.
- **Not thread-safe by default** — sharing one map across threads needs locking, so give each thread its own map.
- **Easy to misread** — a reader who takes the map for a cache expects hits it never gives, so document what it covers.
- **Does not stop cross-unit lost updates** — two requests each hold their own object for one row, so the later commit still overwrites the earlier unless a version check guards the write.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The same row is reachable by several routes** — in one request an order is loaded from a list, a customer's history and a relation, and all three must be one object.
- **You edit objects and save later** — a [Unit of Work](./unit-of-work.md) needs one object per row to know what changed and to write it once.
- **The object graph has cycles** — parent and child point at each other, and loading must stop at the object already built.

### Avoid when
<!--meta polarity=avoid-->

- **The code only reads and discards** — a report that streams rows has no use for identity, so skip the map and its memory.
- **You want speed across requests** — use a real cache with expiry, such as an [In-Process Cache](../caching/in-process-cache.md), since the map is thrown away each unit.
- **Rows are immutable values** — a [Value Object](../ddd/value-object.md) has no identity to preserve, and copies are equal and harmless.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One order reached by two routes in one request** — The page loads order 42, then the pricing code reaches order 42 again through a relation. The second read finds the key in the map and returns the first object. Pricing sets the total to 120, and the page sees 120 too, because there is one object. The request runs 1 query instead of 2, and the two routes cannot overwrite each other at save time.

- **A nightly batch that clears the map every 1,000 rows** — A batch over 1,000,000 rows would hold 1,000,000 objects in one map. Clear the map every 1,000 rows, so it holds one chunk's objects at a time. A row loaded again after a clear becomes a new object, so drop every reference from before the clear.

- **A parent and child that point at each other** — The order registers in the map before its customer loads. When the customer's link back asks for the order, the map hands over the object already built. The ring of related objects is built once and linked, instead of recursing without end.

  ```typescript
  class OrderMapper {
    private map = new Map<number, Order>();
    // Await each find before the next: two finds of one id at once would build two objects.
    async find(id: number): Promise<Order> {
      const hit = this.map.get(id);
      if (hit) return hit;              // same object, no query
      const order = await this.db.loadOrder(id);
      this.map.set(id, order);          // register before relations load
      order.customer = await this.customers.find(order.customerId);
      return order;
    }
  }
  ```

- **A long unit of work that holds objects through weak references** — A plain map keeps every loaded object until the unit ends. Hold objects through weak references instead, so unused ones can be collected. Identity then holds only while code refers to the object. Keep changed objects strongly held until the commit, or an unsaved edit is lost.

### Bad
<!--meta polarity=bad-->

- **One map shared across requests as a cache** — A map kept past its unit of work serves one user's loaded data to another. A row another writer changes stays stale for as long as the map lives. For speed across requests, use an [in-process cache](../caching/in-process-cache.md) with expiry.
- **One map shared by several threads** — The map is not thread-safe by default, so concurrent loads and registrations race on the same lookup table. Sharing it safely needs a lock around every lookup and registration. Give each thread its own unit of work and its own map instead.
- **A million-row batch run through one unit with no clear** — Every row the batch touches stays in the map until the unit ends. A batch over a million rows holds a million objects, so memory grows with the batch and can run out before the commit. Clear the map at fixed intervals, or break the batch into smaller units.
- **Trusting the map to stop lost updates between two requests** — Each request holds its own object for the same row, because each has its own map. Both edit, and the later commit overwrites the earlier one without a trace. Guard the write with a version check, as in [optimistic concurrency control](../distributed/coordination/optimistic-concurrency-control.md).

## Use cases
<!--meta block=usecases-->

- **A request that edits an order from two code paths and saves once** — The [unit of work](unit-of-work.md) needs one object per row to know what changed. With the map underneath, the commit writes each changed row once.
- **A hand-written data layer with no ORM** — Keep an explicit map per unit of work that a [repository](repository.md) checks before each load by key. The [data mapper](data-mapper.md) then builds an object only on a miss, so every caller in that unit shares one object per row.
- **An ORM session scoped to one request** — Hibernate's Session, SQLAlchemy's Session and an Entity Framework Core DbContext keep the map for you. Scope the session to one request, so the map is thrown away with it. Rows stay stale inside the request, and the next request sees fresh ones.
- **A domain model with back links between entities** — An order points at its customer, and the customer's history points back at the order. Loading through the map stops at the object already built, so the graph loads once with no endless recursion.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an identity map consulted by the repository, scoped to one unit of work"
class IdentityMap {
  private items = new Map<string, Promise<object>>();
  private key(type: string, id: number) { return `${type}:${id}`; }

  get<T>(type: string, id: number): Promise<T> | undefined {
    return this.items.get(this.key(type, id)) as Promise<T> | undefined;
  }
  put(type: string, id: number, load: Promise<object>) {
    this.items.set(this.key(type, id), load);
  }
  evict(type: string, id: number) { this.items.delete(this.key(type, id)); }
  clear() { this.items.clear(); }
}

class OrderRepository {
  constructor(private map: IdentityMap, private db: Db) {}

  find(id: number): Promise<Order> {
    const inFlight = this.map.get<Order>("Order", id);
    if (inFlight) return inFlight;                       // same promise, same instance, even for concurrent finds
    const load = this.db.selectOrder(id).then(row => new Order(row));   // build once
    this.map.put("Order", id, load);                     // register the in-flight load before awaiting
    load.catch(() => this.map.evict("Order", id));       // a failed load must not stay cached
    return load;
  }
}
// One IdentityMap per unit of work: create it at the start, drop it at the end; in a batch job call clear() every N rows.
```

## In the wild
<!--meta block=wild-->

- **Hibernate ORM** — 7.x, current; the Session's persistence context keeps one instance per entity type and id, so a second load returns the same object. {#wild-hibernate}
- **SQLAlchemy** — 2.x, current; the Session's identity map hands back the object already loaded when a query returns a row it holds. {#wild-sqlalchemy}
- **Entity Framework Core** — 10, long-term support since 2025; a DbContext's change tracker returns the tracked instance for any key it already tracks. {#wild-efcore}
- **Doctrine ORM** — 3.x, current; the UnitOfWork's identity map keeps one managed object per row within an EntityManager. {#wild-doctrine}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **unit-of-work scope** — how long one map lives, such as a request or a message. A longer scope saves more queries and keeps stale data and memory for longer.
- **batch size between clears** — how many rows a bulk job loads before it empties the map. A smaller batch bounds memory and costs more reloads.
- **weak versus strong references** — whether the map holds objects strongly or lets unused ones be collected. Weak references cap memory and weaken the identity guarantee.

### Signals to watch
<!--meta polarity=signal-->

- **objects in the map at commit** — should match the rows you meant to touch; far more means the unit is too wide.
- **queries per request** — a rise after a change can mean reads are bypassing the map.
- **memory of long-running jobs** — grows steadily if nothing clears the map.

### Failure modes under load
<!--meta polarity=failure-->

- **unbounded batch** — a job holds every row it has loaded, and memory climbs until the process runs out.
- **stale row overwrites** — a long unit serves a row another writer changed minutes ago, so a later save overwrites their change. Keep the unit short, and guard the save with a version check as in \<a href="../distributed/coordination/optimistic-concurrency-control.md">optimistic concurrency control\</a>.
- **map shared across threads** — a thread gets an object another thread is half-way through changing.

### Readiness checklist
<!--meta polarity=check-->

- create one map per unit of work and drop it when the unit ends
- route every read, including query results and lazy loads, through the map
- clear or split the unit in any job that loads more rows than memory holds; size each batch as the memory budget divided by the measured bytes per loaded object, and start low
- keep the map out of shared state, or lock it

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Check a map by key before every load, so two reads of one row give one object. {#fluency-enterprise-application-patterns}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Unit of Work](./unit-of-work.md) — The unit of work needs one object per row to track changes.
- [Repository](./repository.md) — The repository checks the map before each load.
- [Data Mapper](./data-mapper.md) — The mapper builds objects only on a map miss.
- [Optimistic Concurrency Control](../distributed/coordination/optimistic-concurrency-control.md) — Version checks on write catch what the map's stale view missed.

**Alternative to**

- [In-Process Cache](../caching/in-process-cache.md) — The map gives identity within a unit of work; a cache gives speed across requests.
- [Value Object](../ddd/value-object.md) — Needs no map: a value has no identity.

<!-- relationships:end -->
