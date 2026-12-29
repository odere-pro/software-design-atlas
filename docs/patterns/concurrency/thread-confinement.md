---
title: Thread Confinement
description: Remove data races by giving each thread sole ownership of its data
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, isolation, state-management]
status: stable
aliases: [shared-nothing, thread ownership, thread-local storage, thread-per-core, single writer, stack confinement]
solves: [locks everywhere are killing throughput and I still get races, I cannot tell which thread is allowed to touch this mutable object, two threads keep corrupting the same shared structure, a request's data leaks into another request because worker threads share one mutable object, the crash disappears as soon as I add logging or attach a debugger]
asks: [How do I make mutable state safe without mutexes by letting only one worker ever read or modify it?, What is the approach where every piece of memory belongs to one worker and others must send it messages?, "How can I make sure only one worker ever touches my list, so nobody else can mess it up?", Can I pin each account's in-memory balance to one event loop by key hash and drop the mutexes entirely?]
---

# Thread Confinement

Give each piece of mutable state one owning thread. With that state unshared, it needs no lock and has no data race to reason about.

## What it is
<!--meta block=description-->

Every race needs mutable state touched by more than one thread. Locks control the shared access; thread confinement removes the sharing. Each piece of mutable state gets one owning thread, and requests are routed to the owner. The state then needs no lock, and no data race on it is possible. To use several owners you must split the state cleanly, and work that spans owners becomes hard.

## Explained
<!--meta block=explain-->

Thread confinement gives each piece of data one owning thread. Only that thread reads or changes it, so no lock is needed, and any other thread that wants something done sends the owner a request. Because the data is not shared, a data race on it cannot happen. A check and a change sent as two messages can still race, so send them as one. Choose confinement over locks when the state splits cleanly by key, such as by account id, and most operations need only one owner. State that does not split can still have one owner thread, but one core then limits its throughput.

- **Cross-owner work** An operation spanning two owners cannot take two locks; send messages or use a coordinator, and plan how it stays consistent.
- **Hot keys** A hot key pins one thread at full while others idle; split the key more finely or rebalance owners.
- **Enforcement** A thread reaching into another's data brings every race back; route all access through the owner queue and check thread identity in debug builds.

**Example.** Four worker threads own accounts by id mod 4. The service gets 1,000 requests a second at 2 ms each, and one account takes 400 of them. Its thread gets those 400 plus 150 of the other 600, so 550 requests, which is 1,100 ms of work every second. It is overloaded, while the other three threads do 300 ms each and sit 70 percent idle. No other thread may help. A transfer from account 4 to account 5 crosses two owners, so it becomes two messages and needs a plan if the second fails.

## How it works
<!--meta block=structure-->

```mermaid caption="Where did the lock go? Step 2 puts every request for a key in the queue of the one thread that owns it, and that queue is the synchronized hand-off. Step 4 then touches state no other thread can reach, so a second thread has nothing to race against."
flowchart LR
    C["Clients"]:::ext
    R["Router"]
    subgraph Own["Each key has exactly one owning thread"]
        Q1["Queue 1"]
        T1["Thread 1"]
        S1[("Keys with hash mod 2 = 0")]
        Q2["Queue 2"]
        T2["Thread 2"]
        S2[("Keys with hash mod 2 = 1")]
    end
    C -->|"1 request for a key"| R
    R -->|"2 hash the key, pick its owner's queue"| Q1
    Q1 -->|"3 one request at a time"| T1
    T1 -->|"4 read and write, no lock"| S1
    T1 -->|"5 reply"| C
    R -->|"6 a key with an odd hash goes to the other queue"| Q2
    Q2 -->|"7 one request at a time"| T2
    T2 -->|"8 its own state, never thread 1's"| S2
    T2 -->|"9 reply"| C
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Stack confinement** — The simplest form, and free: state that lives only in a method's local variables is reachable by one thread, the caller. It stops being confined the moment you publish a reference.
- **Thread-local storage** — Each thread gets its own private instance of a variable, such as a non-thread-safe formatter, a scratch buffer or a database connection. The runtime keys the storage by thread, so there is no shared instance to guard. A pooled thread outlives the request, so clear any request data when the task ends.
- **Single-threaded [event loop](./reactor.md)** — All state changes run on one thread. Concurrency comes from non-blocking I/O multiplexed around the loop, not from more threads on the data. Redis and Valkey command execution and Node's event loop work this way.
- **Sharded / thread-per-core ownership** — Split the dataset into N partitions and pin each one to a thread or core. Route each request to its shard's owner. Every shard's hot path stays lock-free while all cores work, as in ScyllaDB on Seastar and Dragonfly.
- **[Actor model](./actor-model.md) (message passing)** — The shared-nothing idea realized as isolated actors that own their state and communicate only by messages. Cross-partition work becomes an explicit message rather than a shared memory access, which is exactly how confinement handles operations that span owners.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Data races on confined state are impossible**, not merely guarded. The state is not shared, so no two threads interleave on it, provided every access goes through the owner.
- **No locks on the owned state** — no contention on it and no lock-ordering deadlocks. No processor time goes to spinning or context switches on its mutex.
- **Each owner is a plain single-threaded program** you can reason about in order, without auditing interleavings.
- **Scales across cores by adding partitions** — a thread-per-shard design turns more cores into more throughput without more lock contention, while keys spread evenly.

### Cons
<!--meta polarity=con-->

- **Needs a clean partition to use several owners** — state that does not divide can still have one owner thread. One core then limits its throughput.
- **Cross-partition work is expensive** — an operation spanning two owners cannot just take two locks. The operation needs message passing or a coordinator, and its own plan for staying consistent.
- **Load can skew** — a [hot partition](../../hazards/hot-partition.md) pins one thread at full while its peers idle. The busy owner becomes the bottleneck, because no other thread can help with its data.
- **Only as good as its enforcement** — one thread reaching into another's slice silently brings back every race you removed. Nothing stops that access by default.
- **Trades synchronization complexity for architectural complexity** — the hard part moves from locks to partitioning and routing rather than disappearing. Each request from another thread also pays for a queue hand-off and a wake-up, which can cost more than an uncontended lock.
- **Message-level races remain** — the owner runs one message at a time, not a read-then-write sequence spanning two, so keep each invariant inside one message.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **State partitions cleanly by owner** — a keyspace, a shard key, a per-connection or per-session scope — and most operations stay inside one partition.
- **Lock contention is the measured bottleneck** — threads queue on shared locks instead of doing work. You prefer to remove the sharing than to keep tuning the locking.
- **You want correctness you can reason about in order**, one owner per thread, as in a thread-per-core engine whose hot path must stay lock-free.

### Avoid when
<!--meta polarity=avoid-->

- **Operations routinely span partitions** — the cross-owner message passing or coordination costs more than the locking it replaces.
- **The state will not divide and one owner is too slow** — a forced partition only moves the races to the operations that cross shards.
- **A plain lock or monitor already suffices** — for human-triggered, low-contention work, confinement is architectural overkill.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Route each account to one owning worker** — Four workers own accounts by id mod 4, and every request goes to its account owner. Each worker changes its balances with no lock, so no thread waits on a mutex. No data race on a balance can happen while all access goes through the owner.

  ```typescript
  const owners = [0, 1, 2, 3].map(() => new Worker("./account-owner.js"));

  function route(req: { accountId: number }) {
    // only this owner ever reads or writes the account
    owners[req.accountId % owners.length].postMessage(req);
  }
  ```

- **Give each thread its own non-thread-safe formatter** — Keep one formatter per thread in thread-local storage instead of sharing one behind a lock. No thread can reach another thread instance, so you need no synchronization at all. On pooled threads, keep the formatter for later tasks, but undo any setting a task changed. Clear a per-thread value that holds request data when the task ends, because the reused thread carries it into the next task.

- **Run every command of an in-memory store on one thread** — One thread mutates all the data, and non-blocking I/O feeds it commands. With one writer there are no locks and no data races by construction. Keep each invariant inside one synchronous step, because an await lets the loop run other handlers.

- **Check and change inside one message** — Send the owner one message, such as debit 50 if the balance covers it. Do not send a read message and then a write message. A check-then-act split across two messages races like an unlocked read-then-write.

### Bad
<!--meta polarity=bad-->

- **A reporting thread reads the owner map directly** — To skip a message round trip, a second thread reads a worker account map in place. Every race you removed comes back silently. Route all access through the owner queue, and check thread identity in debug builds to catch the leak.
- **One hot account pinned to one thread** — One account takes 400 of 1,000 requests a second at 2 ms each. Its owner gets 550 requests, 1,100 ms of work a second, and falls behind while three peers sit 70 percent idle. No other thread can help. On a thread of its own, the hot account needs 800 ms of work a second, which fits.
- **Confining a workload made of transfers** — When most operations move money between two accounts, each one crosses two owners. Every transfer becomes two messages and needs a plan for when the second fails. That costs more than the lock it replaced, so use a plain lock.
- **Forcing shards onto state that will not divide** — Splitting state with no natural owner into shards does not remove the races. It moves them to the operations that cross shards. If the data does not divide cleanly by key, give all of it one owner thread, or keep the lock.

## Use cases
<!--meta block=usecases-->

- **A key-value store that must use every core** — Split the keys into partitions, pin each partition to one core and route requests to it. The hot path stays lock-free, and more cores add throughput without more lock contention while keys spread evenly.
- **A session cache behind one lock** — A service has 32 threads that share one session map. A profile shows them mostly waiting for the map's lock. Split the sessions by session id across owner threads and route each request to its owner. The lock wait goes away, and each request pays for a queue hand-off instead.
- **Per-connection or per-session state** — Let the thread that handles a connection or session own its state. When that thread serves every request of the scope, the partition needs no routing at all. If requests can land on any thread, route them to the owner first.
- **Working values that never leave a method** — Keep scratch values in local variables, which only the calling thread can reach. Such values need no guard. The safety ends the moment you publish a reference to one.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a sharded store: each key routes to one owning Worker, and postMessage is the only hand-off"
// owner.ts — the body of each Worker. Only this thread can reach `data`.
import { parentPort } from "node:worker_threads";
const data = new Map<string, string>();
// The owner loop: the runtime hands over one message at a time, and each runs to the end.
parentPort!.on("message", ({ id, op, key, value }) => {
  if (op === "set") data.set(key, value);
  parentPort!.postMessage({ id, value: data.get(key) });
});

// store.ts — the main thread routes each key to its owner and never touches a shard's Map.
// postMessage is the one synchronized point: a cross-thread queue the runtime guards.
import { Worker } from "node:worker_threads";
const owners = Array.from({ length: 4 }, () => new Worker("./owner.js"));
const pending = new Map<number, (v?: string) => void>();  // confined to the main thread
let nextId = 0;
// Left out: a Worker that fails. Without an "error" listener its error stops this process, and
// after an exit its promises never settle. Handle both events: reject its pending and later requests.
for (const w of owners) w.on("message", ({ id, value }) => { pending.get(id)?.(value); pending.delete(id); });

function ownerOf(key: string): Worker {  // a key always routes to the same owner
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return owners[Math.abs(h) % owners.length];
}

function send(op: "get" | "set", key: string, value?: string): Promise<string | undefined> {
  const id = nextId++;
  return new Promise(resolve => { pending.set(id, resolve); ownerOf(key).postMessage({ id, op, key, value }); });
}
```

## In the wild
<!--meta block=wild-->

- **Dragonfly** — Redis-compatible store, since 2022; each thread owns one shard of the keyspace, so commands on its keys run without locks. {#wild-dragonfly}
- **Redis and Valkey** — Valkey forked 2024; one main thread runs every command, and I/O threads (Redis 6+) take the socket reads and writes. {#wild-redis-valkey}
- **ScyllaDB on Seastar** — since 2015; shard-per-core, each core owns its data and reaches other cores only through message queues. {#wild-scylladb-seastar}
- **Android main thread** — since Android 1.0; views are not thread-safe. Only the main thread touches them, and other threads post work to it. {#wild-android-main-thread}
- **Java ThreadLocal** — since Java 1.2; one copy per thread; clear request data with `remove()`. On virtual threads, `ScopedValue` (Java 25) suits request context. {#wild-java-threadlocal}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Confinement scheme** — Stack-local data, `ThreadLocal`, one owner thread or event loop, or an executor per key. Each fixes ownership differently and caps throughput differently.
- **Number of owner threads or shards** — The more shards, the more parallelism and the more state split across owners. Keys must map to a shard consistently.
- **Hand-off queue bound** — Bounded or unbounded queue into the owner thread. Unbounded hides overload as memory growth; bounded forces a rejection policy.
- **Cleanup of per-thread values** — Which `ThreadLocal` values are cleared with `remove()` when the work ends. Clear request data, because pooled threads outlive the request; a reusable formatter can stay.

### Signals to watch
<!--meta polarity=signal-->

- **Owner thread queue depth and wait time** — Time a task waits before the owner runs it. Growth means the single thread is the ceiling.
- **Owner thread busy ratio** — Share of time the thread is running rather than idle. Near 100 percent means no headroom.
- **Thread-affinity assertion failures** — Counts of code touching confined data from a thread that does not own it, if you assert ownership in code.

### Failure modes under load
<!--meta polarity=failure-->

- **One hot owner saturates** — All work for a key set runs on one thread. Its queue grows and latency climbs while other cores sit idle.
- **Reference escapes the owner** — A confined object is handed to another thread by a callback or shared field. You see a rare, unreproducible race.
- **Stale `ThreadLocal` in a pool** — A value from one request is still there when the thread serves the next. You see one user's data in another's request, or memory that never frees.
- **Blocking call on the owner** — A slow call blocks every task the thread owns, so unrelated requests stall together.

### Readiness checklist
<!--meta polarity=check-->

- Confined data is never passed out as a live mutable reference; hand off a copy or transfer ownership
- Every `ThreadLocal` that holds request data is cleared in a `finally` block
- Blocking calls are banned from owner threads or moved to another pool
- A load test measures the throughput ceiling of one owner
- Ownership is asserted at entry points so a violation fails loudly in tests

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Give each piece of mutable state a single owning thread. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Reactor](./reactor.md) — A single-threaded command loop is confinement with non-blocking I/O around it
- [Channels](./channels.md) — Confinement keeps a value in one task; a channel moves it to the next owner

**Alternative to**

- [Monitor Object](./monitor-object.md) — Don't guard shared state with a lock — remove the sharing so no lock is needed
- [Immutability](../functional/immutability.md) — Immutability shares data freely because it never changes; confinement keeps data mutable but lets only one thread touch it
- [Mutex](./mutex.md) — Gives each value to one thread, so no lock is needed
- [Active Object](./active-object.md) — Both confine state to one thread; Active Object adds a method-call proxy, a queue and futures, while confinement only requires one owner
- [Lock-Free](./lock-free.md) — Share one word without a lock instead of giving it one owner
- [Read-Write Lock](./rw-lock.md) — When many threads must read the same data, a read-write lock lets them share it

**Generalizes**

- [Actor Model](./actor-model.md) — The actor model is one realization: message-passing confinement

**Prevents**

- [Race Condition](../../hazards/race-condition.md) — Only one thread touches the state, so it has no data race; a check and a change sent as two messages can still race
- [Deadlock](../../hazards/deadlock.md) — No shared locks, so no lock-order cycle; owners that wait on each other's queues can still deadlock
- [Priority Inversion](../../hazards/priority-inversion.md) — Removes the shared lock a priority inversion forms on

**Exposed to**

- [Hot Partition](../../hazards/hot-partition.md) — A hot key pins its one owner thread while the others idle

<!-- relationships:end -->
