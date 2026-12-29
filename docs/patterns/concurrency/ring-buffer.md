---
title: Ring Buffer
description: "A fixed array used as a circle, with a write position that chases a read position, so a queue never allocates"
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, throughput, latency]
status: stable
aliases: [circular buffer, circular queue, ring queue, bounded queue, fixed-size queue, circular array queue]
solves: [my queue allocates on every message and the garbage collector pauses show up in tail latency, a burst of input makes my queue grow until memory runs out, I only need the newest N items and old ones should fall away, a producer and consumer exchange data at high rate and locks slow both]
asks: [How do I store a stream of samples in preallocated memory that wraps around and reuses its oldest slots?, What is the data structure where an array's end connects back to its start and two pointers go round?, How can I keep only the last hundred readings in a list that never gets any bigger?, "For a single-producer single-consumer handoff with zero heap allocation, how do I use power-of-two capacity, masked indices and cache-line padding?"]
---

# Ring Buffer

A fixed-size array used as a circular queue. The producer writes at the head, the consumer reads at the tail, and both positions wrap to the start at the end of the array.

## What it is
<!--meta block=description-->

A growing queue allocates and copies, so garbage collection can pause the program, and an unbounded one hides overload. A ring buffer fixes the capacity up front. Two indices chase each other around one array, a write advances the head, a read advances the tail, and nothing moves in memory.

## Explained
<!--meta block=explain-->

A ring buffer is a fixed array used as a queue. A write stores at the head and advances it, and a read takes from the tail and advances it. Head and tail are counters that only grow, and the counter modulo the size gives the slot, so positions wrap. Use a power-of-two size or 64-bit counters, or a counter overflow breaks the slot order. Equal counters mean empty, and a gap of the full size means full. Nothing is allocated or copied after startup, and memory is bounded by the size you chose. When the ring is full you must pick a policy: block the writer, reject the write or overwrite the oldest value. Choose it over a linked or growing queue when allocation or garbage collection shows in your latency tail, or when only the newest items matter. With one producer and one consumer, two atomic indices replace the lock, as in [lock-free](./lock-free.md) code.

- **Capacity guess.** Size it as items arriving in a burst minus items drained in it, plus headroom. Too small drops or stalls.
- **Full needs a policy.** Blocking, rejecting and overwriting each lose something. Choose the policy deliberately.
- **Subtle lock-free code.** Memory ordering must make the slot write visible before the index write. Use a tested library.
- **False sharing.** Head and tail on one cache line make two cores fight over it. Pad them apart.

**Example.** A driver receives packets in bursts of 2,000 at 100,000 a second, so a burst lasts 20 ms. If the consumer drains nothing during the burst, all 2,000 must fit. A ring of 4,096 slots absorbs the burst with 2,096 slots to spare and never allocates. A ring of 1,024 slots overflows in the first burst and loses 976 packets under a reject policy. With 2 KB slots that each hold one packet, doubling to 8,192 slots costs 8 megabytes more, and buys room for longer bursts. You must measure the burst up front, since the size cannot grow later.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a fixed array behave as an endless queue? Steps 2 and 4 wrap with mod N, while head and tail only count up. The ring is full when head - tail = N and empty when head = tail."
flowchart LR
    P["Producer"]
    subgraph RB["Ring buffer, N slots"]
        H[("Head: next write slot")]
        A[("Slots 0 to N-1")]
        T[("Tail: next read slot")]
    end
    C["Consumer"]
    P -->|"1 full? apply policy"| H
    H -->|"2 write slot head mod N, then head + 1"| A
    C -->|"3 empty? wait or return"| T
    T -->|"4 read slot tail mod N, then tail + 1"| A
    A -->|"5 value returned"| C
```

```mermaid caption="What happens when a full ring gets another write? The fourth write fills 4 slots, the fifth meets the full policy, and after a read frees slot 0 the retry reuses it with no allocation."
sequenceDiagram
    participant P as Producer
    participant R as Ring (4 slots)
    participant C as Consumer
    P->>R: write a, b, c, d
    Note over R: slots 0-3 full, next write slot is 0
    P->>R: write e
    Note over P,R: full: block, reject or overwrite oldest
    C->>R: read
    R-->>C: a (slot 0)
    P->>R: write e
    Note over R: e lands in slot 0, reused
```

## Variations
<!--meta block=variations-->

- **Block when full** — The producer waits for a free slot. You get backpressure and lose nothing, and a stuck consumer stalls the producer.
- **Overwrite oldest** — A full ring drops its oldest value to take the new one. It fits logs and sensor samples where fresh data beats complete data. The producer then also moves the tail, which breaks the one-writer-per-index rule, so guard reads and writes with a lock.
- **Reject when full** — The write returns an error and the caller decides. It makes overload visible at the edge.
- **Single producer, single consumer** — It applies when exactly one thread writes and one reads. It is usually the cheapest form once head and tail sit on separate cache lines, and the one most lock-free rings use.
- **Multi-producer** — Writers claim a slot with an atomic counter, write it, then set that slot's ready flag or sequence number. Readers then see only finished slots. The counter is a contention point, and one writer that stalls after claiming holds back every later slot.
- **Power-of-two size** — With N a power of two, `index & (N-1)` replaces the modulo. It is a standard trick for hot rings.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No allocation after startup** — the array is allocated once, so a write is a store and an index bump, with no garbage collection pressure. This holds while slots hold values; a ring of pointers still allocates each item.
- **Bounded memory by construction** — the capacity is a number you chose, so overload cannot grow the heap.
- **Cache friendly** — values sit next to each other in one array, so sequential reads stay in cache.
- **Lock-free for one producer and one consumer** — each index has one writer, so two atomic variables are enough.

### Cons
<!--meta polarity=con-->

- **Capacity is a guess** — too small drops or stalls under a burst, and too large hides lag.
- **Full needs a policy** — blocking, rejecting and overwriting each lose something, so pick the policy on purpose.
- **A lock-free ring is subtle** — the index writes need correct memory ordering, so use a tested library.
- **False sharing slows it** — head and tail sharing a cache line cost speed, so pad them apart.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A producer and a consumer pass data at high rate** and allocation or garbage collection shows in the latency tail.
- **You need a bounded queue with a known memory ceiling**, such as in a driver, an audio path or a logger.
- **Only the newest N items matter**, such as the last 1,000 log lines or the last second of samples.
- **One thread writes and one thread reads**, and you want to hand data over without a lock.

### Avoid when
<!--meta polarity=avoid-->

- **The queue must grow without limit** — a ring has a fixed size, so use an unbounded list and watch its depth.
- **Items vary widely in size** — fixed slots waste space, so store pointers or use a byte-ring with lengths.
- **Many producers and many consumers share it** and you cannot use a tested library — a [mutex](./mutex.md)-guarded queue is easier to get right.
- **Throughput is low** — a plain [producer-consumer](./producer-consumer.md) queue is enough, and simpler.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A packet ring sized from the measured burst** — Bursts of 2,000 packets last 20 ms, so you size the ring at 4,096 slots. A whole burst then fits even if the consumer drains nothing. Slots hold values, so the receive path never allocates.

- **Overwrite the oldest for the last 1,000 log lines** — A ring keeps the last 1,000 lines and drops its oldest line when full. Memory stays fixed however long the process runs, and the newest lines are always there to read. Fresh data beats complete data here, so the oldest line is the right loss. The cost is that a reader who falls behind loses lines it never read.

- **Reject when full, with a power-of-two mask** — With a power-of-two size, index & (size - 1) replaces the modulo on the hot path. A full ring returns false, so the caller sees overload and decides to drop or retry. The sketch is single-threaded; across threads, make head and tail atomic, each with one writer, as in [lock-free](lock-free.md) code.

  ```typescript
  class Ring<T> {
    private buf: (T | undefined)[]; private head = 0; private tail = 0; // next write, next read
    constructor(private size: number) { this.buf = new Array(size); } // power of two
    push(v: T): boolean {
      if (this.head - this.tail === this.size) return false; // full: reject
      this.buf[this.head & (this.size - 1)] = v;
      this.head++; return true; // advance last, once the slot is written
    }
    pop(): T | undefined {
      if (this.tail === this.head) return undefined; // empty
      const i = this.tail & (this.size - 1), v = this.buf[i];
      this.buf[i] = undefined; // the ring keeps no reference to it
      this.tail++; return v; // advance last: push may now reuse the slot
    }
  }
  ```

- **Block when full so a logger loses nothing** — A logger must not lose a line, so you choose block-when-full. A producer that finds the ring full waits for a free slot. The producer slows to the consumer's pace, which is [backpressure](backpressure.md). A stuck consumer stalls the producer with it. Pick this only where a stalled producer costs less than a lost item; otherwise reject when full.

### Bad
<!--meta polarity=bad-->

- **A ring smaller than one burst** — You size the packet ring at 1,024 slots, and a burst brings 2,000 packets in 20 ms. Under a reject policy the first burst loses 976 packets, and the ring cannot grow later. Measure the burst before you size it.
- **Head and tail on one cache line** — You declare the two indices side by side, so they share a cache line. The producer and consumer write them from different cores, and the cores fight over that line on every operation. Pad the indices onto separate cache lines.
- **Overwrite the oldest in a lock-free one-writer ring** — You add overwrite-oldest to a one-producer, one-consumer ring that has no lock. The producer now advances the tail as well as the head, so the tail has two writers. A read and an overwrite can then race on the same slot and index. A compare-and-swap on the tail alone does not stop the producer from writing a slot during a read. Guard reads and writes with a lock once you overwrite.
- **A ring of pointers to avoid garbage collection** — You move a queue to a ring to remove allocation from the latency tail. But each slot holds a pointer to a fresh object. The array is allocated once, yet every item still allocates, so the garbage collection pressure stays. Store the values in the slots, or reuse the objects the slots point to.

## Use cases
<!--meta block=usecases-->

- **A driver passing bytes to a reader** — A device driver hands bytes from the receive path to a reader at high rate. Linux kfifo gives it a fixed first-in, first-out ring with a known memory ceiling and no allocation on the hot path.
- **An audio path between producer and playback** — Playback cannot afford a pause. A ring allocated at startup keeps allocation and garbage collection out of the path between the sample producer and the consumer.
- **The last second of sensor samples** — Only the newest samples matter, so a full ring overwrites the oldest one. Memory stays fixed as samples keep arriving, and a reader always sees the latest second.
- **Stages of a low-latency trading pipeline** — Latency matters more than anything else. The Disruptor library from LMAX (a financial exchange) passes events between stages on a pre-allocated ring, so nothing allocates per event.
- **Batching I/O between an application and the kernel** — An application issues many I/O requests and wants fewer system calls. Linux io_uring shares a submission ring and a completion ring with the kernel, so many requests and results cross per call.
- **A slow consumer that must not grow the heap** — An [unbounded queue](../../hazards/unbounded-queue.md) would grow until memory runs out. A ring that rejects when full turns the overload into an error the caller sees and acts on.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a single-producer, single-consumer ring with power-of-two masking"
type Ring struct {
	buf        []int
	mask       uint64        // len(buf)-1; len must be a power of two
	head, tail atomic.Uint64 // head: producer only; tail: consumer only; pad onto separate cache lines in production
}

func NewRing(n int) *Ring { // n must be a power of two
	return &Ring{buf: make([]int, n), mask: uint64(n - 1)}
}
// Put is called by one goroutine only. It returns false when the ring is full.
func (r *Ring) Put(v int) bool {
	h := r.head.Load()
	// counters run free: h-t == len means full, h == t means empty
	if h-r.tail.Load() == uint64(len(r.buf)) {
		return false // full: reject policy
	}
	r.buf[h&r.mask] = v // write the slot first...
	r.head.Store(h + 1) // ...then publish it; Go atomics are sequentially consistent, so the slot write is visible first
	return true
}

// Get is called by one goroutine only. It returns false when the ring is empty.
func (r *Ring) Get() (int, bool) {
	t := r.tail.Load()
	if t == r.head.Load() {
		return 0, false
	}
	v := r.buf[t&r.mask]
	r.tail.Store(t + 1) // free the slot for the producer
	return v, true
}
```

## In the wild
<!--meta block=wild-->

- **LMAX Disruptor** — Java library, open source since 2011; producers claim sequence numbers on a pre-allocated ring of entries, so nothing allocates per event. {#wild-lmax-disruptor}
- **Linux kfifo** — Kernel API; a fixed-size circular first-in, first-out queue that needs no lock with one reader and one writer, used by drivers. {#wild-linux-kfifo}
- **Linux io_uring** — Since kernel 5.1 (2019); application and kernel share a submission and a completion ring, so many requests cross per system call. {#wild-linux-io-uring}
- **Data Plane Development Kit (DPDK) rte_ring** — A fixed-size lockless ring with single- or multi-producer and consumer modes; the memory pool allocator uses it. {#wild-dpdk-rte-ring}
- **Boost.Lockfree spsc_queue** — C++, in Boost since 1.53 (2013); a wait-free single-producer, single-consumer queue built as a ring buffer. {#wild-boost-lockfree-spsc-queue}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../themes/streaming.md) — Hold the queue between a producer and a consumer in a fixed circular array. {#fluency-streaming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Lock-Free](./lock-free.md) — One producer and one consumer let the two indices be atomics with no lock
- [Backpressure](./backpressure.md) — The full-ring policy of blocking or rejecting is where backpressure is applied

**Alternative to**

- [Mutex](./mutex.md) — A mutex-guarded queue is easier to get right when many producers and consumers share it
- [Channels](./channels.md) — A buffered channel is a bounded queue with block-when-full built in

**Specializes**

- [Producer-Consumer](./producer-consumer.md) — A fixed circular array is the bounded queue between producer and consumer

**Prevents**

- [Unbounded Queue](../../hazards/unbounded-queue.md) — A fixed capacity rules out unbounded growth, at the cost of a policy for a full ring

<!-- relationships:end -->
