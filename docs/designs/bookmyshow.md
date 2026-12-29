---
title: BookMyShow
description: "Book specific seats across many screenings, where a per-showtime lock, backed by a unique key, lets only one of two shoppers book the same seat"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [low-level-design, separation-of-concerns, state-management]
status: stable
aliases: [movie ticket booking, seat reservation system]
solves: [two users both grab the last free seat at the same instant and I end up double-booking it, I cannot decide whether seat availability belongs on each seat or on the screening that owns all seats, I keep a separate already-booked set alongside my reservations and the two keep drifting out of sync, I made a class for every noun in the spec and half are just an id string, cancelling one booking forces me to scan every venue and screening to find where it lives]
asks: ["How do I model cinemas, screens, shows and reservations as classes so a place is never sold twice?", "How would you design a cinema app where people search films, pick a showing and choose where to sit?", How do I build a program that lets people choose their chairs for a film and cancel later?, "In an in-process object model, where should the mutex live so concurrent reservations for one screening have a single winner?"]
---

# BookMyShow

A ticket-booking system lets a shopper reserve named seats of a screening. The hard rule: when two people reach for one seat, exactly one wins.

## Understanding the problem
<!--meta block=description-->

A shopper searches films, picks a screening, sees the free seats and books up to six in one request that returns a confirmation id. A cancel frees them. It is one process of objects whose bookings persist to a local store. The questions are which object owns seat state, how availability is stored, and how concurrent bookings of one seat give one winner.

## Explained
<!--meta block=explain-->

Give each screening its own lock, so the check that a seat is free and the record of the booking happen as one step. Without the lock, two shoppers both see A5 free and both try to book it. Only a unique key in the store then stops the second sale. Read availability from the screening's reservations, not a second set of booked seats, so there is one copy of the data.

- **Hot screening.** Opening night queues buyers behind one lock.
- **One process.** Memory and lock belong to one server.

**Example.** Shoppers 1 and 2 click A5 together. Shopper 1 gets the lock and books it; shopper 2 is refused.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Search films by title (case-insensitive substring) and get their future screenings; list the screenings at a theater.
2. Theaters have several screens; every screen shares one layout, rows A to Z and seats 0 to 20.
3. View the free seats of a screening.
4. Book 1 to 6 named seats of one screening in one request, which returns a confirmation id. Refuse a malformed seat id, a repeated seat or more than 6 seats.
5. When two bookings race for one seat, exactly one succeeds. The other is refused and told which seats are taken.
6. Cancel by confirmation id, freeing its seats. Refuse an unknown or already-cancelled id and change nothing.

Out of scope: payment, pricing, seat types, rescheduling, refunds, any UI, a checkout hold, and adding screenings while running.

Load: 20 theaters with 8 screens and 5 shows a day, seven days ahead. On average 60% of seats sell, 2 seats a booking, and 10% of bookings are cancelled. On opening night the hottest screening sells out in 2 minutes, with 10 such screenings at once. Seat-map views and searches run at 10 times the booking rate, 230 a second at peak (assumed).

### Non-functional (constraints)
<!--meta requirement=nfr-->

- **No double sale** — 0 seats on two active reservations, with 10 callers racing for one seat.
- **All or nothing** — a refused booking leaves 0 seats changed, in memory or in the store.
- **Response time** — every call returns within 100 ms at p99 at the peak of 23 bookings a second.
- **Encapsulation** — 1 class writes seat state, with 0 other writers.
- **Evolvability** — a checkout hold changes only the class that writes seat state, its store rows and two new public routing calls. Existing call signatures see 0 changes.
- **Durability** — a restart loses 0 reservations of screenings that have not ended.
- **Recovery** — after a crash the service answers within 60 s with every reservation back.
- **Retention** — a reservation is deleted at the first nightly restart after its screening ends. At average sales the store holds at most 3.1 million rows.

## Right-sizing
<!--meta block=sizing-->

**Volume.** 20 × 8 × 5 = 800 screenings a day, 5,600 live over seven days. A screening has 26 × 21 = 546 seats, so 3,057,600 are live. Seats sold a day are 800 × 546 × 0.6 = 262,080. At 2 seats that is 131,040 bookings.

**Peak.** The hottest screening sells 546 seats in 120 s: 546 / 120 / 2 = 2.3 bookings a second. Ten at once give 23.

**Writes.** Each booking or cancel is one store transaction: 131,040 + 13,104 cancels = 144,144 commits a day, and 23 a second at the peak.

**Locks.** Assume a call holds the lock 5 ms, commit included, with no wait for the store (not measured). The hottest lock is busy 2.3 × 0.005 = 1.2% for bookings. Reads add 23 a second per hot screening at 0.1 ms: 0.2%, so 1.4%. The store has one writer, busy 23 × 0.005 = 11.5%. Assume a burst is 10 callers across all screenings, the size of NFR-1's test. The last caller is done after 10 × 5 = 50 ms, half of NFR-3's limit. With 20 callers that is 100 ms.

**Work per call.** An availability pass is about 1,100 steps, assumed under 0.1 ms. Finding a screening scans 5,600 at an assumed 100 ns: 0.56 ms.

**Memory and disk.** Sold seats live are 3,057,600 × 0.6 = 1,834,560, so 917,280 reservations. At an assumed 150 B each, memory is about 140 megabytes (MB). The store adds the seat rows: 2.75 million rows live. The day just ended adds 393,120 (NFR-8). With cancels not taken off, that is 3.1 million rows at an assumed 100 B, 310 MB before indexes.

**Recovery.** Reading 3.1 million rows at an assumed 200,000 a second takes 16 s. Purging the ended day's 393,120 at an assumed 100,000 a second takes 4 s. A start is 20 s, inside NFR-7. Sold out at one seat a booking, the ceiling is 6,400 × 546 × 2 = 7.0 million rows. That takes 35 s to read and 9 s to purge.

## Core entities
<!--meta block=entities-->

- **BookingSystem** — reads the schedule at start, holds the theaters and routes each call to the owning screening.
- **Theater** — a record of `id`, `name` and its screenings.
- **Showtime** — one screening: `id`, a `Movie`, a screen label, `startMs`, `endMs`, its `reservations` list and one lock (deep dive 1).
- **Schedule** — a JSON file read at start: theaters with screens and showtimes (`id`, `movieId`, `title`, `screenLabel`, `startMs`, `endMs`). It lists every screening that has not ended, up to seven days ahead. The file sets showtime ids, never reused, so stored rows match after a restart.
- **ShowtimeView** — the record both search calls return: `showtimeId`, `movieTitle`, `theaterId`, `theaterName`, `screenLabel`, `startMs`.
- **Movie** — a record of `id` and `title`.
- **Reservation** — an immutable record of `confirmationId`, `showtimeId`, `seatIds`, `createdMs` and the screening's `endMs`. The confirmation id is `showtimeId`, a dot and the caller's `requestId`, a random UUID.
- **ReservationStore** — two tables, written only by the screening while serving, plus the start-up purge (deep dive 5). A cancel finds its seat rows by the showtime id in the confirmation id, the first column of their key.
- **Seat and Screen — not classes.** A seat is a string like `"A5"` and a screen a label like `"Screen 3"`.

```sql summary="The store's two tables"
CREATE TABLE reservations (
  confirmation_id TEXT PRIMARY KEY,
  showtime_id TEXT NOT NULL,
  created_ms INTEGER NOT NULL,
  ends_ms INTEGER NOT NULL  -- the purge reads it
);
CREATE TABLE reservation_seats (
  showtime_id TEXT NOT NULL,
  seat_id TEXT NOT NULL,
  confirmation_id TEXT NOT NULL,
  PRIMARY KEY (showtime_id, seat_id)  -- one winner per seat
);
```

## The interface
<!--meta block=interface-->

A caller sees only `BookingSystem`.

```python summary="Pseudocode — the public API"
class BookingSystem:
    searchMovies(title) -> List[ShowtimeView]  # future screenings only
    getShowtimesAtTheater(theaterId) -> List[ShowtimeView]  # raises UnknownTheater
    getAvailableSeats(showtimeId) -> List[str]  # raises UnknownShowtime
    book(showtimeId, seatIds, requestId) -> Reservation  # raises UnknownShowtime,
        # InvalidSeat (malformed, repeated, empty, over 6), ShowtimeStarted,
        # RequestReused (same requestId, other seats),
        # SeatUnavailable(takenSeatIds), StoreError
    cancelReservation(confirmationId) -> None  # raises UnknownReservation, StoreError
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The system routes; each Showtime owns its seat state and its lock; while serving, only the Showtime writes the store."
classDiagram
  class BookingSystem {
    -List~Theater~ theaters
    +searchMovies(title) List~ShowtimeView~
    +getShowtimesAtTheater(theaterId) List~ShowtimeView~
    +getAvailableSeats(showtimeId) List~String~
    +book(showtimeId, seatIds, requestId) Reservation
    +cancelReservation(confirmationId) void
  }
  class Theater {
    -String id
    -String name
    -List~Showtime~ showtimes
  }
  class Showtime {
    -String id
    -Movie movie
    -String screenLabel
    -long startMs
    -long endMs
    -List~Reservation~ reservations
    -Lock lock
    +availableSeats() List~String~
    +book(seatIds, requestId) Reservation
    +cancel(confirmationId) void
  }
  class Movie {
    -String id
    -String title
  }
  class Reservation {
    -String confirmationId
    -String showtimeId
    -List~String~ seatIds
    -long createdMs
    -long endMs
  }
  class ReservationStore {
    -Lock lock
    +insert(Reservation)
    +delete(confirmationId)
    +purgeEnded(now)
    +loadAll() List~Reservation~
  }
  BookingSystem "1" o-- "*" Theater : owns
  Theater "1" o-- "*" Showtime : schedules
  Showtime "1" o-- "*" Reservation : holds
  Showtime ..> Movie : screens
  Showtime --> ReservationStore : writes before replying
  BookingSystem --> ReservationStore : purges and loads at start
```

### Components & communication {#architecture-h3-1}

- **BookingSystem** — routes by id and scans theaters. Forced by FR-1, FR-3 to FR-6 and NFR-4.
- **Theater and Movie** — records. Forced by FR-1 and FR-2.
- **Showtime** — seat state, lock, availability, book, cancel. Forced by FR-3 to FR-6, NFR-1 and NFR-2.
- **Reservation** — one booking. Forced by FR-4 and FR-6.
- **ReservationStore** — durable rows. Forced by NFR-6 to NFR-8; its unique key backs NFR-1.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — the two scans (deep dive 3).
- FR-2 — one 546-seat grid, seats as strings.
- FR-3 — `getAvailableSeats`, under the screening's lock (deep dive 1).
- FR-4 — `book` validates, checks, stores, returns (deep dive 2).
- FR-5 — one lock and the unique key (deep dive 1).
- FR-6 — `cancel` on the screening named by the id prefix (deep dive 4).
- NFR-1 — lock, computed availability, unique key (deep dive 1).
- NFR-2 — check all first, one transaction (deep dive 2).
- NFR-3 — a 5 ms locked call, no indexes (deep dive 3).
- NFR-4 — only `Showtime` writes (deep dive 4).
- NFR-5 — the hold lives on `Showtime` (deep dive 6).
- NFR-6 to NFR-8 — store before reply, purge and reload at start (deep dive 5).

## Deep dives
<!--meta block=deepdives-->

### 1 · One lock, availability from the reservations → NFR: no double sale

**Hold the screening's lock across `availableSeats`, `book` and `cancel`.** If the lock fails, the store's unique key refuses a second sale. The screening is a [monitor](../patterns/concurrency/monitor-object.md), and the lock is [pessimistic](../patterns/distributed/coordination/pessimistic-locking.md).

- **Computed availability (chosen).** A seat is free when no reservation names it. `book` builds a local set of booked ids inside the lock ([DRY](../principles/dry.md)).
- **Stored booked-seats set (rejected).** One missed write shows a sold seat as free.
- **Lock per seat (rejected).** It needs a Seat class and a lock order against [deadlock](../hazards/deadlock.md), and commits queue at the store's one lock.
- **One global lock (not chosen).** It meets the load, but one slow commit blocks every seat view.
- **Optimistic retry (later).** Retry on a unique-key error: for a second server.

### 2 · Check every seat, then one transaction → NFR: all or nothing

**Validate, check all, store, then append.**

```python summary="Pseudocode — Showtime.book"
def book(self, seat_ids, request_id):
    with self._lock:
        validate(seat_ids)
        cid = f"{self.id}.{request_id}"
        for r in self._reservations:  # a retry gets its first answer
            if r.confirmation_id == cid:
                if set(r.seat_ids) == set(seat_ids): return r
                raise RequestReused()
        if now() >= self.start_ms: raise ShowtimeStarted()
        booked = {s for r in self._reservations for s in r.seat_ids}
        taken = [s for s in seat_ids if s in booked]
        if taken: raise SeatUnavailable(taken)
        r = Reservation(cid, self.id, tuple(seat_ids), now(), self.end_ms)
        self._store.insert(r)  # one transaction; failure raises
        self._reservations.append(r)
        return r
```

- **Seat by seat with undo (rejected).** A crash mid-way leaves a partial booking.

### 3 · A short locked call and no indexes → NFR: response time

**Keep the locked work to one pass over at most 546 ids plus one commit.**

- **No lookup maps (chosen).** Search and routing scan every screening. A `showtimesById` map waits for 100,000 screenings, where the scan reaches 10 ms.
- **Reservation index (rejected).** A copy outside the lock lets cancel miss a fresh booking.
- **Per-seat locks and a server database (later).** Move when the store passes 50% busy, about 100 commits a second.

### 4 · Only the screening writes seat state → NFR: encapsulation

**Let `Showtime` build the reservation and own `cancel`.** `BookingSystem` only routes, as a [facade](../patterns/gof/structural/facade.md).

- **Immutable records.** `Movie`, `Theater` and `Reservation` have no setters, so no caller edits a booking ([immutability](../patterns/functional/immutability.md)).
- **Strings for seats (chosen).** A `Seat` class has no state to hold ([YAGNI](../principles/yagni.md)).

### 5 · Store before the reply, reload at start → NFR: durability, recovery, retention

**Inside the lock, insert the rows before the append, and delete them before the removal.**

- **Crash between commit and reply.** The seats are sold and the shopper sees no reply. The shopper's app makes `requestId` before the first try, so a retry returns the same reservation.
- **Cancel, then a late retry.** A cancel removes the row that a `book` retry matches, so a later retry books again. After a lost reply the app repeats `book` and cancels only once it has the reservation. It never reuses a cancelled `requestId`. If a cancel's reply is lost, the app repeats the cancel. `UnknownReservation` then means that the id holds no seats.
- **Not covered (FR-6).** A first `book` call that still waits for the lock when the cancel runs books the seats again. They stay sold until a second cancel.
- **One store lock.** `ReservationStore` has one connection and one lock, held until commit or rollback, so two screenings commit in turn. Each call takes the screening's lock first, so they cannot deadlock.
- **Writing after the reply (rejected).** A crash loses a confirmed booking.
- **Restart.** A supervisor restarts the process, and `BookingSystem` reads the schedule. It then calls `purgeEnded(now)` and `loadAll`, and builds each `Showtime` with its reservations.
- **Purge by end time.** `purgeEnded` deletes the rows whose `ends_ms` has passed in one transaction. A live row whose screening is not in the schedule stays and raises an alert.
- **Nightly restart.** At 04:00 a job stops the process, copies the store to a second local file and starts the process, even if the copy fails. It then sends that file to another host. Calls fail for about 30 s: 20 s to start, 10 s assumed to copy.

### 6 · Adding a checkout hold later → NFR: evolvability

**Make seat state three-way, free, held or booked, inside `Showtime`, a [state](../patterns/gof/behavioral/state.md) machine.** Add an in-memory `holds` map and `holdSeats` and `confirmHold`, under the same lock.

- **Expiry.** A hold lasts 5 minutes (assumed). Availability counts a seat held past its expiry as free.
- **Late confirm.** `confirmHold` refuses an expired hold or one whose seats are booked, and a booking over an expired hold deletes it.
- **Sweep.** A [sweeper](../patterns/distributed/coordination/sweeper.md) clears expired holds from memory only.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **BookingSystem and the records** — no AWS service; a Java 25 class and records, or Python 3.14 and frozen dataclasses.
- **Showtime** — Java `ReentrantLock`, or Python `threading.Lock`; sized for 23 bookings a second.
- **ReservationStore** — SQLite 3 with `journal_mode=WAL` and `synchronous=FULL`, through the `sqlite-jdbc` driver, or Python `sqlite3` with `check_same_thread=False`.
- **Supervisor** — systemd `Restart=always`, or supervisord.
- **Nightly job** — a systemd timer, or cron; the `sqlite3` shell's `.backup` copies, `scp` sends.

### Cost
<!--meta polarity=cost-->

- **No new server** — the module runs inside one of the chain's existing services, as of 2026-11. That service must run as one process and accept about 30 s down each night.
- **Disk** — about 620 MB here for store and copy, 310 MB on another host, all before indexes.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — one engineer, one week to step 1, one more to step 3; the owner is on call.
- **Watch** — p99 above 100 ms; a commit above 5 ms; store busy above 50%; any store or copy error.
- **Pages someone** — Store errors: check disk. Start-up over 60 s: check the row count. A live row with no screening: correct the schedule and restart.

## How it grows
<!--meta block=growth-->

- **Step 1 · One process in memory** — Every class but `ReservationStore`. It meets FR-1 to FR-6 but not NFR-6 to NFR-8.
- **Step 2 · Store before reply** — A restart loses about 917,280 reservations. Add `ReservationStore`.
- **Step 3 · Reload at start** — With step 2 alone, a restart serves from empty memory. Sold seats show as free, and booking one fails with `StoreError`. Purge and load before the first call. Add the supervisor and the nightly job. This is the class diagram's design.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **One copy of seat data.** No second field can fall out of step.
- **One winner per seat.** The lock and the unique key give it.

### What it gives up
<!--meta polarity=con-->

- **One process.** The lock does not span servers. A second server needs a server database, with availability and cancel read from it.
- **One disk.** Losing it loses the bookings made since the 04:00 copy, up to a day. After a restore those seats can sell twice.
- **Serial commits.** One store writer caps it near 200 commits a second.
- **No checkout hold.** A seat can go during payment.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Check and record under one lock** — Ten threads ask for the last seat; one books it and nine are refused.
- **Check every seat before changing any** — A group asks for C1 to C6 and C4 is taken, so none of the six is stored.

### Bad
<!--meta polarity=bad-->

- **Keep a booked-seats set beside the reservations** — One update lands and the other does not, so a seat shows taken with no reservation.
- **Check, then book, with no lock** — Two threads see the last seat free, and only the unique key refuses one.

## Use cases
<!--meta block=usecases-->

- **Buyers compete for named, fixed inventory** — One lock around check-and-record gives one winner.
- **Contention stays inside one unit** — One lock for each screening.
- **Group orders must be all-or-nothing** — Check all, then record.

## What's expected at each level
<!--meta block=levels-->

- **Junior** — builds the flow: `BookingSystem` routes, `Showtime` tracks seats.
- **Mid-level** — splits router from screening, computes availability, locks per screening and checks every seat before storing.
- **Senior** — explains why check and store must be one step, and weighs per-seat locks against the single store writer. Stores before replying, and adds a hold without changing the lock model.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Deadlock](../hazards/deadlock.md) — Per-seat locking needs sorted lock acquisition, or two multi-seat bookings can wait on each other.

**Demonstrates**

- [Monitor Object](../patterns/concurrency/monitor-object.md) — each Showtime encapsulates its own lock so book, cancel, and availableSeats run mutually exclusive — only one booking touches a screening at a time
- [Pessimistic Locking](../patterns/distributed/coordination/pessimistic-locking.md) — it assumes a colliding booking and holds the lock across the whole check-and-store rather than gambling on optimistic retries
- [Don't Repeat Yourself (DRY)](../principles/dry.md) — seat availability is computed from the reservations list, so there is no second booked-seats field that could drift out of sync
- [Separation of Concerns](../principles/separation-of-concerns.md) — routing lives in BookingSystem, seat-state mutation inside each Showtime, and Movie/Theater/Reservation stay dumb data
- [You Aren't Gonna Need It (YAGNI)](../principles/yagni.md) — Seat and Screen stay plain strings until fine-grained locking genuinely requires promoting Seat to a class
- [Immutability](../patterns/functional/immutability.md) — Movie, Theater and Reservation have no setters, so shared references can't mutate a booking
- [State](../patterns/gof/behavioral/state.md) — the checkout extension turns seat status into a three-way free/held/booked state machine with guarded transitions
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — in the later checkout hold, a sweep clears expired holds from memory; their seats already count as free
- [Facade](../patterns/gof/structural/facade.md) — BookingSystem is the one public surface a caller touches — theaters, screenings and their seat lists all sit behind it

<!-- relationships:end -->
