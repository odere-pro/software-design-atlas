---
title: Semaphore
description: Cap how many threads may hold a resource at once with N permits
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, resource-management, throughput, backpressure]
status: stable
aliases: [counting semaphore, concurrency limiter, permit counter, bounded concurrency, P and V operations]
solves: ["I need to let only N callers into this section at once, not just one", too many threads pile onto the database or API connection pool at the same time, I want to bound in-flight work to a fixed resource or memory budget, the downstream API starts failing whenever all our workers call it at the same moment, a batch job opens more database connections than the server allows and everything stalls]
asks: [How do I make the eleventh thread wait when a vendor permits only ten simultaneous calls?, "What is the lock-like counter called that several threads can take from, making others wait when it reaches zero?", How do I let ten workers in at a time and make the rest wait for a free spot?, Threads block forever on acquire after exceptions skip the release; how should we use this counting primitive safely?]
---

# Semaphore

A counter of N permits that bounds concurrent access to a resource. Every acquire takes a permit and blocks when none are left. Every release returns one and wakes a waiting thread.

## What it is
<!--meta block=description-->

Some resources are scarce: a downstream API tolerates ten concurrent callers, a pool holds ten connections for a thousand requests. A semaphore makes the ceiling explicit, so the next caller waits instead of overrunning the resource.

## Explained
<!--meta block=explain-->

A semaphore is a counter of permits. A thread takes one permit before using a limited resource and gives it back afterwards, and when the count is zero the next thread waits. It caps how many threads use something at once without caring which threads they are. Choose it over a mutex (a lock for one thread at a time) when several users are fine but the number has a ceiling. Examples are 10 concurrent calls to a vendor API or 20 database connections.

- **Leaked permits** A permit not returned is gone for good; release it in a finally block so an exception cannot skip it.
- **Endless waits** A plain acquire waits forever; use a timed acquire and fail fast with an error.
- **Permission, not an object** Keep a pool behind it if callers need an actual connection.
- **No owner** Any thread can release a permit it never took, so release only what you acquired.

**Example.** A vendor API allows 10 concurrent calls, and your service has 50 request threads. A semaphore of 10 lets 10 calls run and makes the other 40 wait. Each call takes 200 ms, so you can make at most 10 / 0.2 = 50 calls a second. Now a call throws an exception and the code skips the release. After 10 such failures all permits are gone, and every later request waits forever while monitoring shows no errors. A release in a finally block fixes the leak, and a 1 s timed acquire turns any remaining stall into a fast error. The cost is that some callers get that error instead of waiting.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a cap of five stop the sixth caller? Steps 2 and 3 are the whole pattern: the count is positive, so you take one and go, or it is zero, so you wait until somebody else returns a permit and step 7 wakes you."
flowchart LR
    T["Caller threads"]
    subgraph Gate["One count decides how many may be inside"]
        S["Semaphore"]
        C[("Permit count")]
        Q[("Wait queue")]
    end
    R["Scarce resource"]:::ext
    T -->|"1 acquire"| S
    S -->|"2 a permit is free: take one"| C
    S -->|"3 none free: park the caller"| Q
    S -->|"4 permit granted, proceed"| T
    T -->|"5 use the resource, N at a time"| R
    T -->|"6 release: return the permit"| S
    S -->|"7 wake one waiter"| Q
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Why does a woken waiter check the count again? release returns the permit and wakes a waiter, but a barging caller may take it first, so the waiter re-checks before it enters."
flowchart TB
    A["acquire()"] -->|"request permit"| C{"permits > 0?"}
    C -->|"yes"| E["take permit, enter section"]
    C -->|"no"| P["park in wait queue"]
    E -->|"work done"| R["release()"]
    R -->|"return permit"| N[("Permit count")]
    N -.->|"read by the check"| C
    R -->|"wake one waiter"| P
    P -.->|"resumes, re-checks"| C
```

## Variations
<!--meta block=variations-->

- **Counting semaphore** — The general form: N permits let up to N threads hold a resource at once. This is the default you reach for when the cap is greater than one — throttling concurrent operations without dedicating a worker per slot. Dijkstra invented the primitive in the early 1960s and named the two operations P and V. The POSIX (Portable Operating System Interface) standard spells them `sem_wait` and `sem_post`.
- **Binary semaphore (N = 1)** — A single permit makes it behave like a lock. The difference from a mutex is ownership: a semaphore records no holder, so any thread may release it. That suits signalling between threads (one waits, another posts). It is a poor fit for mutual exclusion, where only the acquirer should release and reentrancy matters.
- **Permits as a budget** — One permit stands for one unit of a divisible resource: a megabyte of buffer or a byte in flight. A caller acquires as many permits as it will use and releases exactly that many. Total use then stays bounded even though each operation's size varies.
- **Timed / try-acquire** — Rather than block forever, acquire with a timeout (or a non-blocking attempt) and fail when no permit arrives in time. Essential on request paths: it converts an indefinite hang into a fast, visible rejection the caller can turn into a 503 or a retry.
- **Fair or barging** — When a permit frees, does the longest-waiting thread get it, or can a new arrival barge in ahead of the queue? The first choice is fairness: FIFO (first in, first out) order. Barging gives higher throughput; strict fairness prevents a waiter from being starved indefinitely under heavy contention, at some cost in throughput.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One explicit number caps concurrency or consumption** — a single dial for how much of a scarce resource is in use at once.
- **Bounds in-flight work independent of thread count** — any thread may hold a permit, so you throttle load without dedicating a worker per unit.
- **Blocking is OS-efficient** — a waiter parks and is woken on release, with no spin-polling or sleep-and-retry.
- **Permits-as-a-budget generalizes past counts** — the same primitive throttles megabytes of memory or bytes in flight, not just how many operations run.

### Cons
<!--meta polarity=con-->

- **A leaked permit never comes back** — miss the release on an exception and the usable permits fall by one. After enough misses the count sits at zero and every caller hangs.
- **A bare acquire blocks forever** — on a request path a starved caller waits indefinitely. Users see timeouts while monitoring shows no errors, so use a timed acquire to [fail fast](../../principles/fail-fast.md).
- **It grants permission**, not objects — a semaphore says "there is room" but hands out no connection or buffer. When callers need the actual resource you still need a pool behind it.
- **No ownership or reentrancy** (a thread re-taking what it already holds) — unlike a mutex, any thread can release a permit it never took. A double-release or a wrong initial count silently lifts the real ceiling.
- **Counting is manual for variable-size budgets** — the caller must acquire and release exactly the right number of permits. Releasing one too few each time is a slow [resource leak](../../hazards/resource-leak.md).

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need to let at most N callers** into a section at once — more than one, but still bounded. An example is a cap on concurrent calls to a downstream that sheds load past a threshold.
- **You are bounding total consumption of a divisible resource** — megabytes of buffer, in-flight bytes, disk I/O — where each operation uses a variable amount.
- **You want to throttle in-flight work** without a fixed [worker pool](./thread-pool.md) — any thread can hold a permit. The cap then works with whatever threads you already have.

### Avoid when
<!--meta polarity=avoid-->

- **The limit is one** and you want plain mutual exclusion — a lock or monitor states that intent more clearly. It also gives you ownership and reentrancy.
- **Callers need the actual resource object**, not just permission — for example a connection or a graphics processor (GPU) handle. A blocking-queue resource pool that hands out the objects fits better.
- **You need to wait until a specific state** holds, not merely for a free slot — that is condition-variable territory, handled by a [monitor object](./monitor-object.md).
- **The real limit is a rate, not concurrency** — a semaphore caps calls in flight, not calls per second. Use a [rate limiter](../distributed/resilience/rate-limiter.md) for a rate. Use a [bulkhead](../distributed/resilience/bulkhead.md) to isolate one downstream from another.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Cap a vendor API at its 10-call limit** — Your service has 50 request threads and the vendor allows 10 concurrent calls. A semaphore of 10 lets 10 calls run and parks the other 40. Release in a deferred or finally step, so an error cannot leak a permit. Acquire with a 1 s timeout, so a stall becomes a fast error instead of a silent hang.

  ```go
  var slots = make(chan struct{}, 10) // 10 permits

  func callVendor(ctx context.Context) error {
  	wait, cancel := context.WithTimeout(ctx, time.Second)
  	defer cancel()
  	select {
  	case slots <- struct{}{}: // take a permit
  	case <-wait.Done():
  		return wait.Err() // fail fast, no endless wait
  	}
  	defer func() { <-slots }() // release even on error
  	return doCall(ctx) // the 1 s bounds the wait, not the call
  }
  ```

- **Bound buffer memory with permits as megabytes** — Uploads vary in size, so a count of callers says nothing about memory. Make one permit one megabyte and have each upload acquire exactly the megabytes it will buffer, then release that same number. Total buffered memory stays under the budget.

- **Throttle in-flight work on the threads you already have** — Keep your 50 request threads as they are. Each one takes a permit only around the vendor call.

### Bad
<!--meta polarity=bad-->

- **A bare acquire with no guaranteed release** — A call throws, the code skips the release, and the permit is gone for good. After 10 such failures a semaphore of 10 sits at zero. Every later request waits forever while monitoring shows no errors. Release in a finally block and acquire with a timeout.
- **Using permits as a rate limit** — A semaphore caps calls in flight, not calls per second. With 10 permits and 200 ms calls you get at most 50 calls a second. If the downstream speeds up to 100 ms, the same 10 permits allow 100 a second and break a per-second quota. Use a rate limiter when the contract is a rate.
- **A one-permit semaphore as a lock** — A semaphore records no holder, so any thread can release a permit it never took. A stray release lets two threads into the section, and a thread that re-enters its own section blocks on itself. Use a lock that records its owner, and a reentrant one if code re-enters.
- **Gating access when callers need the object** — A semaphore of 20 says there is room for a database connection, but it hands out none. Each caller opens one on its own, and the count drifts from the real connections. Put a pool behind the permits, or use a pool that dispenses the objects directly.

## Use cases
<!--meta block=usecases-->

- **A vendor that allows 10 concurrent calls** — Your service runs 50 request threads. The vendor fails once more than 10 calls are in flight. Size a semaphore to 10, and give the rest a timed acquire, so a stall turns into a fast error instead of a hang.
- **One budget per remote service** — Give each remote service its own semaphore, so a slow one can only exhaust its own permits. That is how a semaphore becomes a [bulkhead](../distributed/resilience/bulkhead.md) and keeps one stall from taking every thread.
- **Disk or network I/O with variable-size operations** — Each operation moves a different number of bytes. Acquire permits equal to the bytes in flight, and the bytes in flight stay under the cap however the sizes mix.
- **A crowd released at the same moment** — A cache expiry or a restart wakes many callers at once. A semaphore lets them through N at a time, so the resource sees a steady queue instead of a spike.
- **Signalling between two threads** — One thread waits on a semaphore that starts at zero permits, and another releases a permit when work is ready. No ownership is needed, because the releaser is never the waiter. To wait for a specific state rather than a signal, use a monitor.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a counting semaphore gating outbound calls"

// A buffered channel is a counting semaphore: its capacity is the permit
// count, a send takes a permit, and a receive returns one.
type Semaphore chan struct{}

var ErrBusy = errors.New("no permit in time")

// Acquire waits for a free slot, but only up to the timeout: a plain wait
// would hang a request forever, a timed one turns the hang into an error.
func (s Semaphore) Acquire(timeout time.Duration) error {
	select {
	case s <- struct{}{}: // a slot was free, or one freed while we waited
		return nil
	case <-time.After(timeout):
		return ErrBusy
	}
}

// A surplus Release takes back a permit another caller holds, or waits on an
// empty channel and takes the next one, so one extra caller gets in. Java and
// Python semaphores instead raise the count; BoundedSemaphore raises an error.
func (s Semaphore) Release() { <-s }

// Cap calls to a fragile downstream at 5 at a time.
var gate = make(Semaphore, 5)

func callDownstream() error {
	if err := gate.Acquire(time.Second); err != nil {
		return err
	}
	defer gate.Release() // always release, even if the call panics
	return nil           // ... the downstream call goes here
}
```

## In the wild
<!--meta block=wild-->

- **Java java.util.concurrent.Semaphore** — Standard since Java 5 (2004); `tryAcquire(timeout, unit)` fails instead of blocking forever, and `acquire(n)` takes several permits for a budget. {#wild-java-semaphore}
- **Python threading.Semaphore / asyncio.Semaphore** — Standard library; both release through `with` or `async with`, and `BoundedSemaphore` raises when released past its initial count. {#wild-python-semaphore}
- **Go golang.org/x/sync/semaphore** — Weighted semaphore in Go's extended library, maintained; `Acquire(ctx, n)` takes n units or returns when the context ends. {#wild-go-x-sync-semaphore}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **permit count** — how many callers may hold a permit at once. Size it to what the protected resource absorbs, not to how many threads might ask. Start from the downstream's documented concurrency limit, else call rate x call latency (50 calls a second x 0.2 s = 10 permits). Then load-test until the shed or error rate rises.
- **fairness mode** — FIFO queueing versus barging. Fair ordering stops long waiters being overtaken; barging gives higher throughput under contention. java.util.concurrent.Semaphore takes it as a constructor flag
- **acquire timeout** — how long a caller waits before giving up. An untimed acquire waits forever; a timed try-acquire turns a saturated resource into a fast, visible failure. Keep it below the caller's own deadline (the sketch uses 1 s)
- **permits per operation** — how many units one operation claims, when a permit is a unit of a divisible budget rather than a slot. The unit sets the granularity of the cap and how much it over- or under-counts

### Signals to watch
<!--meta polarity=signal-->

- **permits available** — the live count against the initial one — sustained zero means the limit, or the resource behind it, is the bottleneck
- **waiters parked** — how many callers are blocked in acquire right now — a queue that never empties is demand the ceiling is refusing
- **acquire wait time** — the wait before a permit is granted, as a distribution — the tail is what users feel, the mean hides it
- **acquire timeout rate** — how often a timed acquire gives up without a permit. This rate is the load the cap is shedding, so put it on a dashboard
- **permits available at idle** — once traffic goes quiet the count should equal its initial value. A lower count is a leaked permit; a higher one is a double release or a miscount

### Failure modes under load
<!--meta polarity=failure-->

- **permit leak** — each release missed on an exception path lowers the usable permits by one, until every acquire blocks. The leak shows as a slow hang, not as an error
- **unbounded queueing** — under saturation an untimed acquire parks callers indefinitely: users see client-side timeouts while the service itself reports no failures at all
- **a ceiling that protects nothing** — set above what the downstream tolerates, the cap admits load that gets shed anyway. The number looks configured and changes nothing. The count is per process, so N replicas multiply the ceiling on the downstream by N. Divide the downstream's capacity by the instance count.
- **waiter starvation** — with barging, a steady stream of new arrivals can keep earlier waiters parked. Mean acquire time moves little while the 99th-percentile and maximum waits grow far beyond it
- **budget arithmetic drift** — in budget mode, claiming fewer permits than an operation consumes lets real usage exceed the budget. Releasing fewer than claimed leaks capacity a little at a time

### Readiness checklist
<!--meta polarity=check-->

- every acquire has a matching release in a finally block or scope guard, on every error path as well as the happy one
- acquires on a request path are timed, with a timeout shorter than the caller's own deadline
- the permit count is worked out from what the protected resource tolerates, and that reasoning is recorded next to the number
- permits available and acquire wait time are exported as metrics, with an alert on sustained saturation
- behaviour at the limit — queue, reject, or degrade — is decided, tested, and visible to the caller
- a load test confirms permits available returns to the initial count after the load stops

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Allow only N threads at a time into a resource. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Thread Pool](./thread-pool.md) — A pool bounds concurrency; a counting semaphore is the primitive that does the bounding
- [Bulkhead](../distributed/resilience/bulkhead.md) — One permit budget per remote service is how a semaphore becomes a bulkhead
- [Load Shedding](../distributed/resilience/load-shedding.md) — Refuse at once instead of waiting when permits run out
- [Object Pool](../gof/extra/object-pool.md) — Permits gate access; a pool hands out the objects
- [Timeout / Deadline](../distributed/resilience/timeout-deadline.md) — A timed acquire turns a stall into a fast error

**Often confused with**

- [Monitor Object](./monitor-object.md) — A semaphore counts permits and has no owner; a monitor combines a lock with waiting until a state holds
- [Mutex](./mutex.md) — Counts permits with no owner, so any thread may release and many may hold at once
- [Rate Limiter](../distributed/resilience/rate-limiter.md) — Caps calls in flight, not calls per second
- [Barrier](./barrier.md) — Semaphore caps entry; barrier holds everyone until all arrive

**Prevents**

- [Unbounded Queue](../../hazards/unbounded-queue.md) — Bounds in-flight work at the permit count; waiters still queue unless acquire is timed or the caller count is capped
- [Resource Leak](../../hazards/resource-leak.md) — Only with release in a finally block: a skipped release leaks a permit. A timed acquire only makes the lost permit visible
- [Thundering Herd](../../hazards/thundering-herd.md) — Throttles a released crowd to N at a time rather than eliminating it; the rest wait their turn

**Exposed to**

- [Connection-Pool Exhaustion](../../hazards/connection-pool-exhaustion.md) — Can fall into connection pool exhaustion when a counted permit with no acquire timeout parks callers behind slow holders
- [Starvation](../../hazards/starvation.md) — Barging permit release lets a fresh thread retake the permit and starve queued waiters.
- [Priority Inversion](../../hazards/priority-inversion.md) — A semaphore records no owner, so the scheduler cannot raise the priority of the thread that must release it

<!-- relationships:end -->
