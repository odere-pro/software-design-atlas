---
title: Actor Model
description: Isolated actors that only communicate via messages
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, isolation, encapsulation]
status: stable
aliases: [actors, actor concurrency, message-passing concurrency, share-nothing concurrency]
solves: [every variable my threads share needs a lock and I keep forgetting one somewhere, my deadlock appears only under load because several locks are taken in different orders, one component crashing corrupts state and takes the whole process down with it, I need to model hundreds of thousands of stateful entities and a thread each is way too expensive, spreading my components across machines means rewriting how they talk to each other]
asks: [How do I write concurrent code where each object processes its inbox one item at a time without mutexes?, What is the style called where many little workers each keep private state and only send each other notes?, How can many small parts of my program work at once without messing up each other's data?, "Which concurrency approach gives me supervision trees, a mailbox per user session and let-it-crash recovery?"]
---

# Actor Model

Each unit of computation is an isolated actor with private state and a mailbox, and it reaches other actors only by sending a message.

## What it is
<!--meta block=description-->

Threads and locks need a lock per shared variable and one lock order across the whole codebase, and a mistake shows up only under load. An actor owns private data and a mailbox of messages and handles one message at a time. No other actor touches its data, so nothing is shared and nothing needs a lock.

## Explained
<!--meta block=explain-->

An actor is a small unit that owns private data and a mailbox, a queue of messages sent to it. It handles one message at a time, and in reply it may send messages, create new actors or choose how it handles the next message. Because the mailbox hands messages over one at a time, two threads never change the same value. Carl Hewitt introduced the model in 1973, and Erlang made it a production discipline. Choose it over threads plus locks when you have many independent stateful things, such as user sessions or devices, whose failures should stay local. A supervisor, an actor that watches its children, restarts a crashed one. A send looks like a network call, so the same program runs in one process or a cluster. For stateless bulk work use a thread pool, and for a rule across actors use a saga, a chain of steps with undo actions.

- **Message order is weak.** Order across three parties is not guaranteed and a message can repeat, so make handlers order-tolerant and idempotent (safe to rerun).
- **Causes spread over mailboxes.** Copy a correlation ID into every message from the first one.
- **A slow handler stalls its mailbox.** Keep handlers short and give blocking work its own threads.
- **Unbounded mailboxes.** They end in an out-of-memory kill, so bound every mailbox that takes outside input.

**Example.** A chat server keeps one actor per room, so 10,000 rooms are 10,000 mailboxes. Each handler takes 1 ms, so a room clears 1,000 messages a second. A hot room receives 3,000 a second, so its mailbox grows by 2,000 a second. At 200 bytes a message that is 400 KB a second, about 1.4 gigabytes an hour, until the process hits its memory limit and is killed, and every room goes down with it. With a mailbox bound of 5,000, the hot room fills in 2.5 s and senders are told to slow down, so the damage stays in that room. The cost is that the hot room delays or refuses messages, and senders must cope.

## How it works
<!--meta block=structure-->

```mermaid caption="How do two units of work avoid scribbling over each other's data? Nothing outside the box reaches the state at step 3 — the only way in is a message dropped in the mailbox at step 1, and step 2 hands those over one at a time, so there is no lock to take."
flowchart LR
    S["Sender actor"]
    subgraph A["One actor — state nothing outside can touch"]
        MB[("Mailbox")]
        Loop["Handler, one message at a time"]
        St[("Its own state")]
    end
    Other["Another actor"]
    Child["A child it spawns"]
    S -->|"1 send a message"| MB
    MB -->|"2 hand over the next one, in turn"| Loop
    Loop -->|"3 read and update"| St
    Loop -->|"4 send onward"| Other
    Loop -->|"5 spawn a child"| Child
```

## Variations
<!--meta block=variations-->

- **Classical actors (Hewitt/Agha)** — The original formalism — pure message passing, no shared state, every send asynchronous and non-blocking. Every other flavor below specializes this baseline.
- **Erlang processes** — Lightweight processes on the Erlang virtual machine (BEAM) with no shared heap. Supervision trees restart a crashed process instead of keeping it alive: the "let it crash" philosophy.
- **[Immutability](../functional/immutability.md) of messages** — Messages are immutable values or copies, never shared, so even two actors in one process cannot alias each other's state through a message. Copying large messages has a cost.
- **[Message Queue](../messaging/message-queue.md)-backed mailboxes** — Back the mailbox with a durable, external broker instead of an in-memory list, so messages survive an actor restart or a node failure and can be replayed.
- **[Backpressure](./backpressure.md)** — Bound the mailbox and block, drop, or signal the sender once it is full, so a slow actor pushes back on load instead of growing its queue until memory runs out.
- **Virtual actors (Orleans grains)** — The runtime activates an actor on its first message and deactivates it when idle; you address a logical identity and never place or reap an instance by hand. Location stays transparent to the caller, but the placement policy itself is a knob — random, prefer-local, load-aware, or your own — so locality and hot-actor spread are tunable when they start to matter.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No shared mutable state** inside an actor to lock, so classic data races are structurally impossible there.
- **The same code runs** in one process or across a cluster, because a send already is the network boundary; handlers must still tolerate remote latency, loss and duplicates.
- **A crashed actor's damage stays local**, so a supervisor can restart it without corrupting anyone else's state.
- **Scales down to a handful of actors** on one core and up to very many lightweight processes in runtimes built for it, such as Erlang's BEAM.

### Cons
<!--meta polarity=con-->

- **No shared state does not mean no race conditions** — message order between two actors is not guaranteed relative to a third, and stale-state bugs just move to the message layer.
- **Debugging trades a linear call stack** for causality scattered across mailboxes and logs, which is harder to step through.
- **A message handler that blocks** or runs long stalls every message queued behind it in that actor's mailbox.
- **Unbounded mailboxes can hide an overload problem** until memory runs out — needs deliberate backpressure design.
- **A send can be lost** with no error and no ack; reliable delivery means acks, retries and deduplication you build yourself.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need many concurrent units** with private state and no safe way to share it.
- **The same logic should run identically** on one machine or distributed across many.
- **Failures must stay isolated** — one bad actor must not corrupt or block the rest of the system.
- **You model many independent**, stateful entities with their own lifecycle — sessions, devices, game entities.

### Avoid when
<!--meta polarity=avoid-->

- **The work is stateless and data-parallel** — a plain [thread pool](./thread-pool.md) or a [Future / Promise](./future-promise.md) pipeline is simpler and cheaper.
- **A caller needs a direct**, synchronous result — a plain function call beats a message round-trip.
- **Cross-actor invariants need real transactions** — actors buy you isolation, not distributed consistency.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One actor per chat room, with a bounded mailbox** — Give each room its own actor and cap its mailbox at 5,000 messages. A hot room that receives 3,000 messages a second against a 1 ms handler fills its mailbox in 2.5 s. From then on, senders are told to slow down, and that room delays or refuses messages. The other rooms keep running.
- **Session actors under a supervisor** — Model each user session or device as an actor with its own state and lifecycle, and put a supervisor over them. When one crashes on bad input, the supervisor restarts it. No other actor's state is touched, so you stop writing defensive code for every failure in-line.
- **Blocking work moved off the handler** — Keep each handler short, and hand a blocking call, such as a slow external request, to its own threads. The result comes back to the actor as a new message, so no other thread touches its state. The mailbox keeps draining, and the messages behind it do not stall.
- **Idempotent handlers that carry a correlation ID** — Copy a correlation ID into every message from the first one, and make each handler safe to run twice. A retry or redelivery that repeats a message then changes nothing. When a bug crosses three mailboxes, you follow the ID through the logs instead of a call stack.

### Bad
<!--meta polarity=bad-->

- **Actors around stateless bulk work** — You wrap a stateless, data-parallel job, such as resizing a batch of images, in actors. Each item now costs a message and a mailbox slot, and no private state exists to protect. A plain thread pool or a Future / Promise pipeline does the same work with less overhead.
- **Asking an actor for a synchronous answer** — A caller sends a message and blocks until the reply arrives, as if it were a function call. It pays a message round-trip for a result a plain call returns directly. If two actors wait on each other's reply, both stall: a deadlock with no locks in it. Put a timeout on every ask.
- **A rule across two actors with no transaction** — A transfer debits one account actor and credits a second with two separate messages. A send can be lost with no error and no ack. The money then leaves one account and never reaches the other. Actors buy isolation, not consistency across actors, so run the steps as a saga with undo actions.
- **Trusting message order across three actors** — Actor A sends an update to B and to C, and C forwards its own message to B. B can receive the message from C before the one from A, and act on stale state. Removing shared state moves the race to the message layer. Make each handler tolerate any order.

## Use cases
<!--meta block=usecases-->

- **Many sessions or devices with their own state** — Each user session or device has private state and its own lifecycle. One actor per entity handles its messages one at a time, so you need no locks around that state.
- **A game where each match lives in memory** — A chess game is private in-memory state changed by a serial stream of moves. One actor per game applies the moves in order, so two moves never race on the board.
- **Code that runs on one machine now and a cluster later** — You start in one process and expect to spread across nodes. A send already is the network boundary, so the same actor code runs in both. Your handlers must still tolerate remote latency, loss and duplicates.
- **Failures that must stay local** — One bad component must not corrupt or block the rest of the system. A crashed actor's damage stays inside it, and a supervisor restarts it.
- **A messaging service run by a small team** — Each chat room or user session holds its own state. One actor per room or session handles its messages one at a time without locks, so a small team has no lock bugs to chase. It must still bound mailboxes and tolerate lost or reordered sends.
- **Work that must survive a node failure** — Messages queued for an actor must not vanish when it restarts or its node dies. An in-memory mailbox loses them both times. Back the mailbox with a durable [message queue](../messaging/message-queue.md), so queued messages survive and you can replay them.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal actor with a mailbox"
type Message = { type: string; payload?: unknown };

abstract class Actor {
  // unbounded here; a real mailbox needs a bound and an overflow policy
  private mailbox: Message[] = [];
  private draining = false;

  send(msg: Message): void {
    this.mailbox.push(msg);
    this.drain(); // wake the loop if it's idle
  }

  protected abstract receive(msg: Message): Promise<void>;

  private async drain(): Promise<void> {
    if (this.draining) return;         // already processing
    this.draining = true;
    while (this.mailbox.length > 0) {
      try {
        await this.receive(this.mailbox.shift()!); // one message at a time
      } catch (err) {
        // drop the failing message and keep draining the rest
        console.error("receive failed; a supervisor would restart here", err);
      }
    }
    this.draining = false;
  }
}

class Counter extends Actor {
  private count = 0;
  protected async receive(msg: Message): Promise<void> {
    if (msg.type === "increment") this.count++;
    if (msg.type === "read") console.log(this.count);
  }
}
```

## In the wild
<!--meta block=wild-->

- **Erlang** — open source since 1998; BEAM processes are share-nothing actors, and Open Telecom Platform (OTP) supervision trees restart a crashed one. {#wild-erlang-otp}
- **Akka** — Business Source License since 2022; Java virtual machine (JVM) actors with supervision and Cluster Sharding. Apache Pekko is the Apache-licensed fork of Akka 2.6. {#wild-akka}
- **Microsoft Orleans** — open-source .NET runtime under the Massachusetts Institute of Technology (MIT) licence; virtual actors (grains) handle one request at a time unless marked reentrant. {#wild-orleans}
- **Dapr actors** — stable since Dapr 1.0, 2021; virtual actors with turn-based concurrency, their state kept in a pluggable state store. {#wild-dapr-actors}
- **Cloudflare Durable Objects** — generally available since 2021; one single-threaded instance per ID, with its own strongly consistent storage, addressed from any Worker. {#wild-cloudflare-durable-objects}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **mailbox capacity and overflow policy** — most runtimes default to unbounded; bounding forces a choice — block the sender, drop, or signal — and that choice is your backpressure design
- **supervision strategy** — restart just the crashed actor or its whole sibling group, and set how many restarts within what window before escalating. The cap turns a crash loop into a visible failure instead of an infinite one
- **request-reply timeout** — every ask/call over messages needs an explicit deadline; the runtime default (or its absence) was not chosen for your workload
- **dispatcher allotment** — how many carrier threads run the actors and how much work one actor does before yielding; blocking work needs its own dispatcher so it cannot starve everyone sharing the default
- **idle passivation age** — in virtual-actor runtimes, how long an idle actor stays in memory before deactivation — too short thrashes activation, too long hoards memory for entities nobody is talking to

### Signals to watch
<!--meta polarity=signal-->

- **per-actor mailbox depth** — aggregate throughput hides the one hot mailbox that is the actual bottleneck; watch the max, not the mean
- **message age at dequeue** — time from enqueue to processing — the latency senders actually experience, invisible in handler execution time
- **restart rate** — supervisor restarts should be rare events; a steady rate means a poison message or a dependency that is down
- **dead-letter volume** — messages sent to stopped or nonexistent actors — a rising count usually means lifecycle bugs, not lost mail

### Failure modes under load
<!--meta polarity=failure-->

- **hot-actor serialization** — one actor owns the popular entity and processes strictly one message at a time, so throughput for that entity is capped at one mailbox rate. Unrelated actors are unaffected unless they wait on it
- **poison-message restart storm** — a malformed message crashes the handler, the supervisor restarts the actor, and the message or its sender retries. The tight loop burns CPU and floods logs until the intensity cap trips
- **unbounded mailbox growth** — a slow actor fed by fast producers grows its queue silently; the failure surfaces as an out-of-memory kill far from the actor that caused it
- **blocking on the shared dispatcher** — one handler making a synchronous I/O call parks a carrier thread; enough of them and every actor on that dispatcher stops, not just the guilty one

### Readiness checklist
<!--meta polarity=check-->

- bound the mailboxes fed by external input, and decide the overflow behavior before load decides it for you
- keep handlers non-blocking; give unavoidable blocking work its own dispatcher or pool
- make handlers idempotent or park poison messages aside: senders that retry, or durable mailboxes that redeliver, can deliver a message twice
- monitor per-actor mailbox depth and message age, not just aggregate throughput
- put an explicit timeout on every request-reply interaction and test the timeout path

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Isolated actors that share nothing and communicate only by messages. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Message Queue](../messaging/message-queue.md) — Each actor has a mailbox queue
- [Backpressure](./backpressure.md) — Bounded mailboxes push back
- [Immutability](../functional/immutability.md) — No shared mutable state to guard
- [Channels](./channels.md) — The actor model adds addresses and supervision over the mailbox
- [Producer-Consumer](./producer-consumer.md) — A mailbox is a producer-consumer queue with one consumer
- [Saga](../distributed/coordination/saga.md) — Runs a rule across actors as undoable steps
- [Dead Letter Channel](../messaging/dead-letter-channel.md) — Messages to stopped or missing actors land there; watch its volume

**Alternative to**

- [Monitor Object](./monitor-object.md) — Message-passing vs. shared-state locking
- [Active Object](./active-object.md) — An actor addresses untyped messages to a mailbox and adds supervision and distribution
- [Thread Pool](./thread-pool.md) — Simpler and cheaper for stateless, data-parallel work
- [Future / Promise](./future-promise.md) — Simpler for one-shot async results with no state to guard

**Specializes**

- [Thread Confinement](./thread-confinement.md) — An actor is confinement made concrete — one thread owns the state, messages are the only way in

**Prevents**

- [Deadlock](../../hazards/deadlock.md) — Removes lock-ordering deadlocks: no shared locks to take. A cycle of request-reply waits can still stall actors, so put a timeout on every ask

**Exposed to**

- [Unbounded Queue](../../hazards/unbounded-queue.md) — An unbounded mailbox is an unbounded queue; bound the ones fed by outside input

**Demonstrated by**

- [Online Chess](../../designs/online-chess.md) — a chess game is a textbook actor — private in-memory state mutated by a serial mailbox of moves, which is why platforms run it on cluster sharding
- [WhatsApp](../../designs/whatsapp.md) — The design gives each socket its own Elixir process, an actor, to carry 4B messages a day

**Implemented by**

- [Compute](../../capabilities/compute.md) — Only Azure sells this ready-made, as durable entities; elsewhere you run an actor framework such as Orleans, Dapr or Akka.

<!-- relationships:end -->
