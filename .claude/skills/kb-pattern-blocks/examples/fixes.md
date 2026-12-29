# Real fixes, each with the fault, the change and the reason

## 1. A sketch that hangs when the backend closes early (`reverse-proxy`, commit 93f1c63)

- **Fault (HIGH).** The `error` handler sat on the request to the backend. When a backend closed its
  socket part-way through a response, Node reported that on the response, so the client hung.
- **Test first.** A backend that sends half a body and closes. The old code failed two of three checks.
- **Change.** Two lines after the pipe:
  `upstreamRes.on('close', () => { if (!upstreamRes.complete) clientRes.destroy() })`.
- **Why it is the smallest.** The old handler stays, because it still covers a backend that is down.

## 2. A setting that does something else (`reverse-proxy`)

- **Fault (MEDIUM).** "Set read just above the backend's slowest normal response." The read timeout
  limits the gap between two reads, not the whole response.
- **Change.** The knob now says "the backend's longest normal pause", and the clause that sent the
  reader to the latency logs is gone, because those logs do not show that gap.
- **Second place.** The checklist said the timeout protects "proxy workers". It now says "connections".

## 3. A cache error that failed the read (`cache-aside`)

- **Fault (HIGH).** The comment said that a cache error counts as a miss. The code let it throw.
- **Test first.** A cache whose `get` and `set` reject: four of eight cases failed.
- **Change.** `.catch(() => null)` on the read and `.catch(() => {})` on both writes. The comment now says
  what the code does.

## 4. A breaker that could not open (`circuit-breaker`)

- **Fault (HIGH).** The usage line made `new Breaker()` for each call, so no failure count survived.
- **Test first.** Ten failing requests reached the dependency ten times; the promise was five.
- **Change.** One named instance outside the handler, with a comment: one for each dependency.

## 5. A fix that changed half of the paragraph (`starvation`, a hazard page)

- **What went wrong.** The writer corrected the first sentence of a list item. The last sentence still
  said the opposite, and the page then had a HIGH fault that the fix made.
- **The rule.** After each edit, read the whole paragraph or item again, from its first word.

## 6. A figure that left out the relay (`async-request-reply`)

- **Fault (HIGH).** The sketch wrote the job and an outbox row in one transaction. The figure drew a
  direct write to the queue before the 202.
- **Change.** The figure now draws the relay from the job store to the queue as step 4, and the queue is
  outside the "durable before the 202" box. One failure mode names the fix.

## 7. A sweep that lost its order (`priority-queue`, loop 1)

- **Fault (HIGH).** `promoteAged` took the oldest job, saw that it was young and sent it to the tail. Each
  pass turned the queue, so a job waited 119 s with a threshold of 60 s.
- **Test first.** One job a second, one pass every 5 s: the longest wait must be the threshold plus one
  pass. The old code failed this case and two more, order and a crash between the two calls.
- **Change.** `receive()` returns a lease with `ack()` and `release()`. A young job is released to its old
  place. An aged job is acknowledged only after the send.
- **Why not a comment.** The old comment named the defect and left it in the code. A reader copies code.

## 8. An example that stopped one step early (`priority-queue`, loop 1)

- **Fault (HIGH).** "Adding 2 workers closes the gap, and then aging bounds the wait." With 12 workers for 12
  arrivals a second, the 1,200 waiting jobs never drain, and aging makes the resets wait.
- **Proof.** A script of 20 lines ran the queue for 40 more minutes: still 1,200.
- **Change.** 12 workers stop the growth, 14 drain the backlog in 10 minutes, and aging bounds the wait only
  while capacity stays above arrivals.

## 9. A claim about a whole job that was true for one stage (`mapreduce`, loop 1)

- **Fault (MEDIUM).** "The job takes 8 times longer." The factor belonged to one reducer.
- **Change.** The example adds the stages: 100 s of reading and 860 s on the hot reducer make 960 s,
  against 200 s with an even split.

## 10. Three faults that the fixes made (loop 1)

- **`mapreduce`, a knob got a start value** (0.95 times the reduce containers), and the checklist kept a
  different rule for the same setting. One setting has one rule.
- **`mapreduce`, "wrong when tasks hold different numbers of values".** The old text said "wrong". The new
  condition says that equal tasks are safe, and they are not when the combiner runs on some of them.
- **`priority-queue`, a signal got a second cause** (short of capacity). In the page's own sketch, an aged
  job leaves the low queue at any capacity, so that cause shows in the high queue.

## 11. Items that a reader cannot follow alone (loop 1, found by the second readers)

| Before | Reason | After |
|---|---|---|
| "On an object store such as S3 every read crosses it." | "it" has no noun in the item | "every read crosses the network" |
| "every fourth claim takes a due recheck" | both terms come from another page | "every fourth job that a worker takes comes from the low class" |
| "not bulk fold-over-everything" | a compound made up on the spot | "not one pass over all the data" |

## 12. A fix that held only for the warm case (`service-discovery`, loop 3)

- **Fault (MEDIUM).** With the registry down, every call asked it again. The first fix set the next refresh
  time also after a failure, and its case passed: 20 calls made one query.
- **What it missed.** The case started with a full list. With an empty list, or with every instance failed,
  the caller went past the refresh time: 50 calls made 50 queries. The second readers found it.
- **Change.** A second time, `retryAt`, limits a caller with nobody to call to one query a second. Two more
  cases, a cold start and a fleet that refuses, fail on the first fix and pass now.

## 13. A retry that fits one kind of death (`service-discovery`, loop 3)

- **Fault (MEDIUM).** "Instance 3 crashes. If callers retry on a refused connection, those calls succeed on
  the second try."
- **Proof.** The sketch tries again only on `ECONNREFUSED`. A host that is gone gives a timeout, and the
  sketch does not repeat a timeout, because the work may be done.
- **Change.** The example names both cases: a dead process refuses and the retry saves the call; a dead host
  does not answer and the call fails.
