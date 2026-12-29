---
title: Parking Lot
description: "Assign a compatible spot, issue a ticket, and price the stay — an object-oriented design about where each piece of state belongs"
area: designs-foundational
owner: Oleksandr Derechei
tags: [low-level-design, encapsulation, separation-of-concerns, state-management]
status: stable
aliases: [parking garage, parking system]
solves: [where should this piece of state live — on the entity or on the manager that owns it, my data class is quietly turning into a calculator with its own business rules, two requests both see the same resource as free and both claim it, how do I keep a record object from reaching deep into my domain model, every rule about which item fits where lives in one giant if-else at the top]
asks: ["How do I model vehicles, spaces and tickets as classes for an object-oriented interview question?", "Design a garage application where drivers take a ticket at the gate, get a space and pay when leaving.", How do I write a program that gives each car a place and works out what to pay?, "Should a car space hold an occupied flag, or should occupancy be derived from active tickets under one lock?"]
---

# Parking Lot

A parking lot assigns an arriving vehicle a compatible spot, issues a ticket, and charges by the hour on exit. As a low-level design it is about placement: which object owns occupancy, where pricing lives, and how far a record may reach.

## Understanding the problem
<!--meta block=description-->

A lot assigns a compatible spot and issues a ticket on entry. On exit it checks the ticket, charges for the time parked and frees the spot. The lot is small and runs in one process, so the work is object modelling. It asks which classes exist, what state each owns, and how to avoid building more than the load needs.

## Explained
<!--meta block=explain-->

Keep spots and tickets as immutable records and put every rule in one lot object. A spot is taken when an active ticket names it, so occupancy has no second record. Choose that over a flag on the spot when the software assigns the spot and does not sense the car in it. One lock makes find-and-claim a single step. Pricing is one method on the lot.

**Example.** Gates A and B ask for a car spot at once. A takes the lock, sees no ticket naming C-12, stores one and returns it. B then sees C-12 taken and gets C-13. When A's car leaves, exit deletes the ticket and C-12 is free.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Support three vehicle types (motorcycle, car, large); each fits only the spot type of the same name.
2. On entry, return a ticket naming a free spot of the vehicle's type.
3. On exit, charge the hourly rate times the hours parked, rounded up, with a minimum of one hour. Also free the spot.
4. Refuse entry when no spot of the type is free. Refuse exit for an unknown or already-settled ticket, and charge nothing.

Out of scope: payment, gate hardware, cameras, UI and reservations.

Load: 200 spots (20 motorcycle, 160 car, 20 large), two entry gates, two exit gates, and stays of 2 hours on average. At the morning rush the empty lot can fill in 15 minutes. One rate applies: 500 cents an hour.

### Non-functional (constraints)
<!--meta requirement=nfr-->

- **No double assignment** — 0 spots held by two active tickets, under any interleaving of the four gates.
- **Response time** — enter and exit each return within 100 ms at p99 during the rush.
- **Exact fees** — every fee is exact to the cent, with 0 rounding error.
- **Encapsulation** — a gate can only park and settle, with 0 other ways to read or change spots, tickets or occupancy.
- **Durability** — a restart loses 0 active tickets; one crash costs at most one held spot or one unpaid stay per gate, four in all.
- **Evolvability** — a new fee rule, placement rule or second floor changes 0 callers and only the lot's own module.
- **Recovery** — after a crash the gates are served again within 60 s, with every active ticket back.

## Right-sizing
<!--meta block=sizing-->

**Entries.** 200 spots turning over every 2 hours (7,200 s) give 200 / 7,200 = 0.028 entries a second. A lot busy all day sees at most 0.028 × 86,400 = 2,400 entries.

**Peak.** The rush fills the empty lot in 15 minutes: 200 / 900 s = 0.22 entries a second. That is a peak factor of 8, caused by morning arrivals, and exits are near zero then.

**Writes.** Each stay makes two durable writes: a ticket insert at entry and a delete at exit. That is 2 × 2,400 = 4,800 durable writes a day, and 0.22 a second at the rush.

**Work per call.** enter passes over at most 200 tickets, then at most 200 spots. That is about 400 steps in memory. exit is one lookup, one delete and one multiplication.

**Lock.** Assume each call holds the lock for 25 ms, store write included (not measured). At 0.22 calls a second the lock is busy 0.22 × 0.025 = 0.55% of the time. With four gates busy, the worst call waits for three and then holds the lock. That is 3 × 25 + 25 = 100 ms, the whole NFR-2 budget. At the rush only the two entry gates call, so the worst is 25 + 25 = 50 ms.

**Memory and disk.** Memory holds 200 spots and at most 200 tickets: 400 records at an assumed 100 bytes, about 40 KB. The store holds only active tickets: at most 200 rows, about 20 KB, plus index pages.

**Recovery.** Start-up plus reading at most 200 rows is assumed under 10 s, inside NFR-7.

**Fee check.** A stay of 2 h 10 min is 7,800,000 ms, and ceil(7,800,000 / 3,600,000) = 3 hours. The fee is 3 × 500 = 1,500 cents. A 5-minute stay rounds up to the one-hour minimum, 500 cents.

## Core entities
<!--meta block=entities-->

- **ParkingLot** — the only public class. Holds `spots`, `activeTickets` (ticket id to Ticket), `hourlyRateCents`, one lock and an injected clock.
- **ParkingSpot** — an immutable record of `id` and `spotType`, with no occupancy and no price. Spots load at start from a config file: `M-1`–`M-20`, `C-1`–`C-160`, `L-1`–`L-20`, as painted. Never renumber one a ticket names.
- **Ticket** — an immutable record of one stay: `id` (a random UUID), `spotId`, `vehicleType`, and `entryTime` in wall-clock UTC milliseconds.
- **TicketStore** — one table of active tickets (deep dive 5).
- **Vehicle — not a class.** The lot never tracks a vehicle, so it collapses to a `VehicleType` enum.

```sql summary="The active_tickets table"
CREATE TABLE active_tickets (
  ticket_id    TEXT PRIMARY KEY,       -- random UUID
  spot_id      TEXT NOT NULL UNIQUE,   -- one active ticket per spot
  vehicle_type TEXT NOT NULL,
  entry_ms     INTEGER NOT NULL        -- wall-clock UTC
);
```

## The interface
<!--meta block=interface-->

The lot exposes `enter` and `exit` only (deep dive 4).

```python summary="Pseudocode — the public API"
class ParkingLot:
    enter(vehicleType) -> Ticket  # raises LotFull, StoreError
        # under lock: taken = {t.spotId for t in activeTickets}
        # spot = first spot of the type whose id is not in taken; none -> LotFull
        # t = Ticket(uuid4(), spot.id, vehicleType, clock.nowMs())
        # store.insert(t) (fails -> StoreError); activeTickets[t.id] = t; return t
    exit(ticketId) -> long  # fee in cents; raises InvalidTicket, StoreError
        # under lock: t = activeTickets.get(ticketId); none -> InvalidTicket
        # ms = max(0, clock.nowMs() - t.entryTime)
        # hours = max(1, ceilDiv(ms, 3_600_000))   # integer ceiling
        # store.delete(t.id) (fails -> StoreError); del activeTickets[t.id]
        # return hours * hourlyRateCents
    # on start, before the gates open: activeTickets = {t.id: t for t in store.loadAll()}
```

## How the system is built
<!--meta block=architecture-->

The four gates are threads in this process, calling enter or exit with no network API; each shows the driver a refusal on any error.

```mermaid caption="Which class owns what? The lot owns the rules; spot and ticket are records."
classDiagram
    class ParkingLot {
        -List~ParkingSpot~ spots
        -Map~String,Ticket~ activeTickets
        -long hourlyRateCents
        -Lock lock
        -Clock clock
        +enter(vehicleType) Ticket
        +exit(ticketId) long
        -findAvailableSpot(vehicleType) ParkingSpot
        -computeFee(entryTime, exitTime) long
    }
    class ParkingSpot {
        -String id
        -SpotType spotType
    }
    class Ticket {
        -String id
        -String spotId
        -VehicleType vehicleType
        -long entryTime
    }
    class TicketStore {
        +insert(Ticket)
        +delete(ticketId)
        +loadAll() List~Ticket~
    }
    class VehicleType {
        <<enumeration>>
        MOTORCYCLE
        CAR
        LARGE
    }
    class SpotType {
        <<enumeration>>
        MOTORCYCLE
        CAR
        LARGE
    }
    ParkingLot "1" o-- "*" ParkingSpot : owns
    ParkingLot "1" o-- "*" Ticket : holds active
    ParkingLot --> TicketStore : writes before replying
    Ticket ..> ParkingSpot : spot id
    Ticket --> VehicleType : records
    ParkingSpot --> SpotType : accepts
```

### Components & communication {#architecture-h3-1}

- **ParkingLot** — the rules, the lock and the active-ticket map. Forced by FR-2 to FR-4, NFR-1 and NFR-4.
- **ParkingSpot** — id and type, fixed at start. Forced by FR-1; without it, enter has nothing to scan.
- **Ticket** — spot id, vehicle type and entry time. Forced by FR-2 and FR-3; without it, exit cannot price or free a stay.
- **VehicleType and SpotType** — the values a match compares. Forced by FR-1; with free strings, a typo matches no spot.
- **TicketStore** — one embedded table. Forced by NFR-5 and NFR-7.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — the two enums, matched by name in `findAvailableSpot`.
- FR-2 — enter: the first free match, a ticket stored, then returned.
- FR-3 — exit: `computeFee`, then the ticket is deleted (deep dive 3).
- FR-4 — LotFull from enter; InvalidTicket from exit (deep dive 4).
- NFR-1 — occupancy read from tickets, one lock, the unique spot key (deep dives 1 and 2).
- NFR-2 — one short locked call (deep dive 2).
- NFR-3 — integer cents and hours (deep dive 3).
- NFR-4 — two methods, random ids, spot ids on tickets (deep dive 4).
- NFR-5 — TicketStore, written before the reply, reloaded at start (deep dive 5).
- NFR-6 — rules only in `findAvailableSpot` and `computeFee` (deep dive 6).
- NFR-7 — a supervisor restart, then the reload from TicketStore (deep dive 5).

## Deep dives
<!--meta block=deepdives-->

### 1 · Occupancy comes from the active tickets → NFR: no double assignment

**Store no occupancy of its own: a spot is taken when an active ticket names it.**

- **Flag on the spot (rejected).** It makes spots mutable, and each claim writes flag and ticket, so one missed write leaves them disagreeing. A flag fits a [parcel locker](amazon-locker.md), where a door holds the parcel.
- **Set of occupied ids (deferred).** It is a second record that must change with every ticket, and it saves only the pass over tickets.
- **Read from tickets (chosen).** enter collects the active tickets' spot ids, then scans the spots.

### 2 · One lock around find-and-claim → NFR: no double assignment, response time

**Hold one lock for the whole of enter and the whole of exit.** No two gates can claim one spot or settle one ticket.

At the rush the worst call takes half the NFR-2 budget (Right-sizing). If the scan is the slow part, add the pool below. It keeps the store write in the lock, so it does not help a slow disk. With two gates calling, NFR-2 is at risk above 50 ms a call. This design has no remedy for that.

- **Free-spot pool per type (next step).** Take a free id of the type in one step, with no scan. It is a second record, so change it in the same locked step as the ticket.
- **Read-write lock (rejected).** Search under a read lock, re-check under the write lock, and retry on a lost race; upgrading in place can deadlock. That is a retry loop to save a cheap search.
- **Lock per spot type (rejected).** exit must read the ticket to know which lock to take, for no gain at this load.

### 3 · Fees in whole cents, priced at exit → NFR: exact fees

**Compute the fee on the lot as integer hours times integer cents.** Round hours up with integer ceiling division: `Math.ceilDiv(a, b)` in Java, `-(-a // b)` in Python. On Java longs, `ceil(a / b)` truncates first and undercharges.

- **On the Ticket (rejected).** A `calculateFee()` method makes the record hold the rate and gives it a second reason to change ([single responsibility](../principles/single-responsibility.md)).
- **Floating point (rejected).** Binary fractions cannot hold most cent values exactly, so a fee can be off by a fraction of a cent.
- **Clock.** Use wall-clock UTC milliseconds. A monotonic clock (one that never steps back) has no fixed origin across restarts or reboots, so a stored reading cannot be compared later. A backward wall-clock step clamps elapsed time at 0. Correct the clock before the gates open: a forward correction during a stay overcharges the driver.
- **Rate changes.** exit reads the current rate, so a change reprices parked cars. Stamp the rate on the ticket only when the business promises the entry price.

A [Strategy](../patterns/gof/behavioral/strategy.md) interface for pricing waits for the second fee rule ([You Are Not Gonna Need It (YAGNI)](../principles/yagni.md)).

### 4 · Two operations, and tickets that hold ids → NFR: encapsulation

**Expose enter and exit only, and give a ticket a spot id, not a spot object.**

- **Ticket ids.** Use random UUIDs, never reused. A counter that resets on restart could reissue a settled id, and a guessable id lets anyone settle another car's stay.
- **Invalid tickets.** exit removes the ticket from `activeTickets`, so a second exit and an unknown id both raise InvalidTicket. Telling them apart needs a used-id set that grows for ever.
- **Spot id.** It prints and stores as one column. It gives callers no object to chain calls through ([Law of Demeter](../principles/law-of-demeter.md): talk only to direct collaborators).

### 5 · Store the ticket before it prints → NFR: durability, recovery

**Inside the lock, write each ticket change to an embedded store before the lot answers.** Only the lot writes it while the process runs; an operator edits it only when stopped.

- **Entry.** Insert the row, add the ticket to memory, return it. A failed insert raises and claims nothing.
- **Exit.** Delete the row, remove the ticket, return the fee. A failed delete raises, and the driver can retry.
- **Crash between write and reply.** The lock covers the write, not the print, so every gate can be in that window. Per gate, a crash can leave one spot held by a ticket nobody has. Or it leaves a deleted ticket whose retry raises InvalidTicket, and staff let that car out unpaid. The 7-day ticket alarm (Build it) finds a held spot.
- **Writing after the reply (rejected).** A crash then loses a real ticket, and a parked car cannot leave.
- **Restart.** A supervisor restarts the process. Load every row into `activeTickets` before the gates open. The unique key on `spot_id` makes a claim bug fail at once.
- **Disk failure (not covered).** One disk holds every active ticket, with no backup. If it fails, up to 200 parked cars cannot settle.

### 6 · Where a new rule goes → NFR: evolvability

**Put placement rules in `findAvailableSpot` and fee rules in `computeFee`.** Callers never change; if gates chose spots or priced stays, each rule would edit two gates.

- **Exact match, first free (chosen).** One comparison per spot.
- **Fit-up fallback (deferred).** A car takes a large spot, and a later large vehicle finds none. Add it when the owner would rather park a car than refuse one.
- **Second floor.** ParkingSpot gains a `floor` field; the lot keeps one flat list and orders free matches by floor.
- **Placement strategy (deferred).** Add a Strategy at the second placement rule, such as nearest exit.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **ParkingLot** — no AWS service; Java 21 with `ReentrantLock`, or Python 3.12 with `threading.Lock`.
- **ParkingSpot and Ticket** — Java records, or Python frozen dataclasses.
- **VehicleType and SpotType** — Java enums, or Python `Enum`.
- **TicketStore** — SQLite 3 through sqlite-jdbc, or Python's built-in `sqlite3`. Set `synchronous=EXTRA` so a commit survives power loss.
- **Supervisor** — systemd with `Restart=always`, or supervisord, for NFR-7.
- **Ticket ids** — `UUID.randomUUID()`, or `uuid.uuid4()`.
- **Clock** — an injected `java.time.Clock`, or `time.time_ns()`, so tests set the time.
- **Monitoring** — Prometheus with Alertmanager, both open source. It scrapes call and lock times (histograms), write errors and the oldest ticket's age from the gate software over HTTP. It shares the gate computer, so nobody is paged if that computer stops.
- **Tests** — JUnit 5, or pytest. One test runs many threads against the last free spot.

### Cost
<!--meta polarity=cost-->

- **No server to buy** — all runs on the lot's existing gate computer, as of 2026-11. Two cores, 4 gigabytes of memory and a solid-state disk are assumed enough.
- **Engineering time** — the only spend.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — one engineer, one week to step 1 and one more week to step 3.
- **Run and watch** — The gate software's owner is on call. Page on p99 of enter or exit above 100 ms, or time inside the lock above 25 ms. Page when scrapes of the gate software fail for 60 s. Page on any store write error, and on any active ticket older than 7 days.
- **Pages someone** — Write errors: check disk space. Will not start: run the store's integrity check. A unique-key error on `spot_id`: stop the process, fix rows against the spots on the ground, restart.
- **Held spot** — For a 7-day ticket whose spot is empty, stop the process, delete the row in the `sqlite3` shell, and restart.

## How it grows
<!--meta block=growth-->

- **Step 1 · One lot in memory** — The lot, both records and both enums, occupancy read from tickets, and one lock. Meets FR-1 to FR-4 at the 0.22 entries a second rush at the two entry gates.
- **Step 2 · Tickets on disk** — A restart with up to 200 cars inside makes every exit fail as invalid. Add TicketStore: insert before the reply, delete on exit, a unique key on the spot. 4,800 writes a day fit one embedded file.
- **Step 3 · Reload before the gates open** — With step 2 alone, a restarted lot has no tickets in memory. Exits fail as invalid, and an entry that picks a taken spot fails on the unique key. Load every row into `activeTickets` before the first call. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **One record of occupancy.** No second record of taken spots exists to drift.
- **Rules in one class.** Pricing and placement change inside ParkingLot only.
- **Restart-safe tickets.** Every active ticket is on disk before the driver holds it.

### What it gives up
<!--meta polarity=con-->

- **Every gate waits on one lock.** This is cheap at this load unless the disk is slow (deep dive 2).
- **One error for two cases.** An unknown id and a settled ticket look the same (deep dive 4).
- **Cars refused beside empty large spots.** Exact match has no fallback (deep dive 6).
- **Parked cars repriced.** exit reads the current rate (deep dive 3).
- **A crash can hold a spot or lose a fee.** One per gate in flight (deep dive 5).
- **A failed disk loses every active ticket.** There is no backup.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Claim the spot inside the lock that looks.** — Find and claim are one step (deep dive 2). No other gate can [race](../hazards/race-condition.md) between them.
- **Keep pricing as one method on the lot.** — There is only one fee rule (deep dive 3).

### Bad
<!--meta polarity=bad-->

- **Building a small lot for distributed scale.** — Services or a read-write lock add parts to test, and no car parks faster.
- **Returning the ticket before it is stored.** — A crash then loses it (deep dive 5).

## Use cases
<!--meta block=usecases-->

- **An interview round on object modelling.** — Practise saying where each piece of state lives.
- **A resource your system hands out and takes back.** — Sometimes only the software knows who holds a slot. Then read occupancy from the active claims (deep dive 1).
- **A review of an over-built domain model.** — Show which abstractions wait for a second case.

## What's expected at each level
<!--meta block=levels-->

- **Junior** — builds spots, tickets and a lot whose `enter` and `exit` work and refuse a full lot or a bad ticket.
- **Mid-level** — keeps rules out of the records, drops the Vehicle class, handles a second exit, and says where occupancy and pricing live.
- **Senior** — weighs the occupancy options, finds edge cases (an instant exit, a clock step), and adds floors before a Strategy.
- **Staff** — uses revenue to argue exact match against fit-up, names when to stamp the rate, and stores the ticket before the reply.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Amazon Locker](./amazon-locker.md) — Both assign a resource and free it later; they differ on whether occupancy is intrinsic to the slot or a relationship the manager tracks

**Exposed to**

- [Race Condition](../hazards/race-condition.md) — Two gates find the same spot free and both issue a ticket for it, until find-and-claim is one locked step.

**Demonstrates**

- [Value Object](../patterns/ddd/value-object.md) — The Ticket is an immutable record — set once at entry, read-only after
- [Strategy](../patterns/gof/behavioral/strategy.md) — Held in reserve for pricing and placement until a second rule of each arrives
- [Separation of Concerns](../principles/separation-of-concerns.md) — The lot object holds the business rules; Spot and Ticket hold only data
- [You Aren't Gonna Need It (YAGNI)](../principles/yagni.md) — A PricingStrategy interface is deferred until pricing actually gets complex
- [Law of Demeter](../principles/law-of-demeter.md) — The Ticket stores a spot id string, not a spot object, so it can't reach into the model

<!-- relationships:end -->
