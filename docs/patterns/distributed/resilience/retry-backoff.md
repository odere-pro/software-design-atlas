---
title: Retry with Backoff
description: Retries transient failures with a growing delay
area: distributed-resilience
owner: Oleksandr Derechei
tags: [resilience, latency, error-handling]
status: stable
aliases: [exponential backoff, backoff, retry with jitter, exponential backoff with jitter, retry policy, backoff and retry]
solves: [the same request fails once and then works fine when i just run it again, a one-second network blip turns into a failed job and an alert at 3am, all my clients hammer the server at the exact same instant after it hiccups, the api keeps returning 429 and my code just gives up immediately, transient errors reach users even though nothing is actually broken]
asks: ["How do I automatically repeat a failed network call, waiting longer after each attempt?", "What is the technique called where a program tries again after one second, then two, then four?", How long should my program wait before trying again when something fails for a moment?, "After an outage, how do we randomise client reattempts of 503 responses so they do not arrive in synchronised waves?"]
favourite: true
---

# Retry with Backoff

Waits progressively longer between attempts, usually by a partly random time, so a brief failure can clear before the next try.

## What it is
<!--meta block=description-->

A call fails for a reason that passes in a moment, such as a dropped packet or a busy server. Running it again works, but retries from every failed client at the same instant overload a dependency that was only recovering. Retry with backoff waits before each retry and waits longer each time, with random jitter, so the retries spread out.

## Explained
<!--meta block=explain-->

Retry with backoff runs a failed call again after a wait, and makes the wait longer after each failure. Many brief failures pass within a second, so a retry fixes them without bothering the caller. When many clients fail together, retrying at once is worse than not retrying: they all come back at the same moment. So the wait doubles each time, stops growing at a ceiling, and gets random jitter, which gives each client a slightly different delay. Retry only failures that can pass, such as a timeout or a 503. Give each attempt its own [timeout](timeout-deadline.md) so a hung attempt cannot stall the loop. Return a bad request to the caller at once, because waiting will not change the answer. Choose it over failing straight away when the failure is brief and you can afford slower answers.

- **Doubled writes.** A retried write can run twice if the success reply was lost, so send a key the server uses to ignore repeats.
- **Multiplied layers.** Retries at several layers multiply, so let one layer own retrying.
- **Load in outages.** Cap attempts, bound the loop by the caller's deadline and add a circuit breaker.

**Example.** A service restarts and 1,000 clients fail at the same instant. Each waits 200 ms, 400 ms, then 800 ms between tries. Without jitter, 1,000 calls hit the server at 0.2 s, at 0.6 s and at 1.4 s: three spikes as large as the first. With jitter, each client picks a random wait up to its limit. The first retries then spread over 200 ms, about 5 calls per millisecond instead of 1,000 at once. The cost is slower failure: a caller whose server stays down waits up to 1.4 s before it gives up. Layers multiply too: 3 layers that each try 3 times send 27 calls for one request.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a call survive a blip without adding to the pile-up? A transient failure goes back through the growing delay; a result, a permanent error or an exhausted budget returns to the caller."
flowchart LR
    Caller["Your service"]
    subgraph Loop["One attempt budget"]
        Try["Attempt"]
        Wait["Wait base × 2^attempt, jittered"]
    end
    Dep["Remote dependency"]:::ext
    Caller -->|"1 call"| Try
    Try -->|"2 invoke, bounded by a timeout"| Dep
    Dep -->|"3 result or error"| Try
    Try -->|"4 transient error, attempts left"| Wait
    Wait -->|"5 try again after the delay"| Try
    Try -->|"6 result, or a permanent error"| Caller
    Try -->|"7 attempts exhausted: the last error"| Caller
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Which failures earn another attempt? Only a transient one with attempts left waits and retries; a permanent error or an exhausted budget returns the error."
flowchart TB
    A["Attempt the call"] -->|"invoke"| B{"Succeeded?"}
    B -->|"yes"| E["Return result"]
    B -->|"no, transient"| C{"Attempts left?"}
    B -->|"no, permanent"| F["Give up, return the error"]
    C -->|"yes"| D["Wait backoff delay, with jitter"]
    D -->|"retry"| A
    C -->|"no"| F
```

## Variations
<!--meta block=variations-->

- **Fixed delay** — Retry after the same interval every time. Simplest to reason about, and the only variant that never eases off as the failure persists.
- **Exponential backoff** — Each retry's wait multiplies the last, usually doubling. A maximum delay caps the curve, so it does not grow without limit on a long outage.
- **Jittered backoff** — Randomize the delay around the backoff curve, so clients that failed together do not all retry together. The usual forms are full, equal and decorrelated jitter.
- **Retry budgets** — Cap total retry volume as a share of overall traffic, independent of any single caller's attempt count.
- **Server-directed timing** — Honour a delay the server hands back, in a Retry-After header or a protocol-level pushback signal. Let it win over the locally computed wait. The overloaded side knows when it wants traffic back; doubling your own curve against its advice retries on the wrong schedule.
- **Declarative retry** — The curve is configuration on the step, not a loop in the handler. A Step Functions retrier declares the matched errors, first interval, attempt cap, multiplier, interval ceiling and jitter. The wait also moves off your process, which suits a durable step.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Resolves transient blips automatically**, without surfacing an error to the caller, within the attempt cap and deadline.
- **Spaces out load over time**, giving a struggling dependency room to recover instead of adding to the pile-up.
- **Jitter desynchronizes clients** so a shared outage does not turn into a synchronized [retry storm](../../../hazards/retry-storm.md).
- **Drops into any call site** for reads and idempotent calls, with no change to the callee.

### Cons
<!--meta polarity=con-->

- **Only helps with transient failures** — retrying a permanent error just delays it and wastes time.
- **Unbounded or un-jittered retries amplify load** exactly when the dependency has least to spare, so it cannot recover.
- **Requires idempotent operations**, or a retried write duplicates its effect the moment a success response goes missing.
- **Adds latency variance** — the failure path gets slower and less predictable with every attempt. Bound the whole loop with the caller's deadline, and not just each attempt.
- **Retries nested at client, gateway and mesh multiply** — three tiers of three attempts is 27 calls for one request. Pick the tier that owns retry, turn it off in the others, and record which one it is.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The failure is plausibly transient** — network blips, brief overload, lock contention, rate limiting.
- **Operation is safe to repeat** — it is [idempotent](../../messaging/idempotency.md), or safe to retry via a dedup key.
- **You control the client** and can afford some extra latency on the failure path.

### Avoid when
<!--meta polarity=avoid-->

- **The failure is permanent** — a bad request, an auth failure, a missing resource — retrying just delays the error.
- **The write is not idempotent** and there is no dedup mechanism to make a repeat safe.
- **The dependency is visibly down for a while** — pair with a [Circuit Breaker](./circuit-breaker.md) so retries stop adding to the pile-up.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Retry a payment call with one key** — A checkout service calls a payment provider and the reply times out. Retry with backoff and send the same key on every attempt. If the provider honours the key, it ignores a repeat of a charge that already went through. The customer then pays once even when the success reply was lost. See [idempotency](../../messaging/idempotency.md).

- **Retry a timeout, return a bad request at once** — Retry only failures that can pass. These are a timeout, a lost connection, a 503 or 504, or a 429 rate-limit refusal. Hand any other error straight back. Give each attempt its own [timeout](timeout-deadline.md), and stop when the next wait would pass the caller's deadline.

  ```typescript
  const RETRYABLE = new Set([429, 503, 504]);
  const deadline = Date.now() + budgetMs;
  for (let attempt = 1; ; attempt++) {
    const res = await callWithTimeout(req, perAttemptMs).catch(err => {
      if (!isTransient(err)) throw err; // not a timeout or a lost connection
      return null;                      // no reply: retry under the same limits
    });
    if (res && (res.ok || !RETRYABLE.has(res.status))) return res;
    const wait = Math.random() * 200 * 2 ** (attempt - 1); // full jitter
    if (attempt === 3 || Date.now() + wait > deadline) break;
    await sleep(wait);
  }
  throw new Error("gave up");
  ```

- **Let one layer own retrying** — A client, a gateway and a [service mesh](../routing/service-mesh.md) that each try 3 times send 27 calls for one request. Pick the tier that retries, turn retrying off in the other two, and record which one it is. One failed request then costs 3 calls, not 27.

- **Wait as long as the server asks** — A server that [sheds load](load-shedding.md) answers with a Retry-After header. Let that delay win over your own curve, because the overloaded side knows when it wants traffic back. If the delay runs past the caller's deadline, give up now and return the error instead of waiting.

### Bad
<!--meta polarity=bad-->

- **Retrying a request that can never succeed** — A client retries a bad request, an auth failure or a missing resource three times with backoff. Each answer is the same, so the caller waits up to 1.4 s for an error it could have had at once. Stop at once on a permanent error, as [fail fast](../../../principles/fail-fast.md) says.
- **Doubling the wait with no jitter** — A service restarts and 1,000 clients fail together. Each waits exactly 200 ms, 400 ms, then 800 ms, so 1,000 calls land at 0.2 s, 0.6 s and 1.4 s. That is three spikes as large as the first, a [retry storm](../../../hazards/retry-storm.md). Random jitter spreads the first wave to about 5 calls per millisecond.
- **Retrying without a cap through a long outage** — A dependency stays down for minutes and every client keeps retrying with no attempt cap. The retries add load exactly when the dependency has least to spare, so it cannot recover. Cap the attempts, bound the loop by the caller's deadline and trip a [circuit breaker](circuit-breaker.md) once the failure stops being brief.

## Use cases
<!--meta block=usecases-->

- **Calls between services over a shaky network** — A dropped packet or a busy server fails one call that would pass a moment later. A retry hides it from the caller, unless the failure outlasts the attempt cap or the caller's deadline.
- **Clients reconnecting after a server restart** — Every connected client loses its link at the same instant. Jittered waits spread the reconnects, which matters most for [WebSocket](../../messaging/websocket.md) clients that all dropped together.
- **Jobs that fail for a passing reason** — A scheduled job hits a brief fault and runs again after a growing delay. A job that runs out of attempts goes to a [dead-letter channel](../../messaging/dead-letter-channel.md) instead of looping forever.
- **Calls to a rate-limited API** — A refusal for going over the limit passes once the window moves on. Use the Retry-After delay when the API sends one. Otherwise growing waits keep your retries from hitting the [rate limiter](rate-limiter.md) again straight away.
- **A process that crashes on start** — A supervisor restarts it after a delay that doubles each failure up to a cap. Kubernetes does this up to five minutes and shows the state as CrashLoopBackOff.
- **A write that loses a version check** — Two writers race and one loses an [optimistic concurrency](../coordination/optimistic-concurrency-control.md) check. Retry by reloading and redoing the change, not by repeating the stale write.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the smallest retry loop that works, waiting in this process"
const MAX_ATTEMPTS = 5, BASE_MS = 200, MAX_MS = 1_000;

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

async function withRetry<T>(call: () => Promise<T>, deadline: number): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();                       // the call carries its own timeout
    } catch (err) {
      const lastTry = attempt + 1 >= MAX_ATTEMPTS;
      if (lastTry || !isTransient(err)) throw err;   // permanent: fail now, not later
      const backoff = Math.min(MAX_MS, BASE_MS * 2 ** attempt);
      const wait = Math.random() * backoff;      // full jitter: only the upper bound grows
      if (Date.now() + wait > deadline) throw err; // the caller's deadline bounds the loop
      await sleep(wait);
    }
  }
}

await withRetry(() => verifyDocument(personaId, deadline), deadline);
// isTransient: timeout, 429, 503 retry; 400, 401, 404 fail now
```

```typescript summary="TypeScript — backoff with full jitter, written to a queue column"
const MAX_ATTEMPTS = 8, BASE_MS = 30_000, MAX_MS = 15 * 60_000;
// Waits of up to 30 s, then 1, 2, 4, 8, 15 and 15 min: about 23 min in all on average.
// The delay is a column, not a sleep. The worker hands the row back and moves
// on; whichever replica claims it after run_after is the one that retries.
function nextRunAfter(attempts: number): Date {
  const backoff = Math.min(MAX_MS, BASE_MS * 2 ** (attempts - 1)); // attempts made so far, from 1
  return new Date(Date.now() + Math.random() * backoff); // full jitter
}

async function runTask(db: Db, task: Task): Promise<void> {
  try {
    await execute(task);          // call idVendor, or deliver the client webhook
    await db.query(`UPDATE task SET status = 'done' WHERE id = $1`, [task.id]);
  } catch (err) {
    const attempts = task.attempts + 1;
    if (!isTransient(err)) {
      return void await db.query(`UPDATE task SET status = 'dead', attempts = $2 WHERE id = $1`,
        [task.id, attempts]);
    }
    // Transient: back to pending with a later run_after. Once attempts are
    // exhausted it simply stops being claimed, and the sweeper escalates it.
    await db.query(
      `UPDATE task SET status = 'pending', locked_at = NULL, attempts = $2, run_after = $3
        WHERE id = $1`, [task.id, attempts, nextRunAfter(attempts)]);
  }
}

// Claiming honours the schedule — a backed-off task is not yet visible at all.
// It marks the row as running, so no other replica takes it. When locked_at is too
// old, the sweeper counts an attempt and sets the row back to pending. A task can
// therefore run twice: make execute idempotent.
const claim = `UPDATE task SET status = 'running', locked_at = now() WHERE id = (
  SELECT id FROM task WHERE status = 'pending' AND run_after <= now()
  AND attempts < ${MAX_ATTEMPTS} ORDER BY run_after FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING *`;
// isTransient: NetworkError, RateLimitError, or VendorUnavailable (breaker open — ask again later)
```

## In the wild
<!--meta block=wild-->

- **AWS SDK** — `standard` retry mode, the default in current SDKs, backs off exponentially with full jitter; an empty retry quota stops retries. {#wild-aws-sdk}
- **Polly** — v8 since 2023; its retry strategy takes `BackoffType.Exponential` and `UseJitter`, and Microsoft's standard HTTP resilience handler builds on it. {#wild-polly}
- **gRPC** — `retryPolicy` in service config, per proposal A6: per-method exponential backoff, and `retryThrottling` stops retries when failures dominate. {#wild-grpc}
- **Kubernetes** — by default, the kubelet restarts a crashing container after 10 s, 20 s, 40 s, up to five minutes, shown as CrashLoopBackOff. {#wild-kubernetes}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Max retry attempts** — How many tries a call gets before the caller is told it failed — the hard end of the curve. The in-process sketch starts at 5 attempts, a 200 ms base and a 1 s cap; size the total so it fits the caller's deadline. The queue sketch has no waiting caller, so it starts at 8 attempts, a 30 s base and a 15-minute cap. The AWS SDK's `max_attempts` is 3 by default; gRPC calls it `maxAttempts`.
- **Backoff base delay and multiplier** — The first wait and its growth factor (base × 2^attempt). Together they set the shape of the curve. gRPC names them `initialBackoff` and `backoffMultiplier`.
- **Backoff max delay ceiling** — A cap on the per-attempt wait (gRPC's `maxBackoff`), so the exponential does not run away during a long outage. Set it yourself: p-retry's `maxTimeout` and Polly's `MaxDelay` have no cap by default.
- **Retry jitter strategy** — Full, equal or decorrelated jitter — how much randomness is mixed into each delay. Turn it on: p-retry's `randomize` and Polly's `UseJitter` default to false.
- **Retryable errors** — Which errors count as transient (timeouts, 429, 503) and which fail at once (400, 401). In service config, gRPC lists them in `retryableStatusCodes`. p-retry asks a `shouldRetry` predicate, and a thrown `AbortError` ends the loop.
- **Retry budget** — A cap on retries as a share of requests, usually kept per client against its own traffic. It bounds the fleet's total retry load. Set the share from the retry rate seen on a healthy day plus headroom. The AWS SDK retry quota and gRPC `retryThrottling` are per-client token buckets. A retry spends tokens, a success returns some, and an empty bucket stops retries.

### Signals to watch
<!--meta polarity=signal-->

- **Retry rate** — Retries as a fraction of total requests, per dependency — the extra load the retry layer is adding right now.
- **Success-after-retry rate** — The share of retried calls that eventually succeed. A low share means the failures were never transient.
- **Attempt distribution** — How deep into the budget calls are going. A shift from attempt 1 to attempt 3 is the dependency degrading before it fails.
- **Failure-path latency** — The p99 of calls that exhaust the curve — what a user waits for an error.
- **Server pushback rate** — How often the callee returns 429 or Retry-After, and whether your schedule respects the delay it asks for.

### Failure modes under load
<!--meta polarity=failure-->

- **Retry storm** — Retries without jitter return together and pile onto a dependency at the worst moment. The retries themselves then keep the failure going.
- **Cross-layer amplification** — Retries nested at several layers multiply the load on the dependency; watch calls per user request.
- **Non-idempotent duplication** — A success response lost in transit looks like a failure. The retry then repeats an effect that already happened, such as a second charge or a second email.
- **Budget burnt on permanent errors** — Every attempt spent on a 4xx that will never succeed is an attempt the transient failures do not get.
- **Retrying past the caller's deadline** — The client gave up before the last attempt. The remaining attempts add load and do work that nobody is waiting for.
- **Client-wide throttling** — The AWS SDK's adaptive mode rate-limits the whole client once one resource throttles, delaying even first requests to healthy ones. Keep it for a client that calls one resource.

### Readiness checklist
<!--meta polarity=check-->

- Every operation the loop can repeat carries a dedup key or is provably idempotent, verified by replaying a call whose success response was dropped
- The retryable error set was checked against the errors this dependency actually returns, not the HTTP defaults
- Exactly one tier retries this call and the others are configured off, written down where the next team will find it
- A load test with the dependency made slow, not switched off, shows retry volume staying inside the budget
- Retry rate and success-after-retry are exported per dependency, with an alert on retries climbing while successes do not
- Exhausted retries land somewhere a person sees — a dead-letter channel or an escalation — rather than a log line
- The caller's remaining deadline is checked before each attempt, so no attempt starts that cannot finish in time

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Resilience](../../../themes/resilience.md) — Ride out transient failures, so a blip that clears on its own never reaches the caller as an error. {#fluency-resilience}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Analyse Failure Modes](../../../principles/failure-mode-analysis.md) — Analyse failure modes to pick the retry count and gap
- [Minimize Coordination](../../../principles/minimize-coordination.md) — Clients that do not coordinate can all retry at once, so each adds its own random jitter
- [Circuit Breaker](./circuit-breaker.md) — Retry transient errors; trip the breaker on sustained ones
- [Dead Letter Channel](../../messaging/dead-letter-channel.md) — Exhausted retries go to the dead-letter channel
- [Scheduling](../../concurrency/scheduling.md) — A durable retry needs a scheduler to run it once its delay has passed
- [Compensating Transaction](./compensating-transaction.md) — Retries drive compensations to completion; they must be idempotent
- [Service Mesh](../routing/service-mesh.md) — A mesh applies retries uniformly without touching service code
- [Load Shedding](./load-shedding.md) — Honour the Retry-After on a shed request, or the rejection becomes a retry storm
- [Design for Self-Healing](../../../principles/self-healing.md) — Retry is a cheap way to recover, as long as the number of attempts is limited
- [Fault Injection](./fault-injection.md) — Backoff and jitter settings are only confirmed by a fault that triggers them
- [Fallback](./fallback.md) — A fallback answers once the retries are spent.
- [Optimistic Concurrency Control](../coordination/optimistic-concurrency-control.md) — The retried operation can be a version-checked write, where a loss means reload and redo, not blind repeat.
- [Conditional Write](../coordination/conditional-write.md) — A conditional write that loses is a safe place to retry.
- [WebSocket](../../messaging/websocket.md) — Reconnecting WebSocket clients are the case where jitter matters most.
- [Fail Fast](../../../principles/fail-fast.md) — Back off on a transient fault; stop at once on a permanent one.
- [Fallacies of Distributed Computing](../../../principles/fallacies-of-distributed-computing.md) — The fallacies of distributed computing say which calls owe a retry and a deadline
- [Rate Limiter](./rate-limiter.md) — Backoff spaces retries so they do not hit the limiter's refusal again.
- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — Balancers send the retry to a different instance; size the survivors for the extra load
- [Layered / N-Tier](../../architecture/layered.md) — Retries a call to the tier below in a layered stack
- [Leaky Bucket](./leaky-bucket.md) — A leaky bucket's refusal tells retrying callers when to return.
- [Handling Spikes](../../../themes/spike-handling.md) — Retries from callers a spike handler shed can turn shedding into a bigger spike
- [Distributed Lock](../coordination/distributed-lock.md) — A freed lock is the classic herd of retrying callers
- [Saga](../coordination/saga.md) — A retried saga step needs an undo once its attempts run out
- [Service Discovery](../routing/service-discovery.md) — Retries pick another resolved instance through discovery
- [Microservices Design](../../../themes/microservices-design.md) — Applied to service-to-service calls, at one layer only
- [Long Polling](../../messaging/long-polling.md) — Reconnecting long-polling clients need jitter, or they return together.
- [Message Queue](../../messaging/message-queue.md) — A queue redelivers failed work for the retries
- [Sweeper](../coordination/sweeper.md) — The sweeper escalates a queued task once its retries run out
- [Token Bucket](./token-bucket.md) — Clients honour a limiter's Retry-After before retrying

**Alternative to**

- [Hedged Request](./hedged-request.md) — A retry waits for a failure, which never comes when a replica is only slow.

**Requires**

- [Idempotency](../../messaging/idempotency.md) — Safe retries require idempotent operations
- [Timeout / Deadline](./timeout-deadline.md) — Retrying a call that may hang needs a time limit on each attempt, and then a backoff before the next one

**Prevents**

- [Retry Storm](../../../hazards/retry-storm.md) — Backoff without jitter still returns the whole crowd together
- [Poison Message](../../../hazards/poison-message.md) — A retry limit is what keeps a permanent failure from becoming a poison message.
- [Metastable Failure](../../../hazards/metastable-failure.md) — Bounded, jittered retries stop a failure from multiplying into a sustained overload.
- [Deadlock](../../../hazards/deadlock.md) — A database aborts a deadlock victim; retry it with a cap and jitter

**Exposed to**

- [Cascading Failure](../../../hazards/cascading-failure.md) — Can fall into cascading failure when retries add load to an already saturated dependency
- [Thundering Herd](../../../hazards/thundering-herd.md) — Can fall into thundering herd when clients that fail together retry together unless the delay is jittered
- [Connection-Pool Exhaustion](../../../hazards/connection-pool-exhaustion.md) — Blind retries against a full pool deepen the exhaustion

**Demonstrated by**

- [Web Crawler](../../../designs/web-crawler.md) — transient fetch failures are retried with growing delays instead of hammering a struggling origin
- [Payment System](../../../designs/payment-system.md) — unreliable server-to-server status checks are a textbook case for capped exponential retry
- [Job Scheduler](../../../designs/job-scheduler.md) — transient job failures are absorbed by spacing retries out exponentially instead of hammering
- [Gopuff](../../../designs/gopuff.md) — bounding the replay is what stops contention on a promoted item becoming a retry storm
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — backoff with jitter argued from the recovery it belongs to, where the alternative is a synchronised stampede at the end of a six-hour outage

**Implemented by**

- [Networking](../../../capabilities/networking.md) — A mesh sets retries per route in configuration, so no service carries its own retry loop.

<!-- relationships:end -->
