---
title: Timeout / Deadline
description: Caps how long a call may take before giving up
area: distributed-resilience
owner: Oleksandr Derechei
tags: [resilience, latency, resource-management]
status: stable
aliases: [deadline propagation, request deadline]
solves: ["my call hangs forever and never comes back, when it should have given up after a few seconds", a stuck call is holding a connection open and now the pool is dry, the user waited nine seconds because three chained services each waited three, one slow backend makes the entire page take forever to load, i promise a two second response but nothing in my code actually enforces it]
asks: [How do I pass the remaining time budget along so every downstream service knows when to stop waiting?, What is it called when you set a maximum wait on a request and abandon it once that expires?, How long should my program wait for an answer from another computer before it stops trying?, "Should I set the RPC client cutoff at p99 or p99.9, given three sequential hops sharing a 500 ms budget?"]
favourite: true
---

# Timeout / Deadline

Caps how long any single call may run, and lets a deadline bound an entire chain of calls to one shared budget. A caller then gives up cleanly instead of waiting forever.

## What it is
<!--meta block=description-->

A call that never answers holds a thread and a connection, and so does the next, until your service has nothing left to serve anyone. A timeout caps the wait for one call. A deadline is a time set once at the top of a request and passed to every service it calls. Each service shrinks its wait to the budget left. When time runs out, you give up and free the thread.

## Explained
<!--meta block=explain-->

A timeout limits how long you wait for one call, and a deadline limits the whole request, shared by every service it passes through. When the time is up you give up, free the thread and report the failure. Choose it over a separate timeout per call when one request crosses several services, because separate timeouts add up. A 500 ms budget becomes 1.5 s when three services each wait a fresh 500 ms. An unbounded wait costs a thread, a socket and a pool slot for as long as the dependency stays silent.

- **Too tight aborts.** A limit at p99 aborts 1 call in 100. Set it above p99 or p99.9 and watch the abort rate.
- **Giving up is not stopping.** A write may still land after you left, so use a unique key and a later check.
- **Clock skew.** Hosts disagree on the time, so send the time remaining where you cannot trust clocks.

**Example.** A request has a 500 ms budget and calls services B, C and D one after another, each with its own 500 ms timeout. All three are slow, so the caller can wait 1,500 ms. Now set one deadline of 500 ms. B takes 300 ms, so C is given the 200 ms left. C times out at 500 ms, and D is never called. The caller gets its failure at 500 ms. The cost is that C might have needed 250 ms and succeeded. C may also finish its write after the caller left, so that write needs a unique key and a later check.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one silent dependency stop holding a thread forever? The budget set once at the top shrinks at every hop, and whoever is still waiting when it reaches zero gives up and reports it."
flowchart LR
    Client["Caller"]
    subgraph Budget["One deadline, computed once at the top"]
        A["Service A"]
        B["Service B"]
    end
    Dep[("Vendor or database, silent")]:::ext
    Give["Give up: free the thread"]
    Client -->|"1 request, 500 ms budget"| A
    A -->|"2 forward what is left of it"| B
    B -->|"3 call, bounded by the remainder"| Dep
    B -->|"4 no answer, budget hits zero"| Give
    Give -->|"5 deadline exceeded"| A
    A -->|"6 deadline exceeded"| Client
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens to a call when the shared deadline runs out mid-hop? The budget set once at the top shrinks through each hop; whichever hop is still working when it hits zero aborts, and the error propagates straight back to the caller."
sequenceDiagram
    autonumber
    participant C as Caller
    participant A as Service A
    participant B as Service B
    C->>A: call, deadline 500ms from now
    A->>B: forward, budget now 320ms
    alt B replies within budget
        B-->>A: result
        A-->>C: result
    else budget hits zero
        B-->>A: deadline exceeded
        A-->>C: abort, deadline exceeded
    end
```

## Variations
<!--meta block=variations-->

- **Timeout against deadline** — A timeout resets with every retry; a deadline does not. Three attempts at a 200 ms timeout can burn 600 ms even though the caller only budgeted 300 ms total.
- **Absolute against relative deadline** — An absolute instant counts the transit between hops against the budget, but needs synchronized clocks. A remaining duration survives clock skew, but each hop must subtract its own elapsed time and transit goes uncounted, so keep a reserve per hop.
- **Idle against total timeout** — An idle timeout bounds the gap between bytes on a connection. A total timeout bounds the whole operation. A slow trickle can stay within the idle timeout and still exceed the total one.
- **Deadline propagation mechanisms** — The deadline travels as a context value, a gRPC deadline, or an HTTP header. Every service in the chain then works to the same budget instead of starting a fresh timeout.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Bounds the wait** of every call that carries a limit, so no caller hangs forever on a silent dependency.
- **Frees the thread**, socket, or connection-pool slot a stuck call would otherwise hold.
- **Propagated end-to-end**, it caps the total latency of an entire call chain, not just one hop.
- **Costs little for one call** — a single timeout is one value and needs no new infrastructure. A propagated deadline also needs a change in every service on the path.

### Cons
<!--meta polarity=con-->

- **Set too tight**, it aborts calls that would have succeeded a moment later. Compute it from that dependency's measured p99 with headroom, not from a round number.
- **Set too loose, it barely helps** — the resource exhaustion it is meant to prevent still has time to happen.
- **Without propagation**, each hop's fresh timeout can multiply total wait time far past what the caller intended. Pass the remaining budget forward and let every hop shrink to it.
- **Timeout is not proof of failure** — it only tells you the caller gave up, and the remote side may have committed the work. Give the operation an [idempotency key](../../messaging/idempotency.md) before you treat expiry as failure.
- **Deadlines depend on clock accuracy** — with an absolute deadline, skew between hosts gives the called service more or less budget than the caller meant. Keep hosts synchronized, and send the remaining duration instead where you cannot trust the clock.
- **Giving up does not cancel the work** — your wait is bounded, but the call keeps running after you stop waiting. Pair the timeout with real cancellation when the work itself must stop.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Any call crosses a process**, network, or disk boundary and could hang or run unexpectedly long.
- **A request fans out across several chained services** that should share one latency budget.
- **A stuck dependency could tie up** your own threads, sockets, or connection-pool slots.

### Avoid when
<!--meta polarity=avoid-->

- **The operation is local**, in-process, and bounded by nature — there is nothing to time out on.
- **No caller waits for the result**, so there is no request deadline to pass on. Each network call that such fire-and-forget work makes still needs its own timeout.
- **A dependency stays slow for minutes**, not for one call. A timeout alone pays the full wait on every request, so add [Circuit Breaker](circuit-breaker.md) to fail calls fast.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One deadline across a chain of three services** — Your request has a 500 ms budget and calls B, C and D in turn. Set the deadline once at the top and pass it with each call. B takes 300 ms, so C waits at most the 200 ms left, and D is skipped once time runs out. The caller gets its failure at 500 ms, not 1,500 ms. You pay when C needed 250 ms and would have succeeded.

  ```typescript
  // Set once at the top; each hop waits only for what is left.
  const deadline = performance.now() + 500;
  async function callWithin<T>(call: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const left = deadline - performance.now();
    if (left <= 0) throw new Error("deadline exceeded"); // D is never called
    const signal = AbortSignal.timeout(Math.ceil(left));
    const expired = new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(new Error("deadline exceeded"))));
    return Promise.race([(async () => call(signal))(), expired]); // ends the wait even if call ignores signal
  }
  await callWithin(callB); // takes 300 ms
  await callWithin(callC); // gets the 200 ms left
  await callWithin(callD);
  ```

- **Retries that share the caller's budget** — Your caller budgets 300 ms, and you retry a call with a 200 ms timeout. Each retry resets that timeout, so three attempts can burn 600 ms. Before each attempt, check the deadline and cap that attempt's timeout at the time left. The retries stop at 300 ms, and the caller gets its answer or its failure on time.

- **A timed-out write with a unique key and a later check** — A write times out, and you cannot tell whether it landed. Give the write a unique key before you send it. A later check looks the key up and settles the outcome. Without the key, treating the expiry as a failure and sending again can apply the write twice.

- **Time remaining sent instead of a clock time** — Your hosts disagree on the time. An absolute deadline then gives the called service more or less budget than you meant. Send the time remaining instead, as gRPC does in its grpc-timeout header. Each server rebuilds a local deadline from it, so skew stops mattering. Each hop subtracts its own elapsed time; the transit between hops goes uncounted, so keep a small reserve per hop.

### Bad
<!--meta polarity=bad-->

- **A fresh timeout at every hop** — Each of B, C and D gets its own 500 ms timeout, and all three are slow. The caller waits 1,500 ms on a 500 ms budget. Its threads and sockets stay held three times longer than planned. Pass the remaining budget forward so every hop shrinks its wait to it.
- **A limit picked as a round number** — You set the timeout at a round figure that happens to sit at the dependency's p99. One call in 100 aborts, though it would have succeeded a moment later. Compute the limit from that dependency's measured p99 with headroom, and watch the abort rate. A limit set far too loose fails the other way: the threads still run out before it fires.
- **A timeout with no real cancellation** — You stop waiting, but the work you called keeps running. The thread on the far side stays busy, and the write may still land after you left. Forward the cancellation with the call, as a Go context or a forwarded gRPC context does, so the callee stops too. Keep the callee's limit below yours.
- **A timeout as the only guard against a dependency slow for minutes** — The dependency stays slow for minutes, not for one call. Every request still pays the full wait before it fails, so your threads stay busy and callers time out above you. Add a circuit breaker to fail calls fast while the dependency stays slow.

## Use cases
<!--meta block=usecases-->

- **A third-party check with no latency guarantee** — You call an outside ID-verification or sanction-check service that publishes no latency promise. A deadline bounds your wait, so a silent third party turns into a failure someone can see and act on.
- **A fan-out that gathers many replies** — You send one request to many recipients and combine what comes back. Give the whole gather one deadline, not one per recipient. A single slow recipient then cannot stretch the response past the budget.
- **A server whose callers may have left** — Requests carry their deadline, and some wait in a queue until it has passed. Check the deadline when you take a request off the queue, and drop it if the time is up. You stop spending capacity on answers nobody will read, which keeps an overloaded server from staying stuck.
- **Waiting to take a lock** — Two threads each hold a lock the other needs. A lock-acquisition timeout lets one give up. It must then release the locks it holds, so the other thread proceeds and the first reports an error instead of hanging forever.
- **Borrowing from a connection pool** — A stuck dependency can hold every pool slot. An acquire timeout turns that silent hang into a loud error. It does not return the lost slots, so you still need to find what holds them.
- **Timeouts set at a proxy for the whole fleet** — You run calls through a proxy or service mesh. A per-route timeout in its configuration cuts off a slow call outside your code, so every client gets the same bound without changing a library. Review it with each client's own timeout and retries, so the layers do not stack.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one shrinking deadline across two vendor calls"
class Deadline {
  private readonly at: number;

  constructor(ms: number) {
    this.at = performance.now() + ms;
  }

  remaining(): number {
    return Math.max(0, this.at - performance.now());
  }

  async run<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.remaining() === 0) throw new Error("deadline already exceeded");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.remaining());
    const expired = new Promise<never>((_, reject) =>
      controller.signal.addEventListener("abort", () => reject(new Error("deadline exceeded"))));
    try {
      return await Promise.race([fn(controller.signal), expired]);
    } finally {
      clearTimeout(timer);
    }
  }
}

// Neither vendor publishes a latency bound, so the task carries its own: one
// budget for the whole step, and the second call gets only what the first left.
const deadline = new Deadline(20_000);
const doc = await deadline.run(signal => idVendor.verify(personaId, flowId, signal));
await deadline.run(signal => sanctionsVendor.screen(doc.name, flowId, signal));
// Exhausting the budget rejects the wait and fails the task loudly, so it is
// rescheduled. A fn that ignores signal keeps running, so the wait is bounded
// and the work is not. performance.now is monotonic; across hosts send remaining() instead.
```

## In the wild
<!--meta block=wild-->

- **gRPC** — Open source since 2015; a deadline crosses the wire as time remaining in `grpc-timeout`, and a breach fails the call with `DEADLINE_EXCEEDED`. {#wild-grpc}
- **Go context** — Standard library since Go 1.7, 2016; `context.WithTimeout` and `WithDeadline` carry one cancellation deadline down a whole call tree. {#wild-go-context}
- **Envoy** — Open source since 2016; a per-route `timeout`, 15 s by default, bounds the whole request, and `per_try_timeout` bounds each retry attempt. {#wild-envoy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Per-attempt timeout** — How long a single call may run before the caller treats it as failed.
- **End-to-end deadline** — The budget computed once at the top of the request and propagated to every hop. Total latency is then capped once instead of per hop.
- **Idle against total timeout** — Set both dials: the gap between bytes and the whole operation.
- **Propagation mechanism** — How the remaining budget travels: a gRPC deadline, a context value or an HTTP header. Choose also whether it carries an instant or a duration.
- **Connection-phase timeouts** — Separate bounds on connect and on the Transport Layer Security (TLS) handshake. These phases fail for different reasons than a slow response, and client-library defaults often leave them unset.
- **Headroom rule** — Timeout = measured p99 or p99.9 times a margin you choose. Check the timeout rate it produces and name the window the measurement covers.
- **Minimum remaining budget** — Below it a hop fails fast without calling downstream. Subtract a reserve per hop for network and serialization.

### Signals to watch
<!--meta polarity=signal-->

- **Timeout rate** — The share of calls aborted at the limit, per dependency. Rising means the value is too tight or the dependency is degrading.
- **Headroom above p99** — The gap between the timeout and observed p99 or p99.9 latency. Little headroom means ordinary slow calls are being converted into errors.
- **Resource occupancy** — Threads, sockets and pool slots held by in-flight calls — the resource an unbounded wait consumes, watched while it is still recoverable.
- **Budget exhausted on arrival** — Requests reaching a hop with no time left. That hop is failing for something an earlier hop spent, and the trace names which one.

### Failure modes under load
<!--meta polarity=failure-->

- **Too tight under load** — The retries behind each aborted call add load to a dependency that was only slow.
- **No propagation** — Fresh timeouts per hop stack the waits; compare the traced end-to-end wait with the top budget.
- **Abandoned but still running** — The caller stopped waiting; the remote side did not stop working, and may commit after the caller has reported failure.
- **Clock skew on absolute deadlines** — A wall-clock instant passed between hosts with unsynchronized clocks expires early or late. A hop then gets a budget nobody intended.
- **Synchronized expiry** — One shared dependency crossing the threshold makes every caller time out at the same instant. Their retries then arrive together as a second wave.
- **Inverted timeouts** — A callee's limit above its caller's budget keeps the callee working after the caller gave up. Keep each hop's limit below its caller's.
- **Expired work still served** — A request that queued past its deadline is run anyway. Check the deadline at dequeue and drop it.

### Readiness checklist
<!--meta polarity=check-->

- Every boundary call has a limit, including those inside client libraries, whose default is often none
- Each value was computed from that dependency's measured latency, and the measurement is recent enough to still be true
- A traced request through the whole chain shows the end-to-end wait matching the budget set at the top, not the sum of the hops
- The unknown outcome has an owner: when a call expires, an idempotency key or a reconciliation path decides whether the work happened
- Retried attempts draw on the same deadline instead of resetting it, verified against a dependency held slow on purpose
- The timeout, retry and breaker settings around one dependency were reviewed together, so tightening one does not quietly multiply the others

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Resilience](../../../themes/resilience.md) — Never wait forever — a bounded wait is what gives the thread, the socket and the caller an answer. {#fluency-resilience}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Design for Self-Healing](../../../principles/self-healing.md) — Timeouts feed the detect step of recovery
- [Sweeper](../coordination/sweeper.md) — A stored deadline has no effect until something checks it. A periodic scan finds expired items and acts on them.
- [Service Mesh](../routing/service-mesh.md) — Mesh policy sets timeouts fleet-wide instead of per client library
- [Fail Fast](../../../principles/fail-fast.md) — A bounded wait is how a call fails fast instead of hanging
- [Idempotency](../../messaging/idempotency.md) — An expiry means unknown, not did-not-happen — reconciliation needs a key
- [Request Coalescing](./request-coalescing.md) — Cap the shared in-flight call, because its waiters all inherit whatever it does
- [Analyse Failure Modes](../../../principles/failure-mode-analysis.md) — A deadline is the decided response to a dependency that answers late
- [Fault Injection](./fault-injection.md) — A deliberate slow dependency is what reveals the bound was never set
- [Fallacies of Distributed Computing](../../../principles/fallacies-of-distributed-computing.md) — A deadline is the habit the fallacies of reliability and zero latency call for.
- [Fallback](./fallback.md) — Without a fallback, a timeout turns a slow call into a plain error.
- [Hedged Request](./hedged-request.md) — A hedge turns a slow call into a fast one before the timeout turns it into an error.
- [Health Endpoint Monitoring](./health-endpoint.md) — A health check is a call that must never hang
- [Bulkhead](./bulkhead.md) — Bounds how long a call holds its compartment's permit
- [Scatter-Gather](../../messaging/scatter-gather.md) — A fan-out call needs one deadline for the whole gather, not one per recipient.
- [Load Shedding](./load-shedding.md) — A propagated deadline lets a server refuse work the caller has already abandoned.
- [Layered / N-Tier](../../architecture/layered.md) — Bounds each downward call in a layered stack so a slow tier cannot hang the one above
- [Semaphore](../../concurrency/semaphore.md) — A bounded wait on a permit is one place the timeout applies
- [Saga](../coordination/saga.md) — A timed-out saga step starts the undo path
- [Microservices Design](../../../themes/microservices-design.md) — Needed on each call that crosses a service boundary
- [Anti-Corruption Layer](../../ddd/acl.md) — The ACL gateway is a common place to set the cap

**Alternative to**

- [Heartbeat](../coordination/heartbeat.md) — When a request is in flight a deadline suffices, so no heartbeat is needed.

**Enables**

- [Circuit Breaker](./circuit-breaker.md) — You can't trip on slowness without timeouts
- [Retry with Backoff](./retry-backoff.md) — A bounded attempt is what gives retry a clear failure to react to

**Prevents**

- [Deadlock](../../../hazards/deadlock.md) — A lock-acquisition timeout breaks a circular wait, once the task also releases the locks it holds
- [Cascading Failure](../../../hazards/cascading-failure.md) — Callers that wait unbounded exhaust themselves and spread it
- [Connection-Pool Exhaustion](../../../hazards/connection-pool-exhaustion.md) — A stuck dependency otherwise ties up every pool slot
- [Starvation](../../../hazards/starvation.md) — A bounded wait turns an unbounded one into a visible error
- [Leaky Abstraction](../../../hazards/leaky-abstraction.md) — Turns an endless wait on a hidden remote call into a failure that the interface can report
- [Metastable Failure](../../../hazards/metastable-failure.md) — Dropping expired requests stops the work done for callers who have left.
- [Head-of-Line Blocking](../../../hazards/head-of-line-blocking.md) — A timeout stops a hung item from blocking the lane forever.
- [Resource Leak](../../../hazards/resource-leak.md) — An acquire timeout turns a silent hang from a leak into a loud error; it does not return the lost resource.
- [Retry Storm](../../../hazards/retry-storm.md) — A deadline shared by every retry caps one caller's total attempts; it does not spread callers apart, so pair it with jittered backoff.
- [Thundering Herd](../../../hazards/thundering-herd.md) — Bounds waits so a released crowd cannot hold callers open

**Demonstrated by**

- [Payment System](../../../designs/payment-system.md) — payments illustrate the subtlety that a deadline expiring means 'unknown', not 'did not happen'
- [LeetCode](../../../designs/leetcode.md) — a bounded deadline caps work that could otherwise run forever and pin a core
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — deadlines as columns rather than call settings, which is what turns a silent third party into a breach somebody is paged for

**Implemented by**

- [Networking](../../../capabilities/networking.md) — A mesh sets per-route timeouts in configuration, so a slow call is cut off outside your code.

<!-- relationships:end -->
