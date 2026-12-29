---
title: Fallacies of Distributed Computing
description: "Eight false assumptions about networks, and the design habits that replace them"
area: principles-systems
owner: Oleksandr Derechei
tags: [resilience, availability, latency]
status: stable
aliases: [eight fallacies, Deutsch fallacies, network fallacies, fallacies of distributed systems, "8 fallacies of distributed computing", the network is reliable]
solves: [my code works on my laptop and falls apart when the services run on separate machines, a remote call hangs forever and takes every thread that made it down too, a page needs a dozen calls to other services and feels slow even though each one is fast, we hard-coded the address of another service and it broke when the instance moved, an internal call was never encrypted because everyone on the network was trusted]
asks: ["How do I review a new remote call for the wrong things we quietly assume about latency, bandwidth and security?", What is the famous list from Sun Microsystems of mistaken beliefs that programmers hold about networks?, What do beginners wrongly believe about computers talking to each other over a network?, "Which hidden assumptions, such as zero transport cost or a single administrator, should we check when splitting a monolith?"]
---

# Fallacies of Distributed Computing

Eight assumptions are safe for a local function call and false across a network. The first four: the network is reliable, latency is zero, bandwidth is infinite, and the network is secure. The other four: the topology never changes, there is one administrator, transport costs nothing, and the network is homogeneous. A design that relies on any of them can pass its tests and still fail in production.

## What it says
<!--meta block=description-->

The list comes from Sun Microsystems. L Peter Deutsch says that he added four to a known four while he worked there, from 1991 to 1993. Ingrid Van Den Hoogen's 2004 article disagrees: it credits James Gosling with the eighth. The list is a checklist of what your code silently relies on. The misreading is that these are network problems for the network team. Each fallacy that you take as true hides a decision that you never make.

## Explained
<!--meta block=explain-->

The eight fallacies read, in their usual order: the network is reliable, latency is zero, bandwidth is infinite, and the network is secure. Then: topology does not change, there is one administrator, transport cost is zero, and the network is homogeneous. Each is something a local function call gives you for free and a call across a network does not. Use them as a review checklist when you add a remote call. [Failure mode analysis](./failure-mode-analysis.md) goes further and asks what can fail in the whole system. The first default to set is a deadline on every remote call. The section "Applying it" lists the others.

- **Every defence is code you maintain.** Each retry layer, cache or schema check needs tests and tuning for as long as the call lives.
- **Deadlines need choosing.** Fit each into the time that the caller itself has left, and design the page or response to survive a missing piece.
- **Batching and parallel calls add complexity.** Count calls per request first, and batch only on the hot path.

**Example.** A product page makes 12 sequential calls, each 25 ms, and no deadline beyond a 30 s client default. It takes 300 ms when quiet. Then one service hangs, and each request reaching it holds a thread for that 30 s. At 10 page requests a second, all 200 threads in the pool are stuck within 20 s, and requests for other pages wait too. A 100 ms deadline on each call turns the hang into a fast error and a page missing one panel. Running 4 independent calls side by side, and the other 8 in sequence, cuts the quiet 300 ms to about 225 ms. The cost is choosing deadlines and designing for a missing panel.

## Why it helps
<!--meta block=rationale-->

Each fallacy fails the same way. The code is correct on the machine where it was written and wrong across a network. Nothing in the code says so. A call that never times out works until the day a peer hangs, and then every thread that made the call waits behind it. The defect is not in the call. It is in the assumption behind the call, and a test on one laptop does not expose it unless the test injects network faults.

Naming the assumptions turns each into a question for a review. What happens here when the reply is lost, slow, large, forged or in the wrong format? The assumptions also explain why some failures arrive together. Both of these trust the network: a missing timeout expects every reply, and an unbounded retry loop expects short failures. When many callers have both, they can start a [Retry Storm](../hazards/retry-storm.md).

## Applying it
<!--meta block=applying-->

Turn the fallacies into defaults in the code you write:

- Give every remote call a deadline that fits the caller's own time budget. Start from the callee's p99 latency (99% of calls finish within it) plus a margin. Cap it at the caller's remaining budget, and pass what is left to downstream calls. A [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) turns an unbounded wait into a failure you can handle.
- [Retry](../patterns/distributed/resilience/retry-backoff.md) with a cap on attempts, exponential backoff with jitter (waits that grow and vary at random), and a retry budget set as a share of normal traffic. Retry only where repeating the call is safe. For other work, send an [idempotency](../patterns/messaging/idempotency.md) key, and retry only if the callee uses it to apply the work once. An unlimited immediate retry multiplies load on a service that is already struggling.
- Count the remote calls on your hottest path and put the number in the design. Ten sequential calls at 20 ms each add 200 ms to the response. If that is too much, batch calls or run independent ones side by side.
- Return only the fields and rows the caller asked for, and set a page size. A response that grows with the data can one day exceed the link or the memory on either end.
- Authenticate and encrypt every hop that leaves the host, including internal ones, and give each caller only the access it needs.
- Resolve addresses at call time, through DNS or a [registry](../patterns/distributed/routing/service-discovery.md), and expect them to change; do not bake addresses into builds. Keep the resolver time to live (TTL) and the connection-pool lifetime short enough that a moved peer is picked up.
- Write the contract down, version it, and test a new caller against an old callee and the reverse.
- Assume every call can fail in the middle. Where the work spans several services, decide what happens to the locks and reservations of the earlier steps: who releases each one, and by when. [Minimize Coordination](./minimize-coordination.md) shows how to need fewer of them.
- Treat every dependency you do not run as having its own change schedule and limits. Agree rate limits and notice of change with its owner, or read them in its terms. Count the cost of each call and of the data it sends.

The compact test: for each remote call, can you say what the caller does when the reply is lost, late, huge, forged or unreadable? Can you also say what happens when the peer moves or its owner changes a limit, and what the call costs?

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Put a deadline on every remote call** — A product page makes 12 sequential calls of 25 ms each. Give each call a 100 ms [deadline](../patterns/distributed/resilience/timeout-deadline.md), and a hung service becomes a fast error and a page missing one panel. Without it, each request holds a thread for the 30 s client default. The cost: you pick each deadline from the caller budget and design the page to survive the gap.
- **Retry only work that is safe to repeat** — A read that times out can go again, so give it a capped, jittered [retry](../patterns/distributed/resilience/retry-backoff.md). A write that may already have landed can go again only if repeating it changes nothing; otherwise a second attempt applies it twice. Decide per call which kind it is. The cost: a write that is not safe to repeat reaches the caller as an error, with no automatic retry.
- **Look peers up at call time** — Topology changes: instances move, scale out and get replaced. Resolve each peer through [service discovery](../patterns/distributed/routing/service-discovery.md) when you call it, not from an address fixed at startup. Once discovery learns of a replacement, the dead instance drops out of rotation instead of stranding every caller on its address. The cost: one more lookup path to run and watch.
- **Authenticate and encrypt every hop** — The network is not secure, so a call from inside it proves nothing about who sent it. Authenticate the caller and encrypt the hop on every internal call between hosts, as [Identity Is the Perimeter](identity-as-perimeter.md) asks. A forged call then fails, and a person who intercepts a call cannot read it. The cost: credentials to issue and rotate for every service.

### Bad
<!--meta polarity=bad-->

- **Leaving the client default as the only timeout** — One of 12 services behind a product page starts hanging. Each request reaching it holds a thread for the 30 s default. At 10 page requests a second, all 200 threads in the pool are stuck within 20 s. Requests for other pages then wait too, even those that never use the slow service.
- **Retrying without a cap or a deadline** — An unlimited retry loop assumes that each failure is short. It repeats the call until the call works. When a dependency struggles, every caller retries at once with no deadline to stop them. The extra load can keep it down long after the first fault, which is a [retry storm](../hazards/retry-storm.md). Cap attempts, add jitter and bound the whole call with a deadline.
- **Handing the list to the network team** — A team reads the fallacies as network problems that someone else owns. Each assumption then stays in their code by default: no deadline, no retry policy, no versioned contract. Nobody makes the decisions, so the first slow or changed peer can fail the caller. Treat the list as questions about your own code.
- **Wrapping a same-host link in every defence** — Two processes on one host talk with no wire between them. If you trust that host, compression and encryption add little there. Every defence is still code you maintain and test. The other process can still hang or crash, so keep the deadline. Put the other defences on the calls that cross machines.

## Use cases
<!--meta block=usecases-->

- **Reviewing a change that adds a remote call** — Walk the eight assumptions before the change merges. Each answer can become a default: a deadline, a retry rule, a batched call, an authenticated hop, a call-time lookup or a contract version. Hand the answers to [failure mode analysis](failure-mode-analysis.md), which carries them across the whole system.
- **Splitting a local call out into a service** — A function call that becomes a network call loses everything the local call gave for free. It can now be lost, delayed or forged, and it can cost money. List what the old code silently relied on, and decide about each gap before it causes an outage.
- **A page that fans out to many services** — Count the calls per request first. Twelve sequential calls of 25 ms cost 300 ms on a quiet day. Running 4 independent calls side by side, and the other 8 in sequence, brings that to about 225 ms. Batch only the hot path, because batching adds code you then maintain.
- **Changing a contract between two services** — The machines at each end differ and upgrade on their own schedule. Version the contract so an old caller keeps working while the new one rolls out. A breaking change with no new version fails the callers that still use the old shape.
- **Designing a flow that needs several services to agree** — Every remote agreement pays the latency and failure costs the fallacies hide. Count the round trips the agreement takes, and decide what happens when one is lost. Then [cut the coordination](minimize-coordination.md) the flow does not need.

## Taken too far
<!--meta block=overreach-->

Treating every fallacy as an emergency fills a system with defences against failures that it rarely sees. Take a call between two processes on the same host. If you trust that host and deploy both together, compression, an encrypted channel and a schema registry add cost and remove little risk. The other process can still hang or crash, so keep the deadline. The assumptions are false in general. A given link can still be reliable enough and fast enough that the cheap design is the right one.

Price each habit against the call it protects. A batch job that runs nightly and can simply rerun does not need the retry budget of a payment path. An internal call that crosses one switch in one rack does not need the compression that a mobile client on a weak link needs. Keep a deadline on every remote call, and authentication and encryption on every hop between hosts. Put the costlier defences, such as a retry layer, a cache or a [circuit breaker](../patterns/distributed/resilience/circuit-breaker.md), where a failure costs money or an outage.

The list also took its final form in the 1990s, and it is not complete. It says nothing about storage faults, clock drift or a dependency that answers wrongly instead of not at all. Use it as a starting set of questions and extend it with what your own incidents teach.

## Sources and cases
<!--meta block=wild-->

- **[Toxiproxy](https://github.com/Shopify/toxiproxy)** — Shopify, 2014; injects latency, bandwidth caps, timeouts and dropped connections, so code that assumes a perfect network can fail in a test. {#wild-toxiproxy}
- **[Eric Brewer on Spanner](https://research.google/pubs/spanner-truetime-and-the-cap-theorem/)** — 2017; argues that Google's private network has too few partitions to matter for availability, though some still happen. {#wild-spanner-truetime-cap}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Idempotency](../patterns/messaging/idempotency.md) — Retries are safe only for work that repeats harmlessly
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — A hung peer needs calls stopped, not only a deadline
- [Analyse Failure Modes](./failure-mode-analysis.md) — The fallacies are the starter list of questions; failure-mode analysis carries them across the whole system.
- [Minimize Coordination](./minimize-coordination.md) — When machines must agree, each round trip takes time and can fail. The fallacies hide both costs.
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — The network can lose or delay a reply, so every remote call needs a deadline.
- [Identity Is the Perimeter](./identity-as-perimeter.md) — The fourth fallacy, a secure network, is why location cannot grant access.
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — The network can lose a call, so retry work that is safe to repeat, with a cap and growing, random delays
- [Service Discovery](../patterns/distributed/routing/service-discovery.md) — Instances move and their addresses change, so look up a peer at call time

**Prevents**

- [Cascading Failure](../hazards/cascading-failure.md) — With no deadline, one hung peer can stall every thread
- [Retry Storm](../hazards/retry-storm.md) — Code that assumes short failures can retry with no cap and no deadline.

<!-- relationships:end -->
