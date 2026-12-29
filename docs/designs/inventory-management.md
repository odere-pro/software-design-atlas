---
title: Inventory Management
description: "Track stock across fixed warehouses, move it atomically, and alert when it runs low — an object-oriented design about where mutation and locking belong"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, encapsulation]
status: stable
aliases: [stock management, warehouse inventory]
solves: [two threads bump the same counter and one update silently overwrites the other, moving items between two locations sometimes shows them missing from both or counted twice, my low-stock notification fires over and over once the count sits below the limit, "I want to change how stock alerts are delivered, by email or webhook, without touching the quantity-tracking code", I hold a lock while a callback makes a network call and every other operation stalls behind it]
asks: ["How do I model products held in several depots, with adding, removing and transferring units between them?", "Design a class model that lets staff count goods per site, shift them between sites and get low-quantity warnings.", How would I write a program that keeps count of things in different storerooms?, "In an object-oriented interview, how do I lock two warehouses for a transfer without risking deadlock?"]
---

# Inventory Management

A fixed set of warehouses each hold a count per product. The system receives stock, removes it on fulfilment, and moves it between warehouses. It says which warehouses can ship a quantity, and alerts a manager when a product runs low. It is one process, so the work is where state changes, where the lock sits, and how a slow notification stays off the callers.

## Understanding the problem
<!--meta block=description-->

An in-memory model that counts stock per product across fixed warehouses: add, remove, transfer, never below zero. Products come from an external catalogue. Orders, payments and persistence are out of scope. Every call is thread-safe, and a transfer is atomic.

## Explained
<!--meta block=explain-->

Each warehouse owns its counts, its alert settings and one lock. A manager object routes calls by warehouse id and runs the one job that spans two warehouses: a transfer. A transfer takes both locks, sorted by warehouse id, before it changes anything. No other call on either warehouse runs between a transfer's two steps, and opposite transfers never deadlock: one queues behind the other. A warehouse decides under its lock which alerts a change tripped. A dispatcher delivers them after the unlock, because a listener may spend seconds on a webhook. It costs three things.

- **Contention.** One lock makes every call on a warehouse wait its turn.
- **No in-transit stock.** Stock moves instantly.
- **Overselling.** No reservation exists.

**Example.** A holds 50 units and B holds 0. A transfer of 50 locks A, then B, moves the units and unlocks both. No other call on A or B runs until both locks are released.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. The system holds a fixed set of named warehouses and a count per product in each. An unknown product counts 0. A call naming an unknown warehouse fails with an error and changes nothing.
2. `addStock` raises a count. `removeStock` lowers it, and returns false and changes nothing when the count would go below 0.
3. `transfer` moves a quantity from one warehouse to another. It returns false and changes nothing when the source holds less. It fails with an error when source and destination are the same.
4. `getWarehousesWithAvailability` returns the ids of the warehouses that each held at least the quantity when checked.
5. `setLowStockAlert` registers a threshold and a listener for one product in one warehouse. The listener runs when a change takes the count from the threshold or above to below it.

Load: 5 warehouses, 10,000 products in each, at most 50,000 alert settings. The 16 caller threads send 200 calls a second on average and 2,000 at peak.

Out of scope: the catalogue, orders, payments, reservations, persistence, stock in transit, consistent totals, and the delivery code of each alert type.

### Non-functional (constraints)
<!--meta requirement=nfr-->

- **Thread safety** — 0 lost updates: each count equals the sum of the accepted calls.
- **No negative inventory** — 0 counts below 0. A rejected call changes 0 counts. A quantity of 0 or less is rejected.
- **Atomic transfer** — each transfer moves the full quantity or changes 0 counts, and 0 other calls on either warehouse run between its two steps.
- **Alert discipline** — exactly 1 alert decided per downward crossing, and 0 while the count stays below the threshold. Delivery is at most once, and drops are counted.
- **Pluggable delivery** — a new delivery type needs 0 changes to the manager and the warehouse.
- **Response time** — add, remove and transfer return within 10 ms at p99 at peak, even when a listener takes 5 s.
- **Lock wait** — the wait for a warehouse lock stays under 1 ms at p99 at peak.

## Right-sizing
<!--meta block=sizing-->

**Rate.** A sale opening sends orders together, so the peak factor is 10: 200 × 10 = 2,000 a second.

**Lock hold.** Assume a call holds a warehouse lock for 30 µs: one map read and write and one threshold check (not measured). A transfer holds both locks for both steps, 2 × 30 = 60 µs.

**Contention.** Worst case, every peak call hits one warehouse, and 5% are transfers (assumed). Then 1,900 × 30 µs + 100 × 60 µs = 63 ms of each second, so the lock is busy 6.3%. With 16 threads on one lock, the last waits for 15 holds: 15 × 30 µs = 450 µs. If all 15 are transfers, it waits 15 × 60 = 900 µs, under the 1 ms bound.

**Writes.** Memory only. With 5% transfers writing two counts, at most 2,000 + 100 = 2,100 writes a second.

**Memory.** 5 × 10,000 counts and 50,000 alert settings, each an assumed 100 B, total about 10 megabytes (MB).

**Alerts.** Assume 40% of peak calls are removals, 800 a second, and 1.25% of them cross a threshold: 10 alerts a second. Assume a typical listener takes 200 ms (not measured): 4 threads drain 20 a second, twice the need. At the 5 s NFR-6 allows they drain 0.8 a second. The queue then fills in 10,000 / 9.2 ≈ 1,090 s, and new alerts are dropped and counted. If every listener hangs, a queue fed at 10 a second grows 10 × 100 B = 1 KB a second. That is 3.6 MB an hour. A bound of 10,000 is 1 MB.

## Core entities
<!--meta block=entities-->

- **InventoryManager** — the only public class. It owns an immutable `Map<warehouseId, Warehouse>`, so reading the map needs no lock. It checks input, routes calls, and runs the transfer and the scan (`getWarehousesWithAvailability`).
- **Warehouse** — one location: `Map<productId, long>` of counts, `Map<productId, List<AlertConfig>>` of alerts, and one plain lock (not reentrant: a thread that asks for it twice blocks). It enforces "no negative stock" and decides which alerts a change tripped.
- **AlertConfig** — an immutable [value object](../patterns/ddd/value-object.md): a `threshold` and an `AlertListener`.
- **AlertListener** — the interface a delivery type implements: `onLowStock(warehouseId, productId, currentQuantity)`.
- **Product — not a class.** The catalogue is external, so a product is a string key.

Counts are 64-bit integers. No call limits a quantity, so in Java two huge `addStock` calls can wrap a count below 0, a gap in NFR-2.

## The interface
<!--meta block=interface-->

Errors follow one rule: a fault by the caller raises an error and changes nothing, and a shortage returns false. Faults are `UnknownWarehouse` (any method), `InvalidQuantity` (0 or less) and `InvalidTransfer` (same warehouse twice). An `AlertListener` must set its own network timeout, at most 5 s. The dispatcher never interrupts a thread, so a listener that ignores the timeout holds one of its 4 threads until it returns. At start the host loads counts with `addStock`, one call per product, before it registers alerts or serves callers. Each `setLowStockAlert` call adds a setting, so a repeated call doubles the alert, and no call removes one. In growth step 1, `dispatcher.submit` means calling each listener directly on the caller thread.

```python summary="Pseudocode — the public API and the transfer"
class InventoryManager:
    addStock(warehouseId, productId, qty)         -> void      # UnknownWarehouse, InvalidQuantity
    removeStock(warehouseId, productId, qty)      -> boolean   # false if short
        # qty > 0; w = warehouse(warehouseId); with w.lock: alerts = w.removeLocked(...)
        # if alerts is None: return false
        # dispatcher.submit(alerts); return true               # after the unlock
    transfer(productId, fromId, toId, qty)        -> boolean   # false if the source is short
        # qty > 0; fromId != toId else InvalidTransfer; resolve both ids before any lock
        # first, second = the two warehouses sorted by id
        # with first.lock, second.lock:
        #     alerts = src.removeLocked(productId, qty)        # None if short
        #     if alerts is not None: dst.addLocked(productId, qty)
        # if alerts is None: return false
        # dispatcher.submit(alerts); return true               # only the source can fall
    getWarehousesWithAvailability(productId, qty) -> List      # ids; one lock at a time
    setLowStockAlert(warehouseId, productId, threshold, listener) -> void

class Warehouse:
    removeLocked(productId, qty)    # the caller holds the lock; this method takes none
        # have = counts.get(productId, 0); if have < qty: return None
        # counts[productId] = have - qty
        # return [Alert(c.listener, id, productId, have - qty)
        #         for c in configs.get(productId, []) if have >= c.threshold > have - qty]
    addLocked(productId, qty)       # counts[productId] += qty
```

## How the system is built
<!--meta block=architecture-->

The manager takes the warehouse lock in each mutating call and runs only `Locked` helpers under it.

```mermaid caption="The manager routes and coordinates. Each warehouse owns its counts, alerts and lock. The dispatcher runs listeners behind an interface."
classDiagram
    class InventoryManager {
        -Map~String,Warehouse~ warehouses
        +addStock(warehouseId, productId, qty) void
        +removeStock(warehouseId, productId, qty) boolean
        +transfer(productId, fromId, toId, qty) boolean
        +getWarehousesWithAvailability(productId, qty) List
        +setLowStockAlert(warehouseId, productId, threshold, listener) void
    }
    class Warehouse {
        -String id
        -Map~String,long~ counts
        -Map~String,List~ configs
        -Lock lock
        +removeLocked(productId, qty) List
        +addLocked(productId, qty) void
    }
    class AlertConfig {
        -long threshold
        -AlertListener listener
    }
    class AlertListener {
        +onLowStock(warehouseId, productId, currentQty) void
    }
    class AlertDispatcher {
        -BoundedQueue alerts
        +submit(alerts) void
    }
    InventoryManager "1" o-- "*" Warehouse : owns
    InventoryManager --> AlertDispatcher : submits after unlock
    Warehouse "1" o-- "*" AlertConfig : holds
    AlertConfig --> AlertListener : holds
    AlertDispatcher ..> AlertListener : calls
```

### Components & communication {#architecture-h3-1}

- **InventoryManager** — input checks, routing, transfer, scan. Forced by FR-1, FR-3, FR-4 and NFR-2; a transfer needs one place that sees two warehouses. Rejected: callers lock warehouses themselves; without the manager they can lock in opposite orders and deadlock.
- **Warehouse** — counts, alerts, one plain lock. Forced by FR-2, FR-5, NFR-1 and NFR-7.
- **AlertConfig** — threshold and listener, immutable. Forced by FR-5. Rejected: a bare callback. Without it, the threshold lives in each listener and the warehouse cannot decide the crossing.
- **AlertListener** — one method. Forced by NFR-5. Rejected: the warehouse calls an email or webhook client directly. Without the interface, it names a delivery type.
- **AlertDispatcher** — bounded queue and 4 threads. Forced by NFR-6 (deep dive 5).

### Where each requirement lands {#architecture-h3-2}

- FR-1 — immutable warehouse map (interface).
- FR-2 — `removeLocked` rejects a shortage (deep dive 2).
- FR-3 — `transfer` (deep dive 3).
- FR-4 — scan, one lock at a time (deep dive 1).
- FR-5 — `AlertConfig`, crossing check (deep dive 4).
- NFR-1 — one lock per warehouse (deep dive 1).
- NFR-2 — quantity check and shortage check (deep dive 2).
- NFR-3 — both locks in id order (deep dive 3).
- NFR-4 — crossing check (deep dive 4).
- NFR-5 — `AlertListener` (deep dive 5).
- NFR-6 — dispatcher (deep dive 5).
- NFR-7 — short holds (deep dive 1, Right-sizing).

## Deep dives
<!--meta block=deepdives-->

### 1 · One lock per warehouse → NFR: thread safety, lock wait

**Guard each warehouse's state with one plain lock, reads included.** Without it, two threads read 20, one writes 30, the other 25, and 10 units vanish. A read needs the lock too, or it may see a stale value or a map mid-resize. This is the [Monitor Object](../patterns/concurrency/monitor-object.md) pattern.

- **Lock per product (deferred).** It needs concurrent maps, a lock table that grows with the products, and the ordering rule again for every transfer. Move to it when the wait at p99 reaches 1 ms or one lock is busy above 50%. The stated load stays below both (Right-sizing).
- **One lock per warehouse (chosen).** It is the simplest that meets thread safety.

The scan takes one lock at a time, so it is not a snapshot. Taking every lock in id order would give a consistent total but stall every warehouse during the scan.

### 2 · Validate inside the lock → NFR: no negative inventory

**Reject bad input before any lock; test the shortage under the lock.** A quantity of 0 or less is rejected first: `removeStock(-5)` would raise a count. The shortage test `have < qty` sits in the same lock hold as the subtraction, or another thread can drain the stock in between.

### 3 · Both locks, in id order → NFR: atomic transfer

**A transfer takes both warehouse locks, sorted by id, before it changes anything.** Each version below closes a gap the one above leaves open:

- **Check, then move (rejected).** The lock is released between check and removal. Thread A confirms 50 units, thread B removes them, and A adds 50 phantom units to the destination. This is a [race](../hazards/race-condition.md).
- **Trust the return value (rejected).** The transfer calls `removeStock`, and calls `addStock` if it returned true. Each call takes its own lock, so other calls can run between the two, which NFR-3 forbids. No read shows this gap today, because each read locks one warehouse at a time.
- **Lock both, in id order (chosen).** While both locks are held, no other call touches either warehouse. Sorting stops opposite transfers from each holding one lock and waiting for the other, a [deadlock](../hazards/deadlock.md). It is [pessimistic locking](../patterns/distributed/coordination/pessimistic-locking.md).

### 4 · Alert on the downward crossing → NFR: alert discipline

**Compare the count before and after, and alert only when `before >= threshold > after`.** Alerting whenever the count is below the threshold repeats on every removal. Recovery re-arms the check, so no `hasFired` flag exists. Only `removeLocked` runs it, because `addStock` only raises a count. The decision happens under the lock, so exactly one call sees each crossing. This is the [Observer](../patterns/gof/behavioral/observer.md) pattern.

### 5 · Dispatcher and listener interface → NFR: pluggable delivery, response time

**The warehouse depends on `AlertListener`, never on a delivery type. Listeners run on an `AlertDispatcher`, never under a lock or on the caller thread.** This is [dependency inversion](../principles/dependency-inversion.md).

- **Inline after the unlock (rejected for peak).** The caller waits for the webhook, so a 5 s listener breaks the 10 ms bound.
- **Under the lock (rejected).** Every call on that warehouse waits behind one slow callback.
- **Unbounded queue (rejected).** A hung listener grows it without limit.
- **Bounded queue and 4 threads (chosen).** The manager submits after the unlock. A full queue drops the alert and counts it. A listener that throws is logged and the thread goes on. The drop count pages someone. Delivery order is not guaranteed, so each alert carries the count at the crossing.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **InventoryManager** — no AWS service; a Java 21 class, or a Python 3.12 class.
- **Warehouse** — no AWS service; `ReentrantLock` never taken twice, or `threading.Lock`.
- **AlertConfig** — a Java record, or a frozen dataclass.
- **AlertListener** — an interface; an implementation may call Amazon SNS, or a webhook client.
- **AlertDispatcher** — Java: `ThreadPoolExecutor` with 4 threads, an `ArrayBlockingQueue` of 10,000 and a `RejectedExecutionHandler` that drops and counts, because the default one throws. Python: 4 `threading.Thread` workers on a `queue.Queue(10000)`; `submit` calls `put_nowait` and counts each `queue.Full`.

### Cost
<!--meta polarity=cost-->

- **Nothing to run** — a library inside the host service, as of 2026-11.
- **Engineering time** — the only spend.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — one engineer: one week for step 1, three days for the rest.
- **Run** — the host service team.
- **Watch** — operation p99 above 10 ms; lock wait p99 above 1 ms; dispatcher queue above 5,000; any dropped alert.
- **Pages someone** — Lock wait climbs: find the hot warehouse pair, consider per-product locks. Drops start: find the hung listener. Counts empty after a restart: the host reloads them (interface).

## How it grows
<!--meta block=growth-->

- **Step 1 · Manager and warehouses** — One plain lock per warehouse, input checks, ordered transfer, scan, crossing check, listeners called after the unlock on the caller thread. Meets FR-1 to FR-5 at 2,000 calls a second.
- **Step 2 · Dispatcher** — A slow webhook on the caller thread breaks NFR-6 (deep dive 5). Add `AlertDispatcher` with 4 threads (Right-sizing) and a queue with no limit.
- **Step 3 · Bound the queue** — A hung listener grows that queue without limit. Cap it at 10,000 alerts (Right-sizing), drop and count when full. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The biggest flaw: one lock per warehouse makes every call on it wait its turn.

### What it buys
<!--meta polarity=pro-->

- **A transfer is all or nothing** — both locks are held across both steps.
- **Alerts reset themselves** — the crossing check needs no flag.
- **Slow listeners block no caller** — they run off the lock and off the caller thread. They can delay other alerts.
- **Delivery is swappable** — a new delivery type changes no warehouse code.

### What it gives up
<!--meta polarity=con-->

- **A scan or a total is not a snapshot** — each warehouse is read at a different moment.
- **Stock moves instantly** — no in-transit record.
- **Overselling is possible** — a reservation layer must sit on top.
- **Alerts are at most once and may arrive out of order** — a full queue drops them.
- **Plain locks forbid nesting** — every method that runs under the lock must be a `Locked` helper that takes none.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Transfer locks both warehouses in id order** — It takes both locks before it changes a count. An opposite transfer queues on the same first lock, so it cannot [deadlock](../hazards/deadlock.md).
- **Alerts decided under the lock, delivered by the dispatcher** — The warehouse knows only the [observer](../patterns/gof/behavioral/observer.md) contract.

### Bad
<!--meta polarity=bad-->

- **Check, then move, one locked call at a time** — Nothing holds the source between the check and the removal.
- **Locks taken in call order** — A to B and B to A each hold one lock and wait forever.

## Use cases
<!--meta block=usecases-->

- **Counting stock across a fixed set of warehouses** — Give each warehouse its own counts and lock.
- **Moving stock between two locations** — The move must look atomic. Take both locks in id order.
- **Low-stock alerts with swappable delivery** — You want a notice when a count drops through a threshold.

## What's expected at each level
<!--meta block=levels-->

- **Junior** — a working system: a manager coordinating warehouses, counts updated, a negative result rejected, an unknown warehouse id handled. A hint about locks is fine.
- **Mid-level** — clean separation without prompting. Adds basic locking and the listener interface. May miss the check-then-move race until nudged.
- **Senior** — handles concurrency alone. Catches the race in a naive transfer, explains the gap between removal and addition, and locks both warehouses in a fixed order. Keeps listeners off every lock and weighs coarse against per-product locks with a number.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Race Condition](../hazards/race-condition.md) — the check-then-move transfer and an unlocked addStock are read-modify-write races; the per-warehouse lock closes them
- [Deadlock](../hazards/deadlock.md) — two opposite-direction transfers each hold one warehouse lock and wait on the other unless locks are taken in sorted id order

**Demonstrates**

- [Monitor Object](../patterns/concurrency/monitor-object.md) — each Warehouse guards its quantity map and alert configs behind its own plain lock, admitting one thread at a time
- [Observer](../patterns/gof/behavioral/observer.md) — a registered listener is called only when a count crosses down through a threshold, decoupling 'stock is low' from 'what to do about it'
- [Dependency Inversion Principle](../principles/dependency-inversion.md) — Warehouse depends on the AlertListener interface, never on a concrete email or webhook client, so delivery is swappable without touching stock code
- [Pessimistic Locking](../patterns/distributed/coordination/pessimistic-locking.md) — transfer acquires both warehouse locks up front, in sorted id order, and holds them across the move to guarantee atomicity
- [Facade](../patterns/gof/structural/facade.md) — InventoryManager is the single public surface that routes and coordinates over the hidden warehouse map
- [Value Object](../patterns/ddd/value-object.md) — AlertConfig is an immutable pairing of threshold and listener, with duplicate-suppression handled by the crossing check rather than any state on the config
- [Separation of Concerns](../principles/separation-of-concerns.md) — cross-warehouse orchestration lives in the manager while per-location counts, locking, and alerts stay inside each warehouse

<!-- relationships:end -->
