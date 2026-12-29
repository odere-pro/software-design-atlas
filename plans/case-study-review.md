# Case-study review

**Status: done, 2026-11-10, against main at `2bfa3e0`.** 40 of the 41 design case studies were
reviewed in three lanes and scored; `persona-identification` (v1) was compared with v2 and is
recommended for retirement. No page was edited. The fix plan is
[case-study-fix-spec.md](case-study-fix-spec.md); the data behind every number here is
[case-study-review-baseline.json](case-study-review-baseline.json).

## The answer in short

**The case studies explain their problem well and are written to their contract. They are not
yet recipes.** Three things stand between them and that:

1. **Accuracy.** Design accuracy is the weakest contracted score: a mean of 2.8 of 5, with 16
   pages at 2. 29 of 40 pages carry at least one confirmed serious fault — 4 critical and 36
   high. Most are not wrong ideas; they are **blocks that contradict each other**, sizing built
   on a wrong input, or a mechanism that does not deliver what a requirement promises.
2. **The recipe is missing by contract.** No page states what the system costs to run at its
   stated load. No page says how many people it takes to build or run. Nine pages name no
   product at all, and most leave the main store as an abstract box. Only one page shows the
   design growing from a first version to the final one. The page contract has no block for
   any of this and forbids product names in two blocks.
3. **The English is correct but dense.** Lane C raised 381 language findings. Almost none
   stops a careful reader, so the score sits at 4 on 39 pages, but the same three habits are on
   every page: sentences of 40 to 100 words in sizing and deep dives, one example retold in
   four or five blocks, and idioms a non-native reader has to decode.

The four critical findings, each re-read by the judge against the page:

- **gopuff** — the hold is written in the transaction that confirms the order; after two hours
  the sweeper returns the unit to sale without touching the order, so one unit can sell twice.
- **file-system** — a move holds only the two parent locks, which do not freeze the ancestors
  the cycle check walks; two opposite moves both pass and leave a loop detached from the root.
- **online-auction** — the end-time guard runs when a queued bid is judged, not when it
  arrived, and the page sizes consumers below the final-minute peak, so bids acknowledged
  before the close are rejected after it.
- **persona-identification-v2** — the email hash is keyed per region and "erasure destroys"
  that key; destroying it breaks duplicate detection for everyone in the region, keeping it
  leaves a hash that re-identifies the erased person.

## How the review was run

- **Three lanes per page.** Lane A (Opus): requirements, design accuracy, requirement trace,
  every sizing sum recomputed. Lane B (Opus): simplicity, evolution, tools, cost, build and
  maintain. Lane C (Sonnet): problem clarity and English. Fable 5.2 orchestrated and judged.
- **One rubric**, frozen after a six-page pilot, with a 1–5 scale tied to findings:
  5 clean · 4 only medium or low findings · 3 one high · 2 two high or one critical · 1 absent
  or wrong at the core.
- **Quote or drop.** Every finding carries a verbatim quote; a script checked each one against
  the page text. All 1,120 quotes matched (1,096 on scored pages, 24 on sentinel reruns).
- **Refute pass.** A second Opus agent, blind to the reviewer's fix and scores, tried to break
  each of the 225 findings the lanes filed as critical or high. It could lower the severity
  when the fault was real but would not mislead a builder.
- **Judge.** Rejected findings were dropped, duplicates across lanes merged, scores recomputed.
  The judge re-read all 4 critical findings and 7 of the 36 high ones against the page; all 11
  hold.

What happened to the 225 serious findings: **40 stand as critical or high**, 91 were confirmed
but lowered to medium, 53 are plausible (they rest on a reading the page allows two ways, or
on an outside fact with no source), 22 were rejected, 13 were duplicates, and the rest were
lowered to low.

## Scorecard

Dimensions: **U** problem is easy to understand · **L** English · **R** requirements ·
**D** design accuracy · **P** every requirement lands on a component · **S** simplicity ·
**E** evolution · **T** modern tools · **C** cost to run · **M** build and maintain ·
**K** recipe (the mean of D, P, S, E, T, C, M, never more than one above D).

**As contracted** is the mean of U, L, R, D, P, S — what today's contract asks for.
**As recipe** is the mean of all eleven. C, H, M, L are counts of accepted findings. `na` on
cost marks an in-process design with nothing to run.

**Foundational**

| Page | U | L | R | D | P | S | E | T | C | M | K | As contracted | As recipe | C | H | M | L |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| bitly | 4 | 4 | 4 | 2 | 4 | 3 | 3 | 2 | 1 | 3 | 2.6 | 3.5 | 3 | 0 | 1 | 23 | 4 |
| design-distributed-cache | 4 | 4 | 3 | 3 | 3 | 4 | 3 | 3 | 2 | 3 | 3 | 3.5 | 3.2 | 0 | 2 | 19 | 5 |
| distributed-rate-limiter | 4 | 4 | 4 | 3 | 4 | 4 | 2 | 3 | 2 | 2 | 2.9 | 3.8 | 3.2 | 0 | 1 | 20 | 6 |
| top-k | 4 | 4 | 4 | 3 | 4 | 5 | 4 | 3 | 2 | 3 | 3.4 | 4 | 3.6 | 0 | 1 | 18 | 4 |
| web-crawler | 4 | 4 | 4 | 3 | 4 | 4 | 3 | 3 | 2 | 3 | 3.1 | 3.8 | 3.4 | 0 | 0 | 21 | 5 |
| metrics-monitoring | 4 | 4 | 4 | 3 | 3 | 4 | 2 | 3 | 2 | 3 | 2.9 | 3.7 | 3.2 | 0 | 2 | 26 | 3 |
| parking-lot | 4 | 4 | 3 | 4 | 4 | 4 | 3 | 2 | na | 2 | 3.2 | 3.8 | 3.3 | 0 | 0 | 17 | 6 |
| elevator | 4 | 4 | 4 | 3 | 4 | 5 | 3 | 1 | na | 2 | 3 | 4 | 3.3 | 0 | 0 | 15 | 4 |
| connect-four | 4 | 4 | 4 | 4 | 4 | 4 | 3 | 1 | na | 2 | 3 | 4 | 3.3 | 0 | 0 | 10 | 6 |
| amazon-locker | 4 | 4 | 4 | 3 | 3 | 4 | 3 | 1 | na | 2 | 2.7 | 3.7 | 3.1 | 0 | 1 | 13 | 6 |
| design-rate-limiter | 4 | 4 | 4 | 4 | 4 | 4 | 3 | 2 | na | 2 | 3.2 | 4 | 3.4 | 0 | 0 | 17 | 6 |
| file-system | 4 | 4 | 4 | 2 | 4 | 4 | 3 | 1 | na | 2 | 2.7 | 3.7 | 3.1 | 1 | 0 | 15 | 8 |
| logging-service | 4 | 4 | 4 | 2 | 4 | 4 | 3 | 3 | na | 3 | 3 | 3.7 | 3.4 | 0 | 1 | 19 | 4 |

**Intermediate**

| Page | U | L | R | D | P | S | E | T | C | M | K | As contracted | As recipe | C | H | M | L |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ad-click-aggregator | 4 | 4 | 4 | 2 | 4 | 4 | 3 | 3 | 2 | 3 | 3 | 3.7 | 3.3 | 0 | 1 | 21 | 5 |
| fb-news-feed | 4 | 4 | 4 | 4 | 4 | 4 | 3 | 2 | 2 | 2 | 3 | 4 | 3.3 | 0 | 0 | 21 | 6 |
| instagram | 4 | 4 | 4 | 2 | 4 | 4 | 2 | 3 | 2 | 2 | 2.7 | 3.7 | 3.1 | 0 | 1 | 25 | 5 |
| fb-post-search | 4 | 4 | 4 | 3 | 3 | 4 | 2 | 3 | 2 | 3 | 2.9 | 3.7 | 3.2 | 0 | 1 | 21 | 4 |
| google-news | 4 | 4 | 4 | 3 | 4 | 4 | 2 | 2 | 2 | 2 | 2.7 | 3.8 | 3.1 | 0 | 1 | 19 | 2 |
| yelp | 4 | 4 | 4 | 3 | 4 | 4 | 3 | 3 | 2 | 2 | 3 | 3.8 | 3.3 | 0 | 1 | 14 | 8 |
| gopuff | 4 | 4 | 3 | 2 | 4 | 4 | 3 | 1 | 2 | 3 | 2.7 | 3.5 | 3 | 1 | 0 | 20 | 3 |
| strava | 4 | 4 | 3 | 3 | 4 | 4 | 2 | 3 | 2 | 2 | 2.9 | 3.7 | 3.1 | 0 | 0 | 23 | 3 |
| whatsapp | 4 | 4 | 4 | 3 | 4 | 4 | 2 | 3 | 2 | 2 | 2.9 | 3.8 | 3.2 | 0 | 1 | 20 | 3 |
| fb-live-comments | 4 | 4 | 4 | 2 | 3 | 3 | 2 | 3 | 2 | 2 | 2.4 | 3.3 | 2.9 | 0 | 3 | 25 | 3 |
| dropbox | 5 | 4 | 3 | 4 | 4 | 4 | 2 | 3 | 2 | 2 | 3 | 4 | 3.3 | 0 | 0 | 21 | 4 |
| camelcamelcamel | 4 | 4 | 4 | 2 | 2 | 4 | 3 | 3 | 2 | 2 | 2.6 | 3.3 | 3 | 0 | 3 | 16 | 5 |
| inventory-management | 5 | 4 | 4 | 3 | 4 | 4 | 3 | 1 | na | 2 | 2.8 | 4 | 3.3 | 0 | 1 | 14 | 3 |
| bookmyshow | 5 | 4 | 4 | 3 | 4 | 4 | 3 | 1 | na | 3 | 3 | 4 | 3.4 | 0 | 0 | 20 | 4 |

**Advanced**

| Page | U | L | R | D | P | S | E | T | C | M | K | As contracted | As recipe | C | H | M | L |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| uber | 4 | 4 | 4 | 3 | 4 | 4 | 2 | 3 | 2 | 3 | 3 | 3.8 | 3.3 | 0 | 1 | 18 | 6 |
| tinder | 4 | 4 | 4 | 2 | 4 | 4 | 2 | 3 | 2 | 2 | 2.7 | 3.7 | 3.1 | 0 | 1 | 19 | 4 |
| google-docs | 4 | 4 | 4 | 3 | 4 | 4 | 2 | 3 | 1 | 3 | 2.9 | 3.8 | 3.2 | 0 | 1 | 21 | 5 |
| online-chess | 4 | 4 | 4 | 2 | 4 | 4 | 2 | 3 | 1 | 2 | 2.6 | 3.7 | 3 | 0 | 1 | 19 | 5 |
| leetcode | 4 | 4 | 4 | 4 | 4 | 4 | 3 | 3 | 2 | 3 | 3.3 | 4 | 3.5 | 0 | 0 | 18 | 4 |
| youtube | 4 | 4 | 4 | 3 | 4 | 4 | 3 | 1 | 2 | 3 | 2.9 | 3.8 | 3.2 | 0 | 0 | 20 | 4 |
| chatgpt | 4 | 4 | 4 | 2 | 3 | 4 | 3 | 3 | 2 | 2 | 2.7 | 3.5 | 3.1 | 0 | 2 | 23 | 3 |
| ticketmaster | 4 | 4 | 4 | 2 | 4 | 4 | 3 | 3 | 1 | 2 | 2.7 | 3.7 | 3.1 | 0 | 1 | 20 | 6 |
| online-auction | 4 | 4 | 4 | 2 | 4 | 4 | 2 | 3 | 2 | 3 | 2.9 | 3.7 | 3.2 | 1 | 1 | 17 | 5 |
| robinhood | 4 | 4 | 4 | 2 | 4 | 4 | 2 | 2 | 2 | 2 | 2.6 | 3.7 | 3 | 0 | 1 | 22 | 2 |
| payment-system | 4 | 3 | 3 | 3 | 4 | 4 | 2 | 2 | 1 | 2 | 2.6 | 3.5 | 2.8 | 0 | 1 | 21 | 4 |
| job-scheduler | 4 | 4 | 4 | 2 | 4 | 4 | 2 | 4 | 2 | 3 | 3 | 3.7 | 3.3 | 0 | 3 | 17 | 5 |
| persona-identification-v2 | 4 | 4 | 4 | 2 | 4 | 4 | 3 | 4 | 2 | 3 | 3 | 3.7 | 3.4 | 1 | 1 | 35 | 7 |
| persona-identification | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – |

**All 40 reviewed pages, mean** — U 4.1 · L 4.0 · R 3.9 · D 2.8 · P 3.8 · S 4.0 · E 2.6 · T 2.5 · C 1.8 · M 2.4 · K 2.9

**How to read it.** The scale saturates at 4: a page with two medium findings and a page with
twenty both score 4. So U, L, R, P and S barely separate pages; use the finding counts and the
per-page lists below to rank the work. D does separate pages, and so do E, T, C and M.

`persona-identification` (v1) has no row of scores: it was not run through the lanes.
See "The two persona pages".

## What repeats across pages

### Accuracy

- **Blocks disagree.** The commonest serious fault. The entities say one thing and a deep dive
  another (whatsapp ordering, design-distributed-cache eviction); the diagram and the prose
  name a component differently (bitly's "Read replica" that the text calls a standby); the
  interface and a deep dive disagree on who does the work (ticketmaster's confirm call).
- **Sizing inputs.** Lane A recomputed every figure and found 36 wrong sums or inputs on 26
  pages. The sum is usually right and the input wrong: a write counted once that the design
  makes three times (payment-system), a daily average used where a peak is needed (whatsapp,
  yelp), a rate applied to the wrong subject (yelp's read ratio applied to users).
- **Requirements with no mechanism.** Lane A listed 105 across the 40 pages; 8 stand as high
  after the refute pass. The usual ones: an availability or "tolerates any failure" NFR with no
  failure path designed, a retention period with no deletion job, a delivery promise with no
  record that it was kept.
- **Only 5 pages carry the "Where each requirement lands" trace.** Where it exists (bitly),
  the trace is why P scores well.

### The same technology fact, stated differently

| Constant | Pages | Values stated |
|---|--:|---|
| peak-multiplier | 8 | ad-click-aggregator: 10 peak / mean; bitly: 3 x mean; fb-post-search: 10 x; gopuff: 3 x mean; online-auction: 10 x mean; persona-identification-v2: 2 x; robinhood: 10 x average; youtube: 3 x average |
| relational-primary-writes-per-s | 7 | ad-click-aggregator: 10000 writes/s (sta…; bitly: 100 writes/s; gopuff: 10000 writes/s; online-auction: <15000 writes/s; payment-system: 10000 writes/s; persona-identification-v2: 100 writes/s; top-k: 10000 writes/s |
| connections-per-host | 5 | fb-live-comments: 100000 concurrent co…; google-docs: 20000 WebSocket con…; google-news: tens of thousands connections; online-chess: tens of thousands idle sockets …; whatsapp: 1000000-2000000 live connecti… |
| log-partition-throughput | 2 | ad-click-aggregator: 1 MB/s or 1000 records/s per Kinesis s…; payment-system: 5000-10000 messages/s |
| cache-node-ops-per-s | 2 | design-distributed-cache: 20000 req/s; google-news: 100000 req/s |

The one that matters most: **what one relational primary can write.** bitly says a primary
"is untroubled below ~100 writes/s" and persona-identification-v2 that it "stays comfortable
to ~100 writes/s"; gopuff, top-k, payment-system and ad-click-aggregator put the same node at
about 10,000 writes/s, the figure the sizing skill itself fixes. One is a comfort line and the
other a ceiling, but the pages use both to decide the same thing — whether one primary is
enough — and never say which they mean.

### Simplicity

Lane B named 86 components that no stated requirement or figure forces, on 37 pages. After the
refute pass most are medium: the component is defensible, but the page argues it with a number
that does not force it (bitly's shared cache against 34k IOPS under a 100k ceiling;
fb-news-feed's replicated cache argued from a 500 requests/s hot key). The fix is usually to
give the real number or to move the component to a later growth step, not to delete it.

### The recipe gaps

- **Cost (C):** 5 pages at 1, 26 at 2, none above. No page gives a monthly or yearly figure
  for its stated load.
- **Build and maintain (M):** 23 pages at 2, 17 at 3. Failure modes are well covered; team
  size, build effort and what to watch are not.
- **Tools (T):** 8 pages at 1, 7 at 2, 23 at 3, 2 at 4. Redis and Kafka are named most; the
  main store, the edge and the observability stack are usually abstract boxes. Nine pages name
  no product: amazon-locker, bookmyshow, connect-four, elevator, file-system, gopuff,
  inventory-management, parking-lot, youtube.
- **Evolution (E):** 17 pages at 2, 22 at 3, one at 4 (top-k). Growth is shown inside single
  deep dives, never as one path from a first version to the final design.

### Structure

- Pages with a "Where each requirement lands" trace (as Lane A read it): **5 of 40**.
- Tradeoffs headings: "What it buys / gives up" on 36 pages, "Strengths / Risks" on 4.
- Page size in characters (CLI text): largest persona-identification-v2 104749, youtube 46459, gopuff 45953; median 21281; smallest robinhood 18828.

### English

- Sentences over 35 words, counted by Lane C: **537** across 40 pages, a mean of 13 a page. Most: persona-identification-v2 45, bitly 28, google-docs 24, distributed-rate-limiter 21, online-chess 21, gopuff 19. Fewest: online-auction 6, fb-news-feed 5, parking-lot 2.
- The five longest sentences found: persona-identification-v2 (deepdives, 93 words); metrics-monitoring (architecture, 85 words); google-news (deepdives, 77 words); chatgpt (deepdives, 72 words); job-scheduler (deepdives, 69 words).
- The three habits Lane C found on every page: long stacked sentences in sizing and deep
  dives; one example retold in explain, examples, use cases, tradeoffs and a deep dive; idioms
  and clever phrasing ("a hash away", "belt to the braces", "a constant with extra steps").
- Problem clarity is the strong point: U is 4 or 5 on every page, and every Lane C reviewer
  could state the problem in one sentence after the first screen.

## The two persona pages

`persona-identification` (111k characters) and `persona-identification-v2` (101k) describe the
same system; every other page is 15k to 37k. One Opus agent compared them block by block:

- **Verdict: retire v1, keep v2 under the plain `persona-identification` id, cut it to about
  40k characters.** v2 is a rewrite from another angle, not a superset; about 85% of the
  mechanisms are shared and neither page's prose names the other.
- v2 is the better recipe: it states its load honestly ("Fewer than 75 person-flows arrive a
  day, and the design is sized for 10,000"), has 14 tables against 16 and no separate outbox.
- Both pages work every number at about 133 times the stated load. Nothing at that load forces
  the coordination cache, the separate config service, autoscaling, the three worker pools,
  batching, admission control or provider-weight routing.
- Retiring v1 costs 5 re-pointed links and one README row.

## Serious findings, page by page

Critical and high findings that stand, findings that are plausible at that level, and findings
confirmed as real but lowered to medium. The full list, with quotes, is in the baseline file.

### bitly — as contracted 3.5, as recipe 3

- **HIGH · D · deepdives** — With an asynchronous standby and no tail recovery, unreplicated rows are lost for good, not briefly missing; sizing-li-25 and tradeoffs-con-5 say 'lost', and NFR-3 says a dropped redirect is not harmless. A lost custom alias can also be re-claimed by another creator, pointing an issued short URL at a stranger's destination. *Fix:* Make dive 5 agree with sizing-li-25: state the rows are lost, name the window, say how the old primary's tail is recovered, and say whether a lost custom alias may be re-issued.
- **MEDIUM (confirmed) · D · tradeoffs** — The interface block says the opposite: with max-age=300 the edge and browser answer repeat clicks, and 'a 301 differs by never coming back, not by absorbing the traffic'. Two blocks give a builder opposite sizing rules for the re…
- **MEDIUM (confirmed) · D · sizing** — By the page's own numbers the store can: sustained peak 17k reads/s x at most 2 disk reads (index miss) = 34k IOPS, below the ~100k IOPS ceiling dive 2 states, and dive 3 calls the 17k cold start survivable. The cache's stated re…
- **MEDIUM (confirmed) · D · architecture** — The architecture and dive 5 diagrams both label this node 'Read replica · replication', which tells a builder to route reads to it; sizing-li-25 and this element say it is for promotion only. Diagram and prose disagree on the com…
- **MEDIUM (confirmed) · D · deepdives** — Dive 6 keeps a single writable primary, so every INSERT already crosses the WAN; the counter is touched about 20 times an hour per sizing-li-12. Regional counter ranges remove no measurable contention, yet they shrink the 2^41 pe…
- **MEDIUM (confirmed) · S · examples** — The page's own numbers do not force a shared cache tier: sizing-li-9 says the origin must survive 17k/s with a cold cache anyway, 17k x 2 random reads = 34k IOPS is well under the ~100k IOPS dive 2 cites, and the 600k/s burst is …
- **MEDIUM (confirmed) · S · deepdives** — A scan probes distinct random codes, so a negative entry is almost never hit again; it neither stops the store read for the next probe nor pays for itself, and a scanner can fill the 2.5 GB hot set with negative entries and evict…

Also 17 other medium and 4 low findings, 1 plausible, 1 rejected. Requirements with no mechanism: Availability 99.99%; Durability of created links (implied by 'followed….

### design-distributed-cache — as contracted 3.5, as recipe 3.2

- **HIGH · D · entities** — Entities, architecture-li-3, the node pseudocode (move_to_front, evict(tail.prev)) and sizing-li-14's 'two list pointers' all build exact LRU; dive 3 and sizing-li-27 reject exact LRU as a hot-path lock and choose sampled LRU that keeps no global order. The blocks contradict on what gets built. *Fix:* Make entities, architecture, the pseudocode and the per-entry overhead describe the chosen sampled LRU (per-entry access stamp, no shared list), or present the list explicitly as the single-node base…
- **HIGH · P · requirements** — No block gives a mechanism for NFR-4 (rolling restarts, promote-before-restart, warm-up, staggered refill). Sizing-li-25 rejects durability across restarts and tradeoffs-con-3 says a restarted node comes back empty; a full-cluster or rolling restart is never addressed, and no deep dive is labelled for it. *Fix:* Add the mechanism that meets NFR-4 (for example restart one node at a time after promoting its replica, with a refill-rate bound) and trace it, or drop the NFR.
- **MEDIUM (confirmed) · D · architecture** — The diagram draws Owner -->/miss/ Origin, i.e. the cache node reads through to the source of truth, while the caption and the rest of the page (cache-aside, caller refills, set-if-absent single-flight) say the caller refills. Dia…

Also 18 other medium and 5 low findings, 1 plausible. Requirements with no mechanism: Restart safety: a restart must not empty the whol…; Availability: highly available; Hot keys must not saturate the owning node.

### distributed-rate-limiter — as contracted 3.8, as recipe 3.2

- **HIGH · D · sizing** — The interface says the gateway calls the check once per matching rule (per-user, per-IP, per-endpoint). With three rules, 1M req/s x 3 = 3M checks/s, so the shard count (10-20) and the per-request round trips are both understated by up to 3x. *Fix:* Make sizing count checks as requests times rules matched per request, or have one script evaluate all of a client's rules in one call, and resize shards and latency to match.
- **MEDIUM (confirmed) · D · tradeoffs** — Deep dive 5 and usecases-item-4 give each region its own Redis cluster and count per region; nothing replicates or reconciles counts between regions. Independent counts never converge, so a client spread over N regions gets up to…

Also 19 other medium and 6 low findings. Requirements with no mechanism: FR-2 configurable rules looked up per request; NFR-2 eventual consistency, small drift; FR-3 header 'when the window resets'.

### top-k — as contracted 4, as recipe 3.6

- **HIGH · D · deepdives** — NFR-2 says a view shows up in the ranking within one minute. The diagram's edge reads 'bulk hourly writes', and this sentence updates the window tables only when each hour completes, so a view can take up to 60 minutes to appear, 60x over budget. Deep dive 2 instead implies flushes about every minute (a ~30s watermark 'inside t… *Fix:* State one flush interval under one minute for the store writes. Make the diagram edge, deep dive 2 and deep dive 3 all use it, and keep hourly rows only as a rollup grain.
- **MEDIUM (confirmed) · D · deepdives** — The 5-10 shard count comes from one write per batch: 700k/s / (7-14x) = 50k-100k writes/s / 10k per node = 5-10 shards. With four tables per video that becomes 200k-400k writes/s, or 20-40 shards, so the sizing input is off by 4x.
- **MEDIUM (confirmed) · P · deepdives** — NFR-2 (one-minute freshness) has no deep dive, and the path from a view to the cache has no time budget. Neither the flush interval nor the precompute cadence is given, so nobody can check that flush, then scatter-gather, then ca…

Also 16 other medium and 4 low findings, 2 plausible, 2 rejected. Requirements with no mechanism: Freshness: a view shows in the ranking within one…; Sliding last-hour window (presented as the design….

### web-crawler — as contracted 3.8, as recipe 3.4

- **MEDIUM (confirmed) · D · sizing** — The fetcher downloads only HTML (http_get(url); non-text media out of scope), so transfer is about 30 KB, 67x less than 2 MB. At 30 KB one 200 Gbps machine moves 25e9/3e4 = 833k pages/s, so bandwidth never binds and the 8-machine…
- **MEDIUM (confirmed) · D · deepdives** — The interface writes the URL row only in the fetch stage (db.record after http_get), and the parse loop shows no URL check. A URL linked from many pages before its first fetch is not yet in the DB, so it is enqueued and fetched m…
- **MEDIUM (confirmed) · D · architecture** — The interface and deep dive 2 rest politeness on a Redis store (SET NX claims, sliding-window counters), but neither the board, its prose nor the entities list it; the entities still name the Domain row's last-crawl timestamp, wh…
- **MEDIUM (confirmed) · S · sizing** — Inline resources (images, video) are out of scope, so the fetcher downloads HTML only; the 2 MB input is about 65x the page's own 30 KB figure. At 30 KB, 200 Gbps / 8 / 30 KB is about 830k pages/s, so bandwidth never binds and th…

Also 17 other medium and 5 low findings, 2 plausible. Requirements with no mechanism: A failure anywhere resumes (Metadata DB, Redis, f…; Never overload a site's servers (shared hosts); Politeness claim store on the board.

### metrics-monitoring — as contracted 3.7, as recipe 3.2

- **HIGH · D · architecture** — The interface says rules are evaluated every minute, and deep dive 2 says polling meets the NFR only while poll interval + ingest lag + query time < 60 s. With a 60 s interval that is 60 + 10 s agent report interval + Kafka lag + query > 60 s in the worst case, so the default path cannot meet NFR-3; usecases and tradeoffs then … *Fix:* Pick a poll interval that leaves a stated budget for agent batching, queue lag and query time, and make architecture, interface, usecases and tradeoffs state the same worst-case alert latency against…
- **HIGH · P · deepdives** — NFR-4 requires reliable alert evaluation and expects late/out-of-order data, but no block gives a mechanism: no evaluator failover or redundant evaluators deduplicated by the notifier, no Kafka replication factor, no notification retry, no out-of-order window or evaluation offset for late points. *Fix:* Add the mechanisms behind NFR-4: how the evaluator survives a crash without missed or doubled pages, how the queue and store replicate, and how late points are accepted and how rules wait for them.
- **MEDIUM (confirmed) · D · usecases** — The diagram has the alert evaluator querying the time-series database directly, and tradeoffs-pro-2 admits alert queries share the read store with dashboards. A cache only removes repeated windows; novel incident queries still sc…

Also 25 other medium and 3 low findings, 1 plausible, 1 rejected. Requirements with no mechanism: Alert evaluation must stay reliable (NFR-4); Late/out-of-order data is expected (NFR-4); Alert latency under a minute (NFR-3), default path.

### parking-lot — as contracted 3.8, as recipe 3.3

No confirmed serious finding.

Also 17 other medium and 6 low findings, 1 plausible. Requirements with no mechanism: NFR-4 multi-floor slots in without a rewrite.

### elevator — as contracted 4, as recipe 3.3

- **MEDIUM (confirmed) · D · deepdives** — Once assigned, the up call is itself a stop ahead, and deep dive 2 says hasRequestsAhead steers the car toward any stop, so it keeps climbing and serves the call without reversing. The gap (repeated in tradeoffs-con-2, explain-li…
- **MEDIUM (confirmed) · D · explain** — The car sweeps 5, 7, 8, then down to 3, passing 6 going down, so a down call at 6 is a direction-correct pickup served on the return leg, as early as any sweep can. The rider who truly waits a full pass presses up at 6.

Also 13 other medium and 4 low findings, 1 plausible, 1 rejected. Requirements with no mechanism: FR-5 same-floor request is a no-op.

### connect-four — as contracted 4, as recipe 3.3

- **MEDIUM (confirmed) · R · requirements** — A draw is a game that is over with no winner, and FR-3 requires one. Taken literally, NFR-1 forbids the draw state. It most likely means 'won with no winner', which the page later admits stays writable.

Also 9 other medium and 6 low findings. Requirements with no mechanism: Legal states only (no won-with-no-winner).

### amazon-locker — as contracted 3.7, as recipe 3.1

- **HIGH · P · requirements** — NFR-1 has no mechanism in architecture or the deep-dive pseudocode. depositPackage scans and marks with no lock, so two concurrent deposits can take one door. randomCode() has no uniqueness check and no stated length. The gaps are only admitted in tradeoffs-con-5, con-6 and examples-bad-4. *Fix:* Either add the guard to the design (a lock or a stated single-threaded kiosk, a collision check, a code length) or downgrade NFR-1 to what the base design actually guarantees.
- **MEDIUM (confirmed) · D · examples** — FR-1, NFR-2 ("the base design never upgrades a medium into a free large door") and the interface require exact-size matching, yet examples-bad-1 calls exact-size matching BAD, examples-good-4 calls the fallback GOOD, and explain-…
- **MEDIUM (confirmed) · D · tradeoffs** — In the pickup pseudocode a repeated code does more than strand the first parcel. tokens[code] now points at the second door, so the first customer, holding the same code, opens the second customer's door and takes their parcel. T…
- **MEDIUM (confirmed) · P · deepdives** — No in-scope operation ever calls markFree or removes an expired token, so every uncollected parcel takes a door out of service for good, and each later sweep reopens doors staff already emptied. The requirements' out-of-scope lis…

Also 10 other medium and 6 low findings. Requirements with no mechanism: NFR-1 one compartment holds one package under con…; NFR-1 only the right code opens it; FR-3 / FR-4 package removed by staff, door back i….

### design-rate-limiter — as contracted 4, as recipe 3.4

- **MEDIUM (confirmed) · D · deepdives** — Removing under the bucket's lock alone does not close the race: a thread that already fetched the bucket from the map waits on its lock, then spends tokens on the removed bucket while a fresh full one is created. Only the dead fl…
- **MEDIUM (confirmed) · P · requirements** — NFR-3 and FR-3 apply to every algorithm, but only Token Bucket's retry and remaining math is given. Sliding Window Log, the second in-scope algorithm, has no allow logic, no remaining rule and no retry rule (oldest timestamp + wi…

Also 15 other medium and 6 low findings. Requirements with no mechanism: Honest retry for Sliding Window Log; Sliding Window Log as a supported algorithm; Default policy contents.

### file-system — as contracted 3.7, as recipe 3.1

- **CRITICAL · D · deepdives** — Holding only the source and destination parent locks does not freeze the ancestors the cycle check walks. T1 moves /p/a into /q/b/x (locks /p, /q/b/x); T2 moves /q/b into /p/a/y (locks /q, /p/a/y). Lock sets are disjoint, both checks pass, and a and b become each other's descendants, detached from root. Explain-li-3 and usecase… *Fix:* State that cross-folder moves need a tree-wide move lock (as Linux's rename mutex does) or locks on every ancestor of the destination; correct explain-li-3 and usecases-item-5 to match.

Also 15 other medium and 8 low findings, 1 rejected. Requirements with no mechanism: NFR-3 explicit errors for every failure.

### logging-service — as contracted 3.7, as recipe 3.4

- **HIGH · D · requirements** — The lock lives in Destination, not in Sink (diagram, deep dive 3, Destination.write). Two destinations sharing one sink object still hold two different locks, so their writes to that sink can interleave; the advice does not deliver the NFR. *Fix:* Either move the lock into the Sink (or a shared lock passed to both destinations), or tell the reader to share one Destination; make deep dive 3 say which object owns the lock for a shared stream.
- **MEDIUM (confirmed) · D · tradeoffs** — The interface block's pseudocode already has Logger.close() 'closes every sink', while tradeoffs-con-5 and examples-bad-4 say no close() exists; the class diagram's Sink has only write(), so Logger.close() has nothing to call. Th…
- **MEDIUM (confirmed) · D · deepdives** — FR-3 sends every record to every destination in list order, so every thread whose record passes the file threshold takes the file lock too. If the file comes before the console, thread B waits on the slow file before reaching the…
- **MEDIUM (confirmed) · P · deepdives** — NFR-1 requires no interleaving even when two destinations share one stream (for example console text and console JSON on stdout). No block shows a lock at the sink or stream level, so that half of NFR-1 has no mechanism.

Also 16 other medium and 4 low findings. Requirements with no mechanism: NFR-1: no interleaving when two destinations shar…; NFR-4: per-thread order.

### ad-click-aggregator — as contracted 3.7, as recipe 3.3

- **HIGH · D · deepdives** — The suffix is random, so one user's clicks land on several sub-partitions. Summing each sub-partition's unique_users counts that user more than once. Dive 5 itself says a distinct count does not add. The SUM is correct for clicks only. *Fix:* Say the SUM recombination holds for clicks only, and that unique_users for a salted ad needs a mergeable sketch merged across suffixes.
- **MEDIUM (confirmed) · D · entities** — AdMetric and the metrics API report unique_users, and dive 1's SQL counts DISTINCT user_id, but the Click entity carries no user identifier and dive 4 rejects logging user_id. No block says what unique_users is computed from.
- **MEDIUM (confirmed) · D · deepdives** — The checkpoint is what records the stream offsets and open-window state. Without it a restarted job starts from the latest offset, losing in-flight clicks until the daily recount, or replays from an earlier offset. With the SUM u…
- **MEDIUM (confirmed) · M · deepdives** — Without checkpoints a restarted job has no consistent offset and window state; replaying the retained stream into the additive 'upserts with a SUM' of deep dive 2 adds counts twice, so an outage double-counts or loses partial win…

Also 18 other medium and 5 low findings, 1 plausible, 1 rejected. Requirements with no mechanism: unique_users metric served by the metrics API (FR…; Advertiser metrics query endpoint (FR-2); Freshness (NFR-4).

### fb-news-feed — as contracted 4, as recipe 3.3

- **MEDIUM (confirmed) · D · deepdives** — 500 req/s on one key is well within one key-value partition or one cache node (tens of thousands of ops/s or more), so the stated input does not force cache replication. At 2B users a viral post plausibly draws 10^5 to 10^6 reads…
- **MEDIUM (confirmed) · P · architecture** — Workers must look up each author's followers, the Feed Service must look up a reader's flagged follows, and PUT /follow must write somewhere, yet neither the prose nor the diagram has a Follow store or Follow service. FR-2 has no…

Also 19 other medium and 6 low findings, 1 plausible. Requirements with no mechanism: FR-2 follow another user; FR-4 page indefinitely; NFR-1 availability over consistency; NFR-3 latency under 500 ms for deep pages.

### instagram — as contracted 3.7, as recipe 3.1

- **HIGH · D · deepdives** — The live merge reads each celebrity's recent posts from the Posts DB, partitioned by user id. A 200M-follower account followed by ~40% of 500M DAU draws ~0.4 x 150k = 60k reads/s on one partition key, far past DynamoDB's per-partition read ceiling (a few thousand reads/s); the hydration cache only covers lookups by post id. *Fix:* Cache each celebrity's recent-post list (or replicate it to many keys) and have the merge read that cache, and state the per-partition read limit it avoids.
- **MEDIUM (confirmed) · D · interface** — The deep-dive read sketch pages with zrevrange(start, start + limit - 1), a rank offset; when a new post is added at the top every rank shifts and the next page repeats an item. Only a score-bounded read (ZREVRANGEBYSCORE / ZRANG…
- **MEDIUM (confirmed) · D · deepdives** — The sketch reads every post from one key, hmget("post:meta", ids). One hash lives in one Redis Cluster slot, so every hydration at 150k feed req/s hits one node, and a TTL on that key expires all posts at once (per-field TTL need…

Also 23 other medium and 5 low findings. Requirements with no mechanism: NFR-1 post in feeds within ~2 minutes, never go d…; FR-2 follow a user (its effect on the feed); NFR-3 media renders instantly for old posts.

### fb-post-search — as contracted 3.7, as recipe 3.2

- **HIGH · P · tradeoffs** — NFR-3 requires every post discoverable, including old and unpopular ones. The cold tier only receives whole rarely-searched keywords; the ids trimmed off a capped common-keyword entry go nowhere, so those posts are unfindable. Deep dive 5 calls the split 'exactly' what NFR-3 allows. *Fix:* Either spill trimmed ids of capped entries to the cold tier so NFR-3 holds, or weaken NFR-3 to match the cap and say which posts become unreachable.
- **MEDIUM (confirmed) · D · deepdives** — 3.6 PB is 3.65e12 posts x 1 KB of post metadata, which never lives in Redis. The in-memory index holds postings: 3.65e12 posts x 10-1,000 keywords x 2 indexes x ~8 B is about 0.6-58 EB, never computed. Capping index entries does …
- **MEDIUM (confirmed) · D · deepdives** — The architecture diagram has one node 'Search cache / CDN edge' reached only from the Search service on a 'hit' edge, behind the gateway. A CDN edge serves before the gateway and Search service; the diagram and the prose place it…

Also 19 other medium and 4 low findings, 2 plausible. Requirements with no mechanism: Completeness: every post discoverable; Availability: search path stays up; Freshness within 1 minute.

### google-news — as contracted 3.8, as recipe 3.1

- **HIGH · D · deepdives** — deepdives-li-5 makes the member the article id, with the body in a separate hash, precisely so an edit replaces rather than duplicates. With metadata as the member, an edited article becomes a second member and shows twice, breaking FR-2's no-duplicates. *Fix:* Keep one member scheme across both dives; if categories filter in memory, say how tags are read (id plus a tag field in the hash, or a member that never changes).
- **MEDIUM (confirmed) · D · architecture** — deepdives-li-5 scores each member by the article's numeric sequence id, assigned at ingestion, so the set orders by ingest time, not publish time. A niche article polled hours late gets a new high id and lands at the top of the f…
- **MEDIUM (confirmed) · P · deepdives** — requirements-nfr-3 promises any published article reaches feeds within about 30 minutes; niche publishers polled every few hours, and scraped sites with no stated cadence, cannot meet it. tradeoffs-con-4 admits minutes-to-hours l…

Also 17 other medium and 2 low findings, 3 plausible, 1 rejected. Requirements with no mechanism: NFR-3 freshness within ~30 minutes, for niche and…; FR-2 infinite scroll past the cached ~2,000 artic…; FR-3 click-through via tracking redirect; NFR-2 200 ms at the Feed Service tier during the ….

### yelp — as contracted 3.8, as recipe 3.3

- **HIGH · D · sizing** — The 1000:1 read:write ratio is applied to users (100M users / 1000 = 100k reviews), then reversed, so reads = 100M/day = one read per daily user. A user doing 5-10 searches and views gives 500M-1B reads/day = 5.8k-11.6k/s average, and no peak factor is applied, so the input is likely off by 5x or more. *Fix:* State reads per daily user and a peak multiplier, work out reads/s from users, and work out writes from reads with the ratio; recheck the 'one primary plus replica' verdict against the new figure.
- **MEDIUM (confirmed) · D · architecture** — The board and its caption draw the search index and CDC pipeline as the read path, while the prose, sizing ('a separate search engine is optional') and deep dive 3 choose one Postgres as the design. The diagram shows the design t…

Also 13 other medium and 8 low findings, 1 plausible, 1 rejected. Requirements with no mechanism: NFR-2 highly available.

### gopuff — as contracted 3.5, as recipe 3

- **CRITICAL · D · deepdives** — The hold is written in the same transaction that confirms the order (201), so every held unit belongs to a confirmed order; after 2 hours the sweeper returns it to available without touching the order or its order_items, so it can sell to a second customer while the first order still points at it, breaking NFR-2. *Fix:* Say what the sweeper does to the owning order (cancel it in the same transaction), guard the Reserved to Picked transition on state and order_id, or move the hold to a pre-confirm checkout step.
- **HIGH · D · deepdives · plausible** — Keys are (cell, keyword, page), about 30 per cell (sizing-li-15), so one sale on a DC serving ~30 cells deletes ~900 keys; at 116 orders/s that is ~104k deletes/s over a 600k-key cache, a mean entry life of ~6 s, not 60 s. The 80% hit ratio and replica count ignore this. *Fix:* Count keys per sale and the invalidation rate in sizing; invalidate only on a sold-out transition or by a per-cell version, and recompute the hit ratio with invalidation included.
- **MEDIUM (confirmed) · D · sizing** — entities-li-2 and the dive-1 SQL make an Inventory row one physical unit (LIMIT $qty claims qty rows), so rows = DCs x lines x units on hand; at ~20 units per line that is 10k x 3k x 20 = 600M rows, ~60 GB, 20x the figure. sizing…
- **MEDIUM (confirmed) · D · deepdives** — Sizing's closing paragraph says exhausting the retry budget means customers are refused stock that exists; and because every claimant's LIMIT $qty subquery selects the same first available rows, aborts happen with units left. The…
- **MEDIUM (confirmed) · S · sizing** — 4k/s ÷ 2k/s per node = 2 replicas fleet-wide, but 'two or three per region' × 10 regions = 20–30 replicas. The peak figure, 12k ÷ 2k = 6 replicas, is also fleet-wide. Separately, 1.2M requests over 600k keys is 2 per key per wind…

Also 17 other medium and 3 low findings, 2 plausible, 3 rejected. Requirements with no mechanism: Burst tolerance: browsing sheds before ordering; Strong consistency after a hold expires; Place an order whose in-range DCs fall under two ….

### strava — as contracted 3.7, as recipe 3.1

- **MEDIUM (confirmed) · D · architecture** — Deep dive 3 has the athlete's phone send its location every 2-5 s so the server can persist and serve it; that upload also touches the server mid-activity, and the diagram has no athlete-to-service live edge, while the prose says…
- **MEDIUM (confirmed) · D · interface** — The interface dedupes on the timestamp, examples-good-3 and its code dedupe on activity id plus point sequence number (p.seq), and the Route entity holds only (lat, lon, ts) with no seq. A builder cannot tell which idempotency ke…
- **MEDIUM (confirmed) · S · architecture** — No FR asks friends to watch an activity live: FR-2 is the athlete's own screen and FR-3 covers completed activities, and deep dive 3 calls live watching 'The extension'. Yet the L1 board draws a Friend's phone polling every 2-5 s…

Also 20 other medium and 3 low findings, 2 plausible. Requirements with no mechanism: A dropped recording is not acceptable (server sid….

### whatsapp — as contracted 3.8, as recipe 3.2

- **HIGH · D · entities** — The entities give every chat a strict total order through an atomic counter, yet deep dive 5, tradeoffs-con-1 and examples-bad-3 say strict order is refused and clients sort by server-receipt timestamp with clock-skew misordering. The counter already gives per-chat order for free. *Fix:* Pick one ordering rule across entities, explain, deep dive 5, tradeoffs and examples: sort by the per-chat sequence number and drop the skew caveat, or say why timestamps win despite the counter.
- **MEDIUM (confirmed) · D · deepdives** — Socket state only says whether a user is online now. Last seen is the time of the last disconnect, which disappears with the socket, so it must be written somewhere, at least once per disconnect; working out it without persisting…
- **MEDIUM (confirmed) · R · entities** — Multi-device sync, per-chat ordering and presence/last-seen drive the Clients table, per-client Inbox, deep dives 2, 5 and 6, yet no FR or NFR asks for any of them, so these components are forced by no requirement.

Also 18 other medium and 3 low findings, 3 plausible. Requirements with no mechanism: NFR-5 tolerate any single component failure; NFR-4 frugal storage; FR-3 30-day offline retention; NFR-1 delivery under 500 ms.

### fb-live-comments — as contracted 3.3, as recipe 2.9

- **HIGH · D · sizing** — Co-location puts one video's viewers on one server, so its egress is viewers x comment rate: 50k x 100/s = 5M msg/s x 300 B = 1.5 GB/s (12 Gbps); at the 100k / 500/s flip, 50M msg/s = 15 GB/s. For hot videos messages per second, not connections, is the per-server wall, and it is never sized. *Fix:* Size per-server message rate and egress bandwidth next to the connection ceiling, and state the per-video rate at which viewers must spread over several servers or flip to CDN.
- **HIGH · D · examples** — The interface emits `event: comment`, but the sketch listens with `stream.onmessage`, which fires only for unnamed `message` events, so it renders nothing. It also opens `/videos/${videoId}/comments` while the interface defines `GET /comments/:liveVideoId/stream`. *Fix:* Use addEventListener('comment', ...) or drop the event name in the interface, and use the interface's stream path in the sketch.
- **HIGH · P · sizing** — NFR-3 asks for thousands of comments per second on one video. The page tells the reader to check the per-key limit but never does. A DynamoDB partition takes about 1,000 small writes/s, and a monotonic sort key defeats split-for-heat. No key schema or write-sharding mechanism appears. *Fix:* State the comment table's partition and sort key, run the per-key check against NFR-3, and add write sharding (for example liveVideoId plus a bucket suffix) if it fails.
- **MEDIUM (confirmed) · D · deepdives** — If pub/sub drops one comment and later ones arrive, the client has already seen the latest id, so the heartbeat triggers nothing and the dropped comment is never recovered. The claim that this recovers dropped comments holds only…
- **MEDIUM (confirmed) · D · examples** — The explain block and this example call push for small streams the wrong choice, but architecture holds an SSE connection for every viewer of every stream below the CDN threshold. There is no polling tier for small streams and no…
- **MEDIUM (confirmed) · D · deepdives** — Reconnect replay depends on a shared recent-comments cache, but the architecture diagram and prose show only DynamoDB and Redis pub/sub. The write path is persist then publish, so no component writes or trims this cache.
- **MEDIUM (confirmed) · S · deepdives** — Comments are already persisted in a shared store keyed by video, with ids in creation order, so a cursor range read could serve replay from any server. Sizing calls the store load modest and gives no reconnect read rate, so no fi…
- **MEDIUM (confirmed) · S · examples** — The architecture pushes SSE to every stream below the CDN threshold and the first deep dive rejects polling, yet this example tells the builder not to push to small streams. The page implies a third delivery mode it never builds,…

Also 20 other medium and 3 low findings. Requirements with no mechanism: Thousands of comments/s on one hot video (write s…; Availability favoured over consistency; Per-server fan-out for a hot co-located video.

### dropbox — as contracted 4, as recipe 3.3

- **MEDIUM (confirmed) · D · interface** — POST /files/presigned-url returns a single { presignedUrl }, but deep dive 1 creates a multipart upload, returns one presigned URL per part keyed by uploadId + partNumber, refreshes URLs on resume, and calls CompleteMultipartUplo…
- **MEDIUM (confirmed) · P · architecture** — FR-4 real-time sync relies on one persistent WebSocket/SSE per device, and the diagram has the File Service push change events. With many File Service instances, a change written through one instance must reach the instance holdi…

Also 19 other medium and 4 low findings, 2 plausible. Requirements with no mechanism: Sync folder across devices in real time; Availability favoured over consistency; Latency as fast as the network allows (delta sync….

### camelcamelcamel — as contracted 3.3, as recipe 3

- **HIGH · D · deepdives** — A WAL insert record on an append-only table carries only the new row; the old price is not in it. Without the old price the consumer cannot tell a threshold crossing from a repeat reading below the threshold. *Fix:* State that the consumer (or the writer) looks up the previous price, or that the event carries only the new row.
- **HIGH · P · deepdives** — Every later reading below the threshold meets it again, and Kafka delivers at least once, so users get repeat emails. FR-3 says the alert goes 'once', but no state or idempotency key records that an alert was sent. *Fix:* Add alert-sent state to Subscription (or an Alert entity) and say how the consumer dedups redelivered events.
- **HIGH · P · architecture** — Trust-but-verify needs a step that flags suspicious reports, a priority queue to the crawler, a per-reporter trust score and a record of who was alerted for the correction. The diagram sends reports from the gateway straight to Price DB; none of these has a component or entity. *Fix:* Put the check, the verification queue and the trust score on the board and in entities, and say how a correction finds its recipients.
- **MEDIUM (confirmed) · D · deepdives** — The chosen CDC publishes each price insert, and every extension report is an insert, so event volume equals write volume, not change volume. This contradicts sizing's claim that the small change stream keeps alerting affordable; …
- **MEDIUM (confirmed) · D · deepdives** — Entities split the data across two stores, and the diagram draws a separate Primary DB and Price DB; the chosen design puts billions of price rows in the same Postgres as users and subscriptions. The blocks disagree on how many d…
- **MEDIUM (confirmed) · P · requirements** — No deep dive or component keeps the read and alert paths up: no replica, failover, or behaviour when Postgres or Kafka is down, though one Postgres holds everything.

Also 13 other medium and 5 low findings, 2 plausible. Requirements with no mechanism: NFR-1 read and alert paths stay up; FR-3 alert sent once; NFR-2 1M-user extension ingest; trust-but-verify correctness (dive 2).

### inventory-management — as contracted 4, as recipe 3.3

- **HIGH · D · deepdives** — The shown removeStock fires its own alerts once its lock block exits, but inside a transfer the reentrant hold count is still above zero, so listeners run while both warehouse locks are held. No method returns alerts for transfer to collect, and examples-good-1 calls removeStock/addStock directly. *Fix:* Show an internal variant of removeStock/addStock that returns the alerts without firing them, and have both the public methods and transfer fire after the outermost release.
- **MEDIUM (confirmed) · D · explain** — A reader that sums by locking one warehouse at a time can read B (0) before the transfer and A (0) after it, and see 0 in total. Locking both warehouses only protects single-warehouse reads, which tradeoffs-pro-1 itself admits ('…

Also 13 other medium and 3 low findings, 2 plausible, 1 rejected. Requirements with no mechanism: NFR-3 no phantom or double-counted state; NFR-2 no negative inventory.

### bookmyshow — as contracted 4, as recipe 3.4

- **MEDIUM (confirmed) · D · deepdives** — Search is a case-insensitive substring match, which no hash index serves; tradeoffs-pro-3 says search still scans film titles, and architecture says search is an index lookup. The blocks contradict and the deep dive overstates th…
- **MEDIUM (confirmed) · D · deepdives** — Once an expired hold counts as free, a second buyer can book the seat while the stale hold is still in the holds map. Unless confirmHold rejects an expired hold or booking evicts it, the first shopper's late confirm sells the sea…

Also 18 other medium and 4 low findings, 1 plausible. Requirements with no mechanism: NFR-4 dynamic scheduling; FR-3 view the free seats for a screening.

### uber — as contracted 3.8, as recipe 3.3

- **HIGH · D · deepdives** — A per-ride state check does not protect the driver. If a failover drops D1's lock, or D1's lock expires and matcher B locks D1 for ride R2, D1 can accept R1 (still 'requested') and R2 (still 'requested'); both checks pass and D1 holds two rides, breaking NFR-2. examples-bad-4 repeats the claim ('instead of double-booking the dr… *Fix:* Make the accept an atomic conditional update on the driver's availability status (entities already has one), or on the ride's current offered driver, and say which check stops a double booking.
- **MEDIUM (confirmed) · D · deepdives** — The sketch fetches COUNT 10 drivers and each offer waits up to 10 seconds: 10 x 10 s = 100 s, before any queue wait in a surge. That breaks NFR-1's 'within about a minute'; only about 6 sequential offers fit in 60 s.
- **MEDIUM (confirmed) · P · requirements** — No block gives the 'fails' path a mechanism: the workflow has no overall timeout, the Ride entity has no failed or cancelled state (requested, accepted, in_progress, completed only), and nothing tells the rider the match failed o…

Also 16 other medium and 6 low findings, 1 plausible, 1 rejected. Requirements with no mechanism: NFR-1: a request matches or fails within about a …; FR-4: on accept the driver receives pickup and dr…; NFR-2: a driver is never assigned two rides.

### tinder — as contracted 3.7, as recipe 3.1

- **HIGH · D · tradeoffs** — NFR-1 demands the second swiper is always notified once both swipes are durable, strong not eventual. The atomic step runs only in Redis; the Cassandra fallback read is outside it, and the order and consistency level of the Redis and Cassandra writes are unstated, so after a Redis failover two simultaneous swipes can both miss. *Fix:* State the write order (durable Cassandra append before the Redis check) and the consistency levels for the fallback read, or make the Cassandra single-partition step authoritative, so the match guara…
- **MEDIUM (confirmed) · D · examples** — Contradicts deepdive 1 (losing a Redis node risks missing a very recent match) and tradeoffs-con-1 (can miss a very recent match). The page says both that a match can and cannot be lost on Redis node loss.
- **MEDIUM (confirmed) · D · deepdives** — Architecture says the earlier swiper may have swiped weeks ago, so most first swipes are already expired from Redis. The Lua check then finds nothing, every non-match is indistinguishable from a miss, and nearly every swipe needs…
- **MEDIUM (confirmed) · D · interface** — Deepdive 2 has a background job precompute each active user's stack and refresh it when the user moves a meaningful distance, and entities give User a current location. A background job cannot filter by distance or detect a move …

Also 16 other medium and 4 low findings, 2 plausible. Requirements with no mechanism: FR-4 push to the earlier swiper; NFR-1 strong-consistency match under Redis node l….

### google-docs — as contracted 3.8, as recipe 3.2

- **HIGH · D · interface** — The insert and delete messages carry only pos and text/len, no base revision. The server cannot know which already-applied edits the client had seen, so it cannot pick which ops to transform against; the OT in deep dive 1 cannot run on this contract. *Fix:* Add the client's base revision (the last server revision it applied) to every edit message, and say the server transforms against ops after that revision only.
- **MEDIUM (confirmed) · P · requirements** — No block enforces the cap or serves read-only viewers, and they pin to the same single owner. A doc with 10,000 viewers at 300 ops/s needs 3M messages/s from one server; the page bounds editors but not viewers.

Also 20 other medium and 5 low findings, 1 plausible. Requirements with no mechanism: Arrivals past the 100-editor cap join read-only; Remote edit visible in under 100 ms; Documents stay reachable.

### online-chess — as contracted 3.7, as recipe 3

- **HIGH · D · deepdives** — Redis replication is asynchronous. A ZREM that was acknowledged but not yet replicated is lost on failover, so the claimed player reappears in the pool and a second matcher can claim them. That double-booking breaks 'exactly one worker wins', and published matchFound messages are also lost. *Fix:* State that failover can resurrect claimed requests. Add a guard at Game creation, such as a per-player active-game check or a WAIT on the claim, so a resurrected request cannot start a second game.
- **MEDIUM (confirmed) · D · deepdives** — If the server starts A's clock when it sends the opponent's move and stops it when A's reply arrives, A pays the full round trip. That is 400 ms vs 60 ms, or 340 ms/move (13.6 s over 40 moves), not 170 ms. Crediting median_rtt/2 …
- **MEDIUM (confirmed) · D · examples** — An in-datacenter store round trip costs about 1 ms. The chosen design also makes a synchronous 'few-millisecond' durable write per move, which deepdives call easily absorbed. So the hop cannot be what rules out the stateless opti…
- **MEDIUM (confirmed) · P · explain** — NFR-3 says a player's latency must not systematically eat their time, and deepdives say the goal is to erase the geographic penalty. Yet the page's own cap leaves a systematic 100 ms × 40 = 4 s per game (about 2% of a 3-minute cl…

Also 16 other medium and 5 low findings, 2 plausible, 1 rejected. Requirements with no mechanism: NFR-3 fair clock; NFR-1 move under 200 ms end to end; NFR-4 scale: durable move log at 500K games.

### leetcode — as contracted 4, as recipe 3.5

- **MEDIUM (confirmed) · D · sizing** — The fleet the page sizes and builds is ~1,667 cores, which drains the peak in ~60 s; pre-scaling to that size still leaves late submissions ~60 s behind. Only ~20,000 cores meets NFR-2, yet the page never says what size pre-scali…

Also 17 other medium and 4 low findings, 3 plausible. Requirements with no mechanism: Availability favoured; a dropped page is not acce…; Grading results within ~5 seconds, at contest peak.

### youtube — as contracted 3.8, as recipe 3.2

- **MEDIUM (confirmed) · D · architecture** — Object-store event notifications are generally documented as at-least-once, so duplicates occur; sizing repeats that completion is 'told to the pipeline exactly once'. The page makes a retried complete call idempotent but never s…
- **MEDIUM (confirmed) · D · architecture** — Before Playable the row changes constantly: PATCH marks parts, progress moves and the pipeline flips state by writing the store directly, with no cache invalidation. FR-3 and resume read 'back through Metadata cache', so a long T…

Also 18 other medium and 4 low findings, 2 plausible, 1 rejected. Requirements with no mechanism: 99.9% playback availability; A watch counts toward the view total.

### chatgpt — as contracted 3.5, as recipe 3.1

- **HIGH · D · interface** — The streamed endpoint is POST /chats/{chatId}/messages with a JSON body, but the browser EventSource API only issues GET with no body, so its auto-reconnect and Last-Event-ID resend cannot apply to this endpoint. A builder following the page gets a stream that cannot open or resume. *Fix:* Split it: POST creates the message and returns the runId; a separate GET stream endpoint keyed by runId is what EventSource opens and reconnects to. Or state that the client uses fetch-based SSE and …
- **HIGH · P · deepdives** — NFR-4 persists the final assistant message, but no block names who writes it. The diagram has no Worker -> Postgres edge; only the Chat Service touches Postgres, and with the tab closed no Chat instance is reading the stream. If the Chat Service writes on stream end, the refetch finds nothing. *Fix:* State which component writes the final message and Generation status on completion (worker or a stream consumer independent of the client), and add that edge to the diagram.
- **MEDIUM (confirmed) · D · deepdives** — The same deep dive, the diagram (Worker -> Redis Stream, Chat reads stream) and the explain block route tokens worker -> Redis Stream -> any Chat instance. A direct gRPC stream to one Chat Service instance is the pinning the next…
- **MEDIUM (confirmed) · D · deepdives** — Deep dive 2 builds one shared queue drained by competing consumers, where any free worker pulls the next job. That cannot send a turn to a chosen worker, yet deep dive 4 and examples-good-3 rely on routing a chat back to its warm…
- **MEDIUM (confirmed) · P · requirements** — No deep dive covers failure: a GPU worker crashing mid-generation (retry, or mark failed and tell the client), a lost queue message, or Redis Stream or Postgres unavailability. The Generation 'failed' status exists but no mechani…
- **MEDIUM (confirmed) · D · usecases** — Deep dive 1 rejects pub/sub for this exact job because it is fire-and-forget and loses tokens during a reconnect, and replaces it with a Redis Stream. The use case tells a builder to do the rejected thing for the redeploy case.

Also 19 other medium and 3 low findings, 1 rejected. Requirements with no mechanism: ~99.9% availability; Only the final assistant message is persisted; Time to first token under ~500 ms.

### ticketmaster — as contracted 3.7, as recipe 3.1

- **HIGH · D · deepdives** — The interface says POST /bookings/{bookingId}/confirm returns 200 { status: "confirmed" } and itself charges and marks seats sold, with 402 on decline. The deep dive makes confirmation asynchronous: the webhook, not the confirm call, flips ticket and booking. Two blocks contradict on who confirms and when. *Fix:* Make the interface match the webhook flow: confirm returns a pending status (202) and the client polls or is pushed the final state, or state that confirm waits for the webhook result.
- **MEDIUM (confirmed) · D · deepdives** — The diagram routes the gateway straight to the Booking Service and labels Redis only 'lock store'. The waiting queue, the CDN that search and 'the edge' rely on, the event cache as its own store, and the read replicas sizing call…
- **MEDIUM (confirmed) · D · sizing** — The page's own numbers break the 100:1 input: 10M users each loading the map once against at most 60,000 bookings is 10e6 / 6e4 = 167:1; re-polling every 10 s for 10 minutes gives 600M / 60k = 10,000:1. The ratio also cannot yiel…
- **MEDIUM (confirmed) · S · deepdives** — Elasticsearch and its CDC sync are unforced: sizing puts the corpus at 'a few thousand events', the page never gives a search query rate, and popular results are already cached at the CDN. Fuzzy matching is not in FR-2. The secon…

Also 17 other medium and 6 low findings, 1 plausible. Requirements with no mechanism: Search by performer and location; Browse stays up when booking degrades; 10M concurrent users.

### online-auction — as contracted 3.7, as recipe 3.2

- **CRITICAL · D · deepdives** — The guard is `end_date > now()` evaluated when the consumer judges the bid, not when the bid arrived. The page deliberately sizes consumers below the final-minute peak (examples-good-3), so lag is largest exactly at the close: bids acknowledged with 202 before the end are rejected after it. *Fix:* Stamp each bid with its broker or gateway receipt time and compare that stamp, not the consumer's now(), against end_date; state how a close waits for the partition to drain past the end time.
- **HIGH · D · interface** — A rejected bid changes no high, so nothing is pushed. On a tie (B bids $60 after A's $60 already leads), B's bid is rejected because 60 > 60 is false, yet B's screen shows 60, their amount, and B believes they lead. The Bid entity's accepted/rejected status is never exposed. *Fix:* Give the bidder an outcome tied to their bid id (a per-bid status endpoint or a per-user stream event carrying accepted/rejected) instead of inferring it from maxBid; state the tie rule.
- **MEDIUM (confirmed) · D · deepdives** — The interface's bid request is only { "amount": 100 } and the Bid entity lists amount, user, auction, timestamp and status, with no bid id. The idempotency the durability dive relies on has no field in the API or the data design.
- **MEDIUM (confirmed) · D · examples** — Entities put max_bid on Auction and keep Item separate so an item can be relisted; deep dives update `auctions` and shard by auctionId. The explain and examples, including the code's `UPDATE items SET max_bid`, put the high on th…

Also 15 other medium and 5 low findings, 3 plausible. Requirements with no mechanism: FR-2: the bidder learns whether their own bid was…; NFR-3: high bid shown within a beat.

### robinhood — as contracted 3.7, as recipe 3

- **HIGH · D · deepdives** — The index entry is written only in step 3, after the exchange returns. A market order can fill and appear on the trade feed before that write, and in the 'dangerous case' the write never happens, so the lookup misses. No block says what the trade processor does on a miss, so the claim 'no fill is silently lost' (tradeoffs-pro-3… *Fix:* Define the trade processor's behaviour on an index miss (park the fill and retry, or route by the clientOrderId echoed on executions), and make the sweeper drain parked fills.
- **MEDIUM (confirmed) · D · entities** — Deep dive 3 cancels by 'flip to pending_cancel first, then cancel upstream, then confirm', a state the entity's state machine does not have. A builder following the entity cannot implement the cancel saga, and has no state for a …
- **MEDIUM (confirmed) · D · requirements** — tradeoffs-con-2 says a stalled order 'shows pending' until the sweep runs, while the exchange may already hold or have filled it, and fills arrive asynchronously from the trade feed. The status shown is then neither true nor up t…
- **MEDIUM (confirmed) · P · requirements** — No deep dive or budget serves this NFR. The order path writes pending, makes a synchronous paced exchange call, writes the index and updates the row before answering, and the exchange's latency is outside the system's control; on…

Also 19 other medium and 2 low findings, 1 plausible, 1 rejected. Requirements with no mechanism: Price updates and order actions under 200 ms; Users always see true, up-to-date order status; Scale: tens of thousands of orders/s at peak; Cancel an outstanding order.

### payment-system — as contracted 3.5, as recipe 2.8

- **HIGH · D · deepdives** — Encryption at entry runs inside the iframe's own code. If that iframe or the SDK is compromised, attacker script reads the keystrokes before encryption, so the number is exposed. Encryption protects transit and merchant servers, not a compromised collection surface. *Fix:* Drop the claim, or narrow it to what holds: merchant servers and the network path never see plaintext. Name the real defences for the collection page (CSP, subresource integrity, script monitoring).
- **MEDIUM (confirmed) · D · sizing** — The same block says each charge makes three change events (intent create, attempt insert, outcome update), each a committed DB write. 10,000 charges/s x 3 = 30,000 writes/s, 3x the input that the 'edge of one node' verdict rests …
- **MEDIUM (confirmed) · S · deepdives** — Read replicas and a Redis cache are added for reads that 'dominate the workload', but sizing gives no read rate and the requirements give no read latency target, so nothing on the page shows either is needed.

Also 19 other medium and 4 low findings, 1 plausible, 1 rejected. Requirements with no mechanism: NFR-2 who changed what; FR-3 status reaches a final value for every charge.

### job-scheduler — as contracted 3.7, as recipe 3.3

- **HIGH · D · deepdives** — The 2 s loop reads 20k rows / 2 s = 10k rows/s; the 5 min poll reads 3M rows / 300 s = 10k rows/s. Read volume is identical, now as a 600 MB burst, plus 10k/s 'queued' marker writes. The real gain is precision decoupled from query latency, not lower load. *Fix:* Restate the benefit as precision independent of query latency; state that database read volume is unchanged (10k rows/s) and burstier, and size the poll's read and marker-write capacity. Same correct…
- **HIGH · D · deepdives** — Sizing, explain and the diagram all set poll interval = lookahead = 5 min, which breaks this rule. Also, enqueuing 3M messages at 10k/s takes the whole 300 s window, so runs due early in a window are enqueued after their due time unless lookahead exceeds interval plus enqueue time. *Fix:* Pick one pair of numbers, e.g. a lookahead longer than the interval plus the time to enqueue a full window, and use it in sizing, explain, the diagram and examples. State the poller's enqueue rate an…
- **HIGH · D · architecture** — If the next row is written only on completion, a run that dead-letters after retries never writes its successor, so the recurring job stops silently, against NFR-2. A run that outlasts its cadence makes the next one late. The diagram's Scheduler only reads Executions, so who writes the row is unclear. *Fix:* Say which component writes the next execution row, and that it is written when the current run is queued or on any terminal state (Done or Failed), independent of the run's outcome.
- **MEDIUM (confirmed) · P · architecture** — NFR-3 favours availability, yet the poller is the one component whose loss stops every run more than 5 minutes out, and no block says how it is made redundant or how two pollers avoid enqueuing the same row.

Also 16 other medium and 5 low findings, 1 rejected. Requirements with no mechanism: NFR-3 availability over consistency; NFR-2 durability for recurring jobs.

### persona-identification-v2 — as contracted 3.7, as recipe 3.4

- **CRITICAL · D · deepdives** — A per-region key is shared by every person in the region, so destroying it for one erasure breaks the one_open_flow dedup (FR-3) for everyone; not destroying it leaves an enumerable HMAC that re-identifies the erased person, breaking NFR-6. *Fix:* Say what erasure does to email_mac per person (for example the value is nulled or rewritten once the flow closes, since dedup only needs open flows) and keep the regional key alive.
- **HIGH · D · requirements** — flow_state has no held or review state (four in flight, four verdicts, expired), requirements-oos-4 says 'no review state exists here', and the interface has no operator endpoint to release a held flow. A held flow sits in awaiting_screening until its state_due_at expires it. *Fix:* Add the held-for-human state, its deadline and the operator action that resolves it to entities and interface, or drop the human hold from FR-19 and say the flow expires.
- **MEDIUM (confirmed) · D · deepdives** — In PostgreSQL a unique constraint on a partitioned table must include the partition key, so time-partitioning flow_event drops the (flow, seq) primary key that the append-collision and zombie guards rely on. A per-flow predicate …
- **MEDIUM (confirmed) · D · deepdives** — The cursor write has no monotonic or claim-owner guard. A relay whose claim expired, or a send in flight while /events/replay moves delivered_seq back, overwrites the newer cursor: replay is silently cancelled, or the cursor regr…
- **MEDIUM (confirmed) · D · deepdives** — A cache-held lease without a fencing token does not stop a paused leader acting after its lease lapsed, so two sweepers can still run. And rung four covers a cache outage for workers only: with the cache down no scheduler holds a…
- **MEDIUM (confirmed) · P · architecture** — FR-16 requires re-verification when the document expires or is revoked. The trace and entities cover expiry only (doc_expires_on drives reverify_due_at); no callback, vendor feed or event carries a revocation, so the revoked half…
- **MEDIUM (confirmed) · E · sizing** — The scheduler, sweeper included, is tagged additional, yet the architecture lands mandatory FR-12 (finish or alert) and FR-8 (unreachable legs) on the sweeper. A deployment of only the mandatory tier, which NFR-8 calls complete a…

Also 30 other medium and 7 low findings, 5 plausible, 2 rejected. Requirements with no mechanism: Inbound callbacks and outbound webhooks are authe…; Internal services reachable only over a private n…; Blocking list unreachable holds the flow for a hu…; FR-16 re-verify when the document is revoked; FR-19 blocking list holds the flow for a human; NFR-5 every alarm ships with meaning, diagnosis a….

## Limits of this review

- **Six pilot pages were scored under rubric v0.** v1 added calibration examples and lane
  boundaries taken from those pages; it changed no rule. They were not re-run.
- **v1 of the persona page was not lane-reviewed.**
- **Anchors are a block plus a verbatim quote**, not an element fingerprint: prose paragraphs
  print no element id. A later round re-scores by asking whether the quote is still on the page.
- **Product limits and prices** were checked on the web only in the refute pass and only where
  a finding turned on one. 53 findings stay "plausible" for want of a source or a single reading.
- **The scale saturates at 4**, as said above.
- **Run size:** 124 lane agents, 40 refute agents, 1 comparison agent.
