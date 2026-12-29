---
title: Connection-Pool Exhaustion
description: "Every pool slot is in use, so new requests wait, and hang when that wait has no limit"
area: hazards
owner: Oleksandr Derechei
tags: [resilience, resource-management, availability]
status: stable
aliases: [pool exhaustion]
solves: [requests hang waiting for a database connection instead of failing, the database looks idle but our app times out on every query, one slow query made every unrelated endpoint slow too, we ran out of pool slots long before the database ran out of capacity]
asks: [How do I stop callers from queueing forever when all the open database sessions are already lent out?, What is it called when every reusable database link is checked out and nobody can borrow one?, Why does my app freeze with no error when too many people use the database together?, Threads are parked on acquire while CPU stays low; should I raise max pool size or shorten transactions?]
---

# Connection-Pool Exhaustion

A downstream dependency slows down, so every borrowed connection is held longer. Soon every slot in the pool is in use, and new requests wait for a connection. With no limit on that wait, a service whose database is only slow can stop answering in time.

## What it is
<!--meta block=description-->

Connection-pool exhaustion is the state where every connection in a pool is checked out and callers wait for one. With no limit on that wait, requests hang instead of failing. CPU is low, nothing logs an error, and threads are parked on the same acquire call. Unlike a [resource leak](./resource-leak.md), it recovers after traffic stops, because holders return their connections. A query that never ends keeps it full, and so do requests that each wait for a second connection.

## Explained
<!--meta block=explain-->

Opening a connection is slow, so a pool keeps a fixed set open and lends them out. The number needed is the arrival rate times how long each borrower holds one. A downstream service that gets slower can therefore use up the pool while traffic stays flat. With no limit on the wait, the line in front of the pool grows and nothing logs an error. A limit on that wait turns the hang into an error that your alerts can see, but it adds no capacity. To end the wait, shorten the holds, admit fewer requests or add slots. Choose shorter holds before more slots when the database is the slow part. There, a larger pool only moves the line into the database and slows its other clients.

- **Visible failures.** A limit on the wait turns silent hangs into errors, so some requests fail during a slowdown.
- **Split capacity.** Separate pools ([bulkhead](../patterns/distributed/resilience/bulkhead.md)) each need their own sizing, and idle slots in one cannot help another.

**Example.** A service has a pool of 20 connections and takes 100 requests a second. Each holds a connection for 100 ms, so 10 are busy. The database slows and each hold becomes 400 ms. The pool now serves 20 / 0.4 = 50 requests a second, and 50 more a second join the line. After 10 s, 500 callers are waiting. A new caller faces a wait of 500 / 50 = 10 s, with no error logged. With a 500 ms acquire timeout, the line stops growing at about 100 x 0.5 = 50 callers. The other 50 requests a second get an error. The cost is that half of the requests fail visibly during the slowdown.

## How it happens
<!--meta block=causes-->

The connections needed equal arrival rate times holding time. With no acquire timeout the line has no limit, so overload shows as latency instead of errors.

Treat the pool as a limit on concurrency, not as a buffer: its size is the most work you send downstream at once. Each cause below makes requests hold slots longer, wait without a limit, need more slots, or meet a pool of the wrong size.

```mermaid caption="How does one slow dependency make a whole service hang? Each call holds its slot longer, the pool fills, and new requests wait with no limit."
flowchart LR
    D["Downstream query slows"] -->|"each call holds its slot longer"| H["Checked-out connections rise to the cap"]
    H -->|"no slot free"| W["New requests queue for the pool"]
    W -->|"no acquire timeout"| Q["Threads park; requests hang instead of erroring"]
```

- Downstream latency rising: at the same traffic, a query that takes ten times longer needs ten times the slots. A slow dependency can exhaust the pool with no change in load.
- No timeout on acquiring a connection: the caller waits for a slot with no limit. Overload then shows as a hang instead of a visible error.
- No statement or transaction timeout: a query that waits on a lock or scans a large table keeps its connection until it ends. If it never ends, the slot is lost.
- Holding a slot across work that does not need it, which multiplies the holding time. Examples are an external API call, a file write or a wait for a person inside a transaction.
- Nested acquisition: a request that holds one connection asks for a second. When every slot is held by a request that waits for another slot, the pool deadlocks.
- A size chosen by default instead of by measurement. It can be wrong for the number of requests in progress, and for the concurrency that the database can serve.
- Per-instance pools multiplied by the number of instances, which can exceed the database's session limit. Scaling out under load then leaves fewer sessions free, and the database refuses new connections at the limit.
- Retries after timeouts: they add arrivals while each hold is still long, so an error that was meant to shorten the line can refill it.

## What it costs
<!--meta block=cost-->

- **Pool exhaustion makes requests hang instead of failing.** With no acquire timeout, your service returns no error. Its alert on error rate stays silent, and a breaker that counts only errors stays closed.
- **The stall propagates upstream.** Callers that wait for your answer hold their own threads and connections. One exhausted pool can therefore occupy resources several services away from it.
- **The outage reaches every endpoint on the pool.** Endpoints that never run the slow query wait in the same line, so a report page can block the login path. At first the pool still serves some requests. The outage becomes total when the wait passes the callers' own timeouts, because every answer then comes too late.
- **Health checks report the wrong thing.** A check that does not use the pool reports a healthy instance while its requests hang. A check that uses the pool fails, and the instance is removed. Its load then moves to peers that can be short of slots too.
- **Diagnosis is slow during the incident.** With no acquire timeout, the service's CPU, memory and error rate all look normal. The answer is in the pool metrics or a thread dump. A team with no pool metrics has to collect that evidence while the service is down.

## Getting out
<!--meta block=mitigation-->

First, put a limit on every wait: for a connection, for a statement and for the whole request. A [timeout](../patterns/distributed/resilience/timeout-deadline.md) turns a hang into an error that your alerts and callers can act on. The acquire timeout limits the line. Set it so that the wait plus the longest hold you allow ends before the caller's own timeout. Do not retry an acquire timeout inside the same request. Let callers retry only with [backoff, jitter and a retry budget](../patterns/distributed/resilience/retry-backoff.md), so that failures do not refill the line.

The hold needs its own limits. In PostgreSQL, `statement_timeout` stops a slow query, and `transaction_timeout` (version 17 and later) ends a transaction that stays open too long. The slot comes back when its holder gets the error and returns the connection. Add a network timeout in the client for a database that no longer answers, and a timeout on every other call that a holder makes.

Then shorten each hold. Take the connection inside the unit of work and return it right after. Never hold it across an external call, a file write or a wait for a person. The return ends the transaction and its locks, so record and commit the step in the database before you make the external call. Fetch everything a request needs on one connection, because a second checkout can [deadlock](./deadlock.md) the pool. Give each workload its own pool, a [bulkhead](../patterns/distributed/resilience/bulkhead.md), and its own statement timeout. A slow report then cannot take the login path's slots. Both pools still share one database, so keep the report pool small enough that its queries do not slow the logins.

Size the pool from the database's concurrency limit, not from your request rate. Raise concurrency in a load test against a copy of the database until throughput stops rising. Then divide that limit across all instances. Above it, a larger pool makes things worse: each connection costs the database memory and a session, and the extra queries compete instead of finishing. When the instance count moves with load, put a shared pooler such as PgBouncer in front of the database. It is an [object pool](../patterns/gof/extra/object-pool.md) run as its own tier, so the database sees one capped set of connections. In PgBouncer this needs transaction pooling, because in its default mode each client keeps a connection until it disconnects. With transaction pooling, code that relies on the session breaks, such as `SET`, `LISTEN` and session-level advisory locks. The line can now form at the pooler, so limit the wait there too.

Alert on the number of callers that wait for a slot and on how long they wait, because both rise before the error rate does. Put a [circuit breaker](../patterns/distributed/resilience/circuit-breaker.md) in front of a dependency that stays slow, and make it count slow calls as well as errors. An open breaker stops new calls before they take a slot. It does not free a slot that is already held; the limits on the hold do that.

If the pool stays full after traffic stops, look for three things: a [resource leak](./resource-leak.md), a nested-checkout deadlock or a query that never ends. A thread dump shows where threads wait. The pool's leak tracking, such as `leakDetectionThreshold` in HikariCP, logs the code that took a connection and kept it past a limit.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Put a timeout on acquiring a connection** — A pool of 20 serves 100 requests a second at 100 ms a hold. The database slows to 400 ms a hold, and the line grows by 50 callers a second. A 500 ms [acquire timeout](../patterns/distributed/resilience/timeout-deadline.md) holds the line near 50 and gives the rest an error. Your alerts now see the slowdown. The cost: half the requests fail visibly until the database recovers, and immediate retries refill the line.
- **Release the connection before an outside call** — A checkout service marks the order "payment started" and returns the connection. Let only one request set that mark, because no database lock protects the order after the return. The service then calls the payment provider with an idempotency key. A slow provider no longer empties the connection pool. The cost: you take a connection again to write the result, and a crash before that leaves a payment to reconcile.
- **Give each workload its own pool** — A nightly report and the login path draw from separate pools, a [bulkhead](../patterns/distributed/resilience/bulkhead.md). A slow report query fills its own pool and logins keep their connections. The cost: you size each pool on its own, and idle slots in one cannot help the other. Both still share one database, so the report pool stays small.
- **Pair the acquire timeout with a circuit breaker** — An acquire timeout limits the wait for a slot, not the hold. When a dependency stays slow, each new call takes a slot and keeps it. A [breaker](../patterns/distributed/resilience/circuit-breaker.md) that counts slow calls opens, and new calls fail before they take one. Slots already held come back when their calls end or time out. The cost: every call to that dependency fails while the breaker is open.

### Bad
<!--meta polarity=bad-->

- **Enlarge the pool when the database is the slow part** — More connections move the same line into the database. The database now runs more slow queries at once, so its other clients can slow too. The hold time stays long, so the larger pool can fill as well.
- **Wait for a connection with no limit** — Callers park on the acquire call and nothing logs an error. CPU stays low, so the dashboards look healthy while requests hang. You find the cause late, from user reports, because no error alert fired.
- **Hold a connection across an outside call** — The hold time now includes the outside call's latency. When that service slows, the pool runs dry while your traffic stays flat. The database sits idle behind a full pool, so adding database capacity changes nothing.
- **Check out a second connection while holding the first** — Under enough load, each slot's holder waits for a second slot. With no limit on that wait, the pool [deadlocks](deadlock.md) and stays full after traffic stops. An acquire timeout breaks the deadlock with errors. To remove the cause, fetch everything a request needs on one connection.

## Use cases
<!--meta block=usecases-->

- **Requests hang but nothing errors** — CPU is low, the logs are clean, and threads are parked on the same acquire call. Check the pool before the code: count waiters and how long each holder keeps its connection.
- **A database slows while traffic stays flat** — Pool demand is arrival rate times hold time. A slower database raises the hold time, so the pool can empty with no extra traffic. Watch hold time, not just request rate.
- **A batch job shares a pool with user traffic** — A slow report holds connections for its whole run, and logins wait. Split the pool per workload with a [bulkhead](../patterns/distributed/resilience/bulkhead.md), and keep the report's share small.
- **A pool stays full after traffic stops** — Plain exhaustion ends when slow holders return their slots. A pool that stays full points to a [resource leak](resource-leak.md), a nested-checkout deadlock or a query that never ends. Find the holder before you change the size. Then fix the leak, the second checkout or the missing statement timeout.
- **A caller makes many small calls per request** — Each round trip of a [chatty caller](chatty-io.md) adds to the time the request holds its slot. More calls per request mean a longer hold, which can fill a pool that is near its limit while traffic stays flat. Batch the calls before you resize anything.
- **Many instances scale out against one database** — Each new instance opens its own pool against the same database. A surge multiplies the connections the database must hold, so cap the total across instances, not only per pool.

## In production
<!--meta block=wild-->

- **[GitLab.com outage](https://gitlab.com/gitlab-com/gl-infra/production/-/work_items/20692)** — 2025; one expensive query overloaded the database, the PgBouncer pools filled, and other queries timed out {#wild-gitlab-2025}
- **[Val Town outage](https://blog.val.town/blog/post-mortem-exhausted-host-connection-pool)** — 2024; deadlocked queries with no timeout kept every slot on one server, and most of its requests hung {#wild-val-town-2024}
- **[Amazon RDS Proxy](https://aws.amazon.com/about-aws/whats-new/2020/06/amazon-rds-proxy-generally-available)** — generally available June 2020; a managed pooler that shares database connections across many app instances {#wild-rds-proxy-2020}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Chatty I/O](./chatty-io.md) — A chatty caller holds its slot for every round trip, so more calls can fill a pool that is near its limit
- [Cascading Failure](./cascading-failure.md) — Callers that wait on an exhausted pool hold their own threads and slots, so the stall can spread upstream
- [Noisy Neighbour](./noisy-neighbour.md) — When tenants share one pool, one tenant's burst can hold every connection
- [Networking](../capabilities/networking.md) — A NAT device's ports are a pool that can run dry at the network edge.
- [Starvation](./starvation.md) — One workload can starve the others of pool slots
- [Improper Instantiation](./improper-instantiation.md) — Sharing a per-request client moves the risk into one bounded pool
- [Synchronous I/O](./synchronous-io.md) — Callers blocked on slow queries hold their pool slots until the answer comes

**Often confused with**

- [Deadlock](./deadlock.md) — Nested checkouts can deadlock a pool; plain exhaustion needs no cycle, only holders slower than demand
- [Resource Leak](./resource-leak.md) — A leak stays full after traffic stops; exhaustion recovers once slow holders return their slots.

**Mitigated by**

- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — Acquire and statement timeouts turn a hang into a visible error
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Per-workload pools stop one slow query from taking every path's slots
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — Stops new calls to a slow dependency before they take a slot
- [Fault Injection](../patterns/distributed/resilience/fault-injection.md) — Inject a pool-filling fault to see the hang before users do.

**Threatens**

- [Object Pool](../patterns/gof/extra/object-pool.md) — A fixed pool whose borrowers slow down runs dry while traffic stays flat
- [Thread Pool](../patterns/concurrency/thread-pool.md) — A bounded pool with an unbounded wait hangs requests silently
- [Semaphore](../patterns/concurrency/semaphore.md) — A counted permit with no acquire timeout parks callers behind slow holders
- [Gopuff](../designs/gopuff.md) — A design where Orders instances open pools against one regional leader, with an alarm on pool exhaustion.
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Retries on timeouts refill the queue they came from

<!-- relationships:end -->
