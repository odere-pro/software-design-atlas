---
title: Amazon Locker
description: "Match a package to a compartment, issue a one-time code that expires in a week — an object-oriented design about where occupancy and access control live"
area: designs-foundational
owner: Oleksandr Derechei
tags: [low-level-design, access-control, lifecycle, state-management]
status: stable
aliases: [parcel locker, package locker]
solves: ["a courier drops a parcel and the recipient collects it later with a one-time code, but I cannot split classes", "my access code must stop working after some days, and an expired one should fail differently from a wrong one", should the is-it-taken flag live on the physical slot itself or on the manager that assigns slots, "an outside object adds only one attribute to my operation, so I wonder whether it needs its own class", a code already redeemed and one never valid must both be rejected without a separate used-codes list]
asks: [How do I model the classes for a self-service pickup station where drivers leave boxes and customers open a door?, Design a pickup station where a driver leaves a box behind a door and the shopper types a PIN., How would you write the program for a wall of small doors where people pick up their online shopping?, "In a low-level design interview, how do I assign small, medium and large doors and validate expiring pickup PINs?"]
---

# Amazon Locker

Amazon Locker lets a driver drop a package into an exact-size compartment and returns a code. The customer later types it to open the door; the code lapses after a week. This low-level design is about ownership: which object holds occupancy, what a temporary code is, and which facts to compute, not store.

## Understanding the problem
<!--meta block=description-->

A pickup locker hands a package from a driver to a customer who never meet. The driver uses a free door of the right size. The system issues a code; the customer enters it to open the door. One station with 30 doors has little load. The work is object modelling: which fact belongs on the door, the code or the Locker.

## Explained
<!--meta block=explain-->

Keep each fact on the object that owns it. The door records whether it holds a parcel. The access code records its expiry and the one door it opens. The locker object ties them together, decides, and holds one lock. A driver deposits by size, and a linear scan finds a free door to match. The design has three costs.

- **Held doors.** An expired parcel blocks its door until staff remove it.
- **Unused doors.** Larger doors stay empty, because a parcel gets only its exact size.
- **Trusted people.** No sensor checks that the driver left the parcel or the customer took it.

**Example.** A driver deposits a medium parcel; the locker scans, takes M-3, stores a code and opens M-3. The customer returns on day 8. The code is still stored, so the reply is expired, not invalid. Staff pull the parcel and release M-3.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A deposit names a size (small, medium, large). The system assigns a free door of exactly that size, opens it and returns a 10-digit code. It refuses when no door of that size is free.
2. A pickup with a live code opens that code's door. It refuses an unknown code and an expired code, with different errors.
3. A code expires 7 days after deposit, and an expired code never opens its door.
4. Staff can open every door whose code has expired.
5. Staff can release one door whose code has expired, after they remove the parcel, so the door takes new deposits.

Load: one station with 30 doors (10 small, 10 medium, 10 large), stays of 2 days on average and 7 days at most. A courier run can fill the empty station in 2 hours. One kiosk and one staff handheld call it.

Out of scope: delivery logistics, sending the code, lockout after wrong codes, the UI, staff sign-in, multiple stations, payment, a fallback to a larger door.

### Non-functional (constraints)
<!--meta requirement=nfr-->

- **One package per door** — 0 doors with two active codes, under any interleaving of the two callers.
- **Unguessable codes** — one guessed code opens a door with probability at most 3 in 1 billion (3 × 10^-9).
- **Actionable errors** — a code never issued or already used gets one error; an expired code gets another, in 100% of cases.
- **Response time** — deposit and pickup each return within 1 s at p99.
- **Durability** — a restart loses 0 deposits; service returns within 60 s. One crash leaves at most 1 orphan door or 1 stale code. An orphan door has a stored token, but the parcel or code never reached its owner. A stale code is a token that remains after pickup.

## Right-sizing
<!--meta block=sizing-->

**Rate.** 30 doors with a 2-day stay give 30 / 2 = 15 deposits a day, or 15 / 86,400 = 0.00017 a second. A courier run fills the empty station in 2 hours (7,200 s): 30 / 7,200 = 0.0042 a second. The peak factor is 24.

**Writes.** A stay makes two durable writes, an insert and a delete or release. That is 2 × 15 = 30 a day, 0.0042 a second at the peak.

**Work.** A deposit scans at most 30 doors and makes one map lookup per code tried: about 31 steps. An index of free doors saves at most 30 steps.

**Codes.** 10 digits give 10^10 codes. At most 30 are live, one per occupied door, so a guess hits with probability 30 / 10^10 = 3 × 10^-9. A released code opens nothing. With no lockout, one guess a second for a day is 86,400 × 3 × 10^-9 = 0.026%.

**Lock.** Assume each call holds the lock 20 ms: a synced store write and a latch command at about 10 ms each (not measured). At the peak the lock is busy 0.0042 × 0.020 = 0.008% of the time. The sweep sleeps 50 ms with the lock free after each door, so a waiting call goes first. The worst call waits for the other caller and then holds it: 20 + 20 = 40 ms, against 1 s. If a door times out at 300 ms, a failing deposit holds the lock about 310 ms. Two in turn take about 620 ms.

**Memory and disk.** 30 doors and 30 tokens are 60 records. At an assumed 100 bytes each they take 6 KB; the store holds the tokens, 3 KB. Released tokens stay. Each held a door for at least 7 days, so at most 30 × 365 / 7 = 1,564 a year add 156 KB. Reading it at start is assumed under 5 s, inside 60 s.

## Core entities
<!--meta block=entities-->

- **Locker** — the only public class; holds `compartments`, `tokens` (code to AccessToken), one lock and runs the four operations.
- **AccessToken** — an immutable [value object](../patterns/ddd/value-object.md): `code`, `expiresAtMs` and the `compartmentId` it opens. It reports `isExpired(now)`. Release replaces it with a copy that has no door.
- **Compartment** — `id`, `size` and an `occupied` flag. It opens its own door and knows nothing about codes. Doors load from a config file: `S-1` to `L-10`.
- **DepositStore** — one table of tokens: live, expired and released; only the Locker writes it.
- **Package — not a class.** The fulfilment system owns the parcel; the locker needs only its size, a `Size` enum.

```sql summary="The deposits table"
CREATE TABLE deposits (
  code           TEXT PRIMARY KEY,       -- 10 digits
  compartment_id TEXT UNIQUE,            -- one token per door; null after release
  expires_ms     INTEGER NOT NULL        -- wall-clock UTC
);
```

## The interface
<!--meta block=interface-->

The Locker has four operations, each under the one lock (`openExpiredCompartments`, the sweep, takes it once per door).

The kiosk and the staff handheld call the Locker over local HTTP with JSON. A deposit, `POST /deposits {size}`, returns 201 and the code. `POST /pickups {code}` returns 204. `POST /sweeps` returns 200 and the door ids. `POST /doors/{id}/release` returns 204. NoFreeDoor and NotExpired are 409, InvalidCode and NoSuchDeposit 404, ExpiredCode 410, the rest 503.

`Compartment.open()` calls the station's door controller, `open(doorId)`. It returns when the latch confirms and raises DoorError after 300 ms without confirmation.

```python summary="Pseudocode — the public API"
class Locker:
    depositPackage(size) -> code   # raises NoFreeDoor, StoreError, DoorError
        # c = first compartment of exactly this size with occupied == false; none -> NoFreeDoor
        # code = 10 random digits; regenerate while code in tokens
        # t = AccessToken(code, now + 7 days, c.id)
        # store.insert(t) (fails -> StoreError); c.occupied = true; tokens[code] = t
        # c.open() (fails -> DoorError; the door stays claimed); return code
    pickup(code) -> void           # raises InvalidCode, ExpiredCode, DoorError, StoreError
        # t = tokens.get(code); none -> InvalidCode
        # t.isExpired(now) or t has no door -> ExpiredCode
        # c.open() (fails -> DoorError); store.delete(code) (fails -> StoreError)
        # del tokens[code]; c.occupied = false
    openExpiredCompartments() -> doorIds   # staff: opens each door with an expired token
        # per door: lock, check expiry, open (DoorError -> omit it), unlock, sleep 50 ms; return opened doors
    release(compartmentId) -> void         # staff: raises NoSuchDeposit, NotExpired, StoreError
        # token of that door; none -> NoSuchDeposit; not expired -> NotExpired
        # store.replace(copy with no door) in one transaction (fails -> StoreError)
        # tokens[code] = that copy; c.occupied = false
    # on start, before serving: tokens = rows of store; occupied = true for each door a token names
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Which class owns what? The Locker owns the rules, the lock and the token map; the door owns its occupancy; the store holds the tokens on disk. Package is absent by design."
classDiagram
    class Locker {
        -List~Compartment~ compartments
        -Map~String,AccessToken~ tokens
        -Lock lock
        +depositPackage(size) String
        +pickup(code) void
        +openExpiredCompartments() List
        +release(compartmentId) void
    }
    class AccessToken {
        -String code
        -long expiresAtMs
        -String compartmentId
        +isExpired(now) boolean
    }
    class Compartment {
        -String id
        -Size size
        -boolean occupied
        +open() void
    }
    class DepositStore {
        +insert(AccessToken)
        +delete(code)
        +replace(AccessToken)
        +loadAll() List~AccessToken~
    }
    class Size {
        <<enumeration>>
        SMALL
        MEDIUM
        LARGE
    }
    Locker "1" o-- "*" Compartment : owns
    Locker "1" o-- "*" AccessToken : holds
    Locker --> DepositStore : writes
    AccessToken ..> Compartment : door id
    Compartment --> Size : has
```

### Components & communication {#architecture-h3-1}

- **Locker** — rules, lock and token map. Forced by FR-1 to FR-5, NFR-1 and NFR-3. A lock per door is rejected: a scan takes up to 30 locks and saves only short waits.
- **Compartment** — door and occupied flag. Forced by FR-1 and NFR-1; without the flag, deposit cannot tell a full door.
- **AccessToken** — code, expiry, door id. Forced by FR-2 and FR-3; without it, pickup cannot find or expire a door.
- **Size** — three values a match compares. Forced by FR-1; with plain strings, a typo reads as no free door.
- **DepositStore** — one embedded table. Forced by NFR-5; unique keys back NFR-1. A crash can leave a rewritten plain file half written.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — deposit: scan, store token, open door (deep dive 1).
- FR-2 — pickup: lookup, expiry check, open door (deep dive 3).
- FR-3 — `expiresAtMs` on the token, checked at pickup, if the station clock is right (deep dive 3).
- FR-4 — `openExpiredCompartments`.
- FR-5 — `release` (deep dive 3).
- NFR-1 — occupied flag on the door and one lock (deep dive 1).
- NFR-2 — 10 random digits, collision check (deep dive 2, Right-sizing).
- NFR-3 — two errors, token kept (deep dive 3).
- NFR-4 — short locked calls (deep dive 1, Right-sizing).
- NFR-5 — store written first, reloaded at start (deep dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Occupancy on the door, one lock → NFR: one package per door, response time

**Store `occupied` on the Compartment and run every call under one lock.** Without the lock, two deposits can both claim one free door.

- **Compute it from the tokens (rejected).** Counting only unexpired tokens fails: a door with an expired parcel reads free, and a new deposit lands in it. Counting every token that names a door works, as at restart. But released tokens stay, so each deposit scans a growing list.
- **Index of free doors by size (deferred).** It must change with every deposit and pickup, and its saving is small (Right-sizing). Build it at hundreds of doors.
- **Flag on the door (chosen).** A parcel inside is a fact about the door, so the flag lives there. The [Parking Lot](parking-lot.md) reads occupancy from tickets, because only the software knows who holds a space there.
- **One lock (chosen).** Waits stay inside the response budget (Right-sizing).

### 2 · Ten random digits, checked for collision → NFR: unguessable codes

**Generate each code as 10 digits from a secure random source, and regenerate while the code is already in `tokens`.** In memory (step 1), a repeat overwrites a live token; from step 2, the table's primary key rejects it.

### 3 · Two errors, and a token that outlives its week → NFR: actionable errors

**Return InvalidCode for a code not in the map and ExpiredCode for a token past its expiry.** An expired token stays in the map for good; release only takes its door away.

- **Never issued and already used (merged).** Pickup removes the token, so both miss the map. NFR-3 asks for one error, so a used-code set buys nothing.
- **Delete at day 7 (rejected).** It loses the expired answer.
- **Sweep (chosen, safe to rerun).** A rerun opens the same doors and changes no record.
- **Station clock (trusted).** Expiry compares wall-clock time. A battery runs the clock in a power cut. With a dead battery or a clock set back, an expired code can open its door and FR-3 fails.
- **Reserve-then-confirm deposit (deferred).** A driver who walks away from an open door leaves a code for an empty door. Reserve first, confirm on a sensor tap, with a timeout. That adds a RESERVED state and a second map.

```mermaid caption="How does a deposit's token end? Expiry is computed from expires_ms and deletes nothing: the door stays occupied until staff release it."
stateDiagram-v2
    [*] --> Active: deposit stores token, door occupied
    Active --> Redeemed: valid pickup, door freed, token dropped
    Active --> Expired: 7 days pass, token stays
    Expired --> Released: staff pull parcel, release frees door, token stays
    Redeemed --> [*]
    Released --> [*]
```

### 4 · Store the token before the door opens → NFR: durability

**Inside the lock, write each token change to an embedded store before the Locker answers.** Reload the store at each start, before serving.

- **Deposit.** A failed insert claims nothing. A failed open keeps the claim, because the latch can still open late. While the door controller is down, each retry holds one more door.
- **Pickup.** A failed delete raises StoreError: the parcel is gone, but the code still works and the door stays occupied. A latch that opens after DoorError can leave the same state.
- **Lost reply (not covered).** A deposit carries no request id. If its reply is lost, a retry takes a second door, and the first stays held.
- **Crash.** The lock covers one call, so a crash leaves at most one orphan door or one stale code (NFR-5).
- **Held door.** In each case above, `release` refuses the unexpired token. The door stays blocked until staff clear it (Team and upkeep), or sweep and release it after 7 days.
- **Parcel left inside (not covered).** The door counts as free once its latch opens. If the customer leaves the parcel, the next deposit can get that full door.
- **Writing after the door opens (rejected).** A crash then leaves a full door with no stored code, which reads free after restart.
- **Dead disk (not covered).** The disk holds the only copy of the codes. If it fails, staff empty all doors before service resumes.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Locker** — no AWS service; Java 21 with `ReentrantLock`, or Python 3.12 with `threading.Lock`.
- **Compartment** — a class that calls the station's door controller.
- **AccessToken** — a Java record, or a frozen dataclass.
- **Size** — an enum, or Python `Enum`.
- **DepositStore** — SQLite 3 through sqlite-jdbc, or built-in `sqlite3`, with `journal_mode=WAL` and `synchronous=FULL`.
- **Code source** — `SecureRandom`, or `secrets.randbelow`.
- **Supervisor** — systemd `Restart=always`, or supervisord.
- **Local API** — Java's built-in `HttpServer` with a thread pool, or Waitress for Python.
- **Monitoring** — Amazon CloudWatch, or Prometheus with Alertmanager.
- **Clock** — an injected `java.time.Clock`, or `time.time_ns()`.

### Cost
<!--meta polarity=cost-->

- **Nothing to run** — one process on the station computer, as of 2026-11. Start with a 2-gigabyte Raspberry Pi 5, a solid-state disk and a clock battery; a load test confirms the size. Monitoring is shared (assumed).
- **Engineering time** — the main spend; the computer is bought once.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — one engineer, one week to step 1 and one more to step 3.
- **Run and watch** — the station owner is on call. The pager fires on p99 above 1 s, time inside the lock above 300 ms, or any DoorError. It also fires on any store write error or supervisor restart, or an occupied door whose token expired over 14 days ago.
- **Pages someone** — Restart: check the door of the last call in flight (the Locker logs each call's door first). Write errors: check disk space. Will not start: run the store's integrity check. Unique-key error: stop, fix rows against the doors, restart.
- **Clear a door** — After a DoorError, failed delete or restart, repair any fault, call the controller's `open(doorId)` and look inside. If the token is expired, remove any parcel and call `release`. Otherwise, for an empty door, stop the Locker, delete the door's row and restart. For a full one, give the customer the code from the row.

## How it grows
<!--meta block=growth-->

- **Step 1 · One Locker in memory** — Locker, Compartment, AccessToken, Size, one lock, collision-checked codes, the sweep, release. Meets FR-1 to FR-5 at 15 deposits a day.
- **Step 2 · Tokens on disk** — A restart strands up to 30 parcels. Add DepositStore: insert before the door opens, delete on pickup, clear the token's door on release.
- **Step 3 · Reload before serving** — Without it, a restarted station rejects up to 30 stored codes, and a deposit to a full door fails. Load every row first, under a supervisor. This completes the class diagram.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **A one-door code.** Its token names its door and its expiry.
- **Restart-safe deposits.** Every token is on disk before the driver sees a code.

### What it gives up
<!--meta polarity=con-->

- **Exact fit only.** A medium parcel is refused while large doors stand empty; a fallback holds a large door for it.
- **Trusted people and clock.** A driver, a customer or a wrong clock can make the record false (deep dives 3 and 4).
- **No lockout.** A guesser can try all day (Right-sizing).
- **Fault leftovers.** A crash, failed latch, failed delete or lost reply can hold a door for 7 days or more, unless staff clear it (deep dive 4).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Keep occupancy on the door.** — One record to keep true, no index to drift.
- **Make the code a one-door, one-week credential.** — A leaked code opens one door for one week.
- **Keep the expired code on file.** — Expired, not invalid, tells support nobody collected the parcel.

### Bad
<!--meta polarity=bad-->

- **Build a free-door index for 30 doors.** — Defer it (deep dive 1).
- **Scan and mark without a lock.** — Two deposits can pick one door (deep dive 1).
- **Store a code without checking for a repeat.** — In memory, it overwrites a live one (deep dive 2).

## Use cases
<!--meta block=usecases-->

- **Handoff between people who never meet.** — A one-door code replaces the meeting.
- **A class-design exercise with a small load.** — Each fact goes on the object that owns it ([single responsibility](../principles/single-responsibility.md)).
- **Slots that hold a thing, such as bins.** — The flag sits on the slot (deep dive 1).
- **Granting the least access that works.** — A leaked code exposes one door.
- **A first version for one small site.** — Defer the index and the lockout.

## What's expected at each level
<!--meta block=levels-->

- **Junior** — names the three entities, wires deposit and pickup end to end, and handles a full size and a bad code.
- **Mid-level** — rejects Package as a class, keeps Locker, AccessToken and Compartment to their own state, separates invalid from expired, and says where occupancy lives.
- **Senior** — names Information Expert (give a duty to the object that holds the data). Takes the lock and collision check unprompted. Knows an expired token must stay, even after the release.
- **Staff** — argues exact fit against a larger-door fallback. Adds reserve-then-confirm deposit when drivers walk away, and orders the store write before the door opens.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Parking Lot](./parking-lot.md) — Amazon Locker puts occupancy on the compartment itself, where Parking Lot computes it in the orchestrator

**Demonstrates**

- [Separation of Concerns](../principles/separation-of-concerns.md) — the physical fact (occupied) lives on the Compartment; the managed relationship (code opens door) lives on the AccessToken
- [Valet Key](../patterns/distributed/routing/valet-key.md) — the access code is a scoped bearer credential that opens exactly one compartment and nothing else
- [Least Privilege](../patterns/security/least-privilege.md) — the token grants the minimum authority that still works — one door, for one week
- [Value Object](../patterns/ddd/value-object.md) — the AccessToken is never mutated; release replaces it with a copy that has no door
- [You Aren't Gonna Need It (YAGNI)](../principles/yagni.md) — the free-door index, lockout and reserve-then-confirm deposit are all deferred until their failure shows

<!-- relationships:end -->
