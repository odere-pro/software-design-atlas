---
title: Elevator
description: Route a hall call to the right car and sweep its stops one way — an object-oriented design about a direction state machine and a swappable dispatch policy
area: designs-foundational
owner: Oleksandr Derechei
tags: [low-level-design, state-management, separation-of-concerns, extensibility]
status: stable
aliases: [elevator control system, lift]
solves: [my elevator scheduler picks a car for each request but keeps changing its mind and wastes trips, my scheduler thrashes by reversing direction instead of sweeping through pending stops in one pass, I stored each pending stop as a plain number and cannot tell opposite-direction requests at one floor apart, the coordinator class keeps growing because it also knows the internal movement rules of every car it manages, "I want to swap the assignment policy, wait time here and energy there, without touching the code that moves cars"]
asks: [How do I decide which of three cars in a building should answer someone pressing the up button?, "Design a program that simulates cars moving between floors, where people press up or down and then choose a floor.", How would I write code for the machine that carries people up and down in a tall building?, "How do I model hall calls, SCAN-style sweeps and a pluggable dispatch strategy in a tick-based object-oriented simulation?"]
---

# Elevator

An elevator control system moves several cars across fixed floors. The design question is placement: which object owns movement, and which chooses the car. It is also how to store a stop so no rider is picked up going the wrong way.

## Understanding the problem
<!--meta block=description-->

An elevator control system takes hall calls, which name a direction, and destination presses, which do not, and decides which of three cars answers each. You build a tick-driven simulation, not control software. A tick is one step of simulated time that you advance by hand, so every run repeats. The `Elevator` class owns movement, a dispatch rule owns the choice of car, and a `Request` is a floor plus a type.

## Explained
<!--meta block=explain-->

Give each car its own sweep and give one rule the choice of car. A car keeps moving one way, stops for every rider going that way, and reverses only when no stop remains ahead. Choose the sweep over going to the nearest stop when waits need a bound. Nearest-stop can starve a far stop while nearby calls keep arriving, and the sweep serves every stop within two reversals. Keep dispatch a swappable rule ([Strategy](../patterns/gof/behavioral/strategy.md)), such as shorter waits by day and less energy at night.

- **Missed pass.** A rider who presses just behind the sweep, or just after the car opened, waits a round trip.
- **Blind dispatch.** The rule ignores queue length (deep dive 4).
- **Ties.** Set order is not stable; state a tie rule.

**Example.** A car at floor 5, moving up, holds stops 8, 3 and 7. First-come order goes 8, 3, 7: 12 floors, two reversals. Nearest-stop goes 3, 7, 8: 7 floors, two reversals, and it dives down first. The sweep goes 7, 8, then 3: 8 floors, one reversal. A rider presses up at 6 as the car passes 7. The car goes up to 8, down to 3 and back up to 6: 9 floors.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A hall call names a floor from 0 to 9 and a direction. The controller assigns one of three cars at once.
2. A rider inside a car selects destination floors, which carry no direction.
3. Each `step()` call advances every car by at most one floor.
4. Ten hall calls made between two ticks are all queued on cars, from one thread.
5. A floor outside 0–9 is rejected with `false`. A destination press for the floor the car is on is accepted and queues nothing. A hall call is never dropped, even at a car's floor.

Load, assumed: one tick is 1 s of building time. Hall calls arrive at 0.2 a second, and 2 a second at the end of the working day.

Out of scope: weight limits, doors, emergency stop, changing floors or cars, a UI, surviving a restart.

### Non-functional (constraints)
<!--meta requirement=nfr-->

- **Bounded reversals** — a stop is served within 2 reversals and 38 ticks of its assignment.
- **Right-way pickups** — 0 times a car heading one way opens for a pickup the other way.
- **Determinism** — the same calls on the same ticks give the same floor and direction for every car, over 1,000 repeated runs.
- **Encapsulation** — movement rules sit in `Elevator` only; the controller makes 0 writes to a car's floor or direction.
- **Evolvability** — express cars, cancellation and concurrent callers leave `Request` and `Elevator.step()` unchanged; swapping the dispatch rule changes 0 lines of `Elevator` or the controller.
- **Tick cost** — one `step()` over 3 cars with full request sets returns in under 1 ms.
- **Right-way dispatch** — 0 hall calls go to a car not heading its way and able to reach it while a better one exists. A better one is heading its way and able to reach it, or idle.

## Right-sizing
<!--meta block=sizing-->

**Rate.** Calls arrive at 0.2 a second, and at 10 times that, 2 a second, at the end of the day.

**Stops.** 10 floors × 3 types = at most 30 distinct stops per car.

**Work.** A car scans its stops 3 times a tick (match, ahead, nearest): 3 × 30 = 90 steps; 3 cars take 270. Dispatch makes 12 checks a call (3 cars, each a held-stop check and up to 3 tiers), so 2 calls take 24. A tick costs about 294 steps, 0.29 ms at an assumed 1 µs a step (not measured), inside 1 ms.

**Memory.** 3 cars × 30 stops × an assumed 50 B = 4.5 KB.

**Wait.** Worst case: a rider presses up on floor 0 just after an up-bound car opened there. The car climbs 9 floors and descends 9: 18 moves. It turns twice, and a stop takes no tick of its own (deep dive 2). That is 18 + 2 = 20 ticks (20 s), inside the 38 of NFR-1.

## Core entities
<!--meta block=entities-->

- **ElevatorController** — the only public surface. Holds the 3 cars and one `DispatchRule`, validates a hall call, forwards a destination press to a car and runs `step()`. It keeps no queue: a call is assigned when it arrives.
- **Elevator** — one car. Owns `currentFloor`, `direction` and `requests`, a set of pending `Request` values. It moves one floor a tick and knows nothing of the other cars.
- **Request** — a `floor` plus a `RequestType`, immutable and compared by both fields. A pickup-up, a pickup-down and a destination at one floor are therefore three stops ([value object](../patterns/ddd/value-object.md)).
- **DispatchRule** — one method, `select(cars, request)`, that returns a car.
- **Direction** — `UP`, `DOWN` or `IDLE`; `IDLE` lets a car with no work stand still.
- **RequestType** — `PICKUP_UP`, `PICKUP_DOWN` or `DESTINATION`.
- **Floor — not a class.** An integer index has no state or behaviour.

## The interface
<!--meta block=interface-->

The controller takes hall calls, destination presses and the tick. A press names the car the rider boarded, which the caller knows. Calls return a `bool`; none raises.

```python summary="Pseudocode — the public API"
class ElevatorController:
    requestElevator(floor, type) -> bool  # false if floor outside 0-9 or type is DESTINATION
        # r = Request(floor, type); if any car.holds(r): return true
        # car = rule.select(cars, r); return car.addRequest(r)
    pressDestination(carIndex, floor) -> bool  # false if carIndex not 0-2 or floor not 0-9
        # else cars[carIndex].addRequest(Request(floor, DESTINATION))
    step() -> void  # every car.step(), in index order

class Elevator:
    addRequest(request) -> bool  # false if floor outside 0-9;
        # DESTINATION at currentFloor: true, nothing queued
    step() -> void  # one tick: see deep dive 2
    getCurrentFloor() -> int
    getDirection() -> Direction
    hasRequestsAhead() -> bool  # a stop beyond the floor, in the travel direction
    isIdle() -> bool  # no pending requests
    holds(request) -> bool  # an equal Request is pending

class DispatchRule:
    select(cars, request) -> Elevator
```

`requestElevator` takes a `RequestType`, which a stop already uses, and rejects its one invalid value, `DESTINATION`. A `Direction` has one too, `IDLE`.

## How the system is built
<!--meta block=architecture-->

The controller validates a hall call. If no car holds it, the rule picks a car, which gets a `Request`. Each `Elevator` runs its own sweep. The rule reads each car's floor, direction and `isIdle`, so a change to that state can touch the rule.

```mermaid caption="The controller holds the cars and one dispatch rule; each car owns its movement as a direction state machine; a Request is an immutable (floor, type) value."
classDiagram
    class ElevatorController {
        -List~Elevator~ elevators
        -DispatchRule rule
        +requestElevator(floor, type) bool
        +pressDestination(carIndex, floor) bool
        +step() void
    }
    class DispatchRule {
        <<interface>>
        +select(elevators, request) Elevator
    }
    class DirectionAwareRule
    class Elevator {
        -int currentFloor
        -Direction direction
        -Set~Request~ requests
        +addRequest(request) bool
        +step() void
        +getCurrentFloor() int
        +getDirection() Direction
        +hasRequestsAhead() bool
        +isIdle() bool
        +holds(request) bool
    }
    class Request {
        -int floor
        -RequestType type
    }
    class Direction {
        <<enumeration>>
        UP
        DOWN
        IDLE
    }
    class RequestType {
        <<enumeration>>
        PICKUP_UP
        PICKUP_DOWN
        DESTINATION
    }
    ElevatorController "1" o-- "3" Elevator : dispatches to
    ElevatorController --> DispatchRule : asks
    DispatchRule <|.. DirectionAwareRule
    DirectionAwareRule ..> Elevator : reads floor, direction, isIdle
    Elevator "1" o-- "*" Request : queues
    Elevator ..> Direction : state
    Request ..> RequestType : typed by
```

### Components & communication {#architecture-h3-1}

- **ElevatorController** — validates, asks the rule, forwards presses and the tick. Forced by FR-1 to FR-5, NFR-4. Folded into `Elevator`, each car must know the others.
- **DispatchRule** — the seam for choosing a car. Forced by NFR-5; else a new rule edits the controller.
- **DirectionAwareRule** — the three tiers. Forced by Right-way dispatch; nearest-car alone can pick a car heading away.
- **Elevator** — floor, direction, stops, sweep. Forced by FR-2, FR-3, NFR-1 to 3.
- **Request** — floor plus type. Forced by NFR-2; a bare floor cannot tell two riders apart.
- **Direction** — three values. Forced by NFR-1; a `movingUp` flag, or no `IDLE`, makes an empty car drift.
- **RequestType** — three values. Forced by FR-2, NFR-2; without it a car cannot tell a pickup from a destination, and a `Direction` has no value for a destination.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — `requestElevator` and the rule (deep dive 4).
- FR-2 — `pressDestination` and `addRequest`.
- FR-3 — `Elevator.step()` (deep dive 2).
- FR-4 — the rule runs per call, at once.
- FR-5 — the floor check in `addRequest`; a call at a car's floor stays queued (deep dive 2).
- NFR-1 — the four-case tick (deep dive 2).
- NFR-2 — `Request` equality (deep dive 1).
- NFR-3 — the tie rule (deep dive 3).
- NFR-4 — movement only in `Elevator` (deep dive 4).
- NFR-5 — the rule and the extensions (deep dive 5).
- NFR-6 — the work count in Right-sizing.
- NFR-7 — the tiers (deep dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · How is a pending stop represented? → NFR: right-way pickups

**Store each stop as a `Request` of floor and type.** Direction decides which riders a car may pick up.

- **Floor numbers only (rejected).** A `Set<Integer>` cannot tell a down-waiter from an up-waiter at one floor.
- **A Request value (chosen).** Equality on both fields makes `(7, PICKUP_UP)`, `(7, PICKUP_DOWN)` and `(7, DESTINATION)` three stops. A car heading up serves only `PICKUP_UP` and `DESTINATION`, and picks the down-waiter on the return pass.

### 2 · How does a car move? → NFR: bounded reversals

**Sweep: keep one direction, serve matching stops, reverse when none remain ahead.** This is `LOOK`; classic `SCAN` runs to the last floor first.

- **First in, first out (rejected).** It crosses the floors back and forth (Explained example).
- **Nearest stop (rejected).** It travels least in the Explained example, but nearby calls can starve a far stop.
- **Sweep (chosen).** Every stop meets the bound of NFR-1.

One tick runs these cases in order. `direction` is a three-value [state machine](../patterns/gof/behavioral/state.md).

1. No requests: set `direction` to `IDLE` and stop.
2. `IDLE` with work: set `direction` toward the nearest stop. If it is on this floor, take the direction from its type, serve this floor and return.
3. No stop ahead: reverse `direction`, serve this floor and return.
4. Otherwise move one floor and serve it.

Serving removes each stop there that matches the direction: a pickup that way, or a destination. Doors are out of scope, so serving takes no tick of its own. A busy car opens only when it arrives or turns, so repeated presses cannot hold it. Such a call waits for the next pass that way.

Assumed: a boarded rider presses a destination before the next tick. After a late press the car can have turned, and the rider goes the wrong way first.

"Ahead" counts any stop beyond the floor, even a `PICKUP_DOWN` the car serves only after turning. Case 3 needs no check for floor 0 or 9; such a check breaks when floors are added.

### 3 · What makes a run repeat? → NFR: determinism

**Advance time only through `step()`, and settle every tie by rule.** A set iterates in no stable order, so equal-distance stops would win differently each run.

- **Tie rule (chosen).** The lower floor wins; at one floor `PICKUP_UP` comes first. Equal-distance cars go to the lower index. Cars step in index order.
- **Random tiebreak, wall-clock time (rejected).** Neither repeats.

### 4 · Which car answers a hall call? → NFR: right-way dispatch

**Put the choice of car in a `DispatchRule` outside the car.** Dispatch inside the car is rejected: each car must know the others, and a policy change edits `step()`, which breaks NFR-5. A repeated press of a call that a car `holds` adds nothing. For a new call, `DirectionAwareRule.select` takes the first tier that has a car:

1. The nearest car heading the call's way and able to reach it. An up call needs an up-bound car below the floor, and a down call a down-bound car above it.
2. The nearest idle car (`isIdle`, no requests, not `direction == IDLE`).
3. The nearest car of any kind.

A busy car on the call's floor is not in tier 1: it moves or turns next. Equal distances go to the lower car index. The rule ignores queue length. For an up call at 8, an up-bound car on floor 0 with 8 stops beats an idle car on floor 7.

- **Nearest car, ignoring direction (rejected).** It can pick a car heading away.
- **A pending queue cars pull from (deferred).** It pays once "every car is busy" is a requirement ([YAGNI](../principles/yagni.md)).

### 5 · Extending it without a rewrite → NFR: evolvability

**Each extension leaves `Request` and `Elevator.step()` unchanged.**

- **Express cars.** Add `isExpress` and `expressFloors` to `Elevator`; its `addRequest` returns `false` for other floors, and the rule skips cars that reject the floor. A `priority` field on `Request` is rejected: a priority queue breaks the sweep ([open–closed](../principles/open-closed.md)).
- **Cancelling.** Add `removeRequest` to `Elevator`; the controller finds a hall call's car with `holds`. One cancel removes the stop for every rider who shares it, and those still waiting press again.
- **Concurrent callers.** Two hazards appear: two dispatches claiming one idle car, and `step()` reading a set while `addRequest` writes it. The controller gets a thread-safe queue of hall calls and destination presses ([producer–consumer](../patterns/concurrency/producer-consumer.md)). At the top of `step()` it drains the queue in order, runs the rule per call, then steps the cars. Only `step()` touches cars, and a car with a queued request is no longer idle for the next call. Both hazards close, at a cost of one tick of delay. A coarse lock is rejected: it blocks callers.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **ElevatorController** — no AWS service; a Java 21 class, or Python 3.12.
- **DispatchRule** — a Java interface, or a Python `Protocol`.
- **DirectionAwareRule** — a Java class, or a Python class.
- **Elevator** — a class over a `HashSet<Request>`, or a Python `set`.
- **Request** — a Java record, or a frozen dataclass.
- **Direction, RequestType** — a Java enum each, or Python `Enum`.

### Cost
<!--meta polarity=cost-->

- **Nothing to run** — an in-process library, as of 2026-11.
- **Engineering time** — the only spend.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — one engineer, 3 days to step 1 and 2 more to step 3, with replay tests.
- **Watch** — `step()` over 1 ms; a stop pending after 38 ticks; a wrong-way pickup; a replay that differs.
- **Pages someone** — Stop pending past 38 ticks: dump the car's floor, direction and stops. Replay differs: check set order and clocks. Tick over 1 ms: count the car's stops; over 30 means `Request` equality is broken.

## How it grows
<!--meta block=growth-->

- **Step 1 · Nearest-car dispatch** — The controller, 3 `Elevator` objects, `Request` and the enums; each call goes to the closest car. This meets FR-1 to FR-5 at 0.2 calls a second.
- **Step 2 · Direction-aware dispatch** — Nearest-car can pick a car heading away: a wait of up to 20 ticks with an idle car 2 floors off. That breaks Right-way dispatch. Add the three tiers to the controller, about 20 lines.
- **Step 3 · A swappable rule** — A second policy (Explained) would edit the controller that also forwards the tick. Extract `DispatchRule`; the three tiers become `DirectionAwareRule`. This is the architecture figure.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **Right-way pickups.** `Request` carries the type, so a car never opens for the other way (deep dive 1).
- **Bounded waits.** A stop meets the bound of NFR-1 (Right-sizing).
- **Separate ownership.** Movement and car choice test alone (deep dive 4).
- **Repeatable runs.** Ticks and one tie rule give the same trace (deep dive 3).

### What it gives up
<!--meta polarity=con-->

- **Distance.** The sweep can travel further than nearest-stop. A car at 5 heading up with stops 4 and 9 travels 9 floors against 6.
- **A missed pass.** The round-trip wait of Explained.
- **Blind dispatch.** A busy car can win (deep dive 4).
- **Immediate assignment.** No queue reconsiders a call later.
- **One thread.** Concurrent callers need deep dive 5.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Swap the dispatch rule** — Two rules sit behind select, and the building picks one; step() stays as it is.
- **Keep the sweep when waits need a bound** — Nearest-stop can leave a far stop waiting; the sweep cannot (deep dive 2).
- **Key each call by floor and type** — An up call and a down call at one floor are two stops.
- **Drive the simulation with ticks and a stated tiebreak** — A failing scenario becomes a replayable test.

### Bad
<!--meta polarity=bad-->

- **Fold dispatch into the car** — The car changes for movement and policy, and must know the other cars.
- **Send the nearest car, ignoring direction** — The rider watches a car heading away.
- **Let hall calls write into a car while step() runs** — Two dispatches can claim one idle car.
- **Leave ties to set order** — A failing test cannot be replayed.

## Use cases
<!--meta block=usecases-->

- **A low-level design interview on elevators** — You model the system in classes, advanced by step().
- **A building with several cars sharing hall calls** — One place chooses the car; each car owns its movement.
- **A tower whose traffic changes** — A second dispatch rule swaps in without touching the cars.
- **A building that adds an express car** — Request and step() stay as they are (deep dive 5).

## What's expected at each level
<!--meta block=levels-->

- **Junior** — builds a working simulation: a car with floor and direction, a controller, nearest-car dispatch and floor checks.
- **Mid-level** — implements the sweep and a clean `IDLE`/`UP`/`DOWN` state machine with few hints, and sees that nearest-car dispatch is flawed.
- **Senior** — asks first whether it is a simulation, handles idle and stop-then-reverse cases unprompted, and names the dispatch blind spot.
- **Staff** — argues the sweep against nearest-stop on starvation, and drains the queue at the top of `step()` for concurrent callers (deep dive 5).

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Race Condition](../hazards/race-condition.md) — Two hall-call dispatches can claim the same idle car, and step() can mutate a car's stop set while addRequest writes to it.

**Demonstrates**

- [Strategy](../patterns/gof/behavioral/strategy.md) — DispatchRule's select is a dispatch policy behind a fixed signature — shorter waits by day, less energy at night — swapped without touching movement
- [Value Object](../patterns/ddd/value-object.md) — Request is immutable and compared by (floor, type), so PICKUP_UP and PICKUP_DOWN at one floor are distinct stops
- [Separation of Concerns](../principles/separation-of-concerns.md) — the controller coordinates dispatch while each car owns its own movement and knows nothing of the others
- [Single Responsibility Principle](../principles/single-responsibility.md) — the dispatch rule changes only for dispatch policy and the car only for movement — one axis of change each
- [You Aren't Gonna Need It (YAGNI)](../principles/yagni.md) — immediate dispatch is chosen over a pending-request queue, deferred until every car being busy is a requirement
- [Open/Closed Principle](../principles/open-closed.md) — an express car drops in via an isExpress flag and a restricted addRequest without editing Request or step()
- [Producer-Consumer](../patterns/concurrency/producer-consumer.md) — concurrent hall calls are handled by writers enqueueing onto a thread-safe queue that step() drains at the top of each tick
- [State](../patterns/gof/behavioral/state.md) — a car's direction is an explicit IDLE/UP/DOWN state machine, held as an enum and switched in step() together with the pending stops, not a class per state

<!-- relationships:end -->
