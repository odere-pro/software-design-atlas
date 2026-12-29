---
title: Materialized View
description: Precomputes a query's result so reads don't recompute it
area: distributed-data
owner: Oleksandr Derechei
tags: [data-modeling, read-optimization]
status: stable
aliases: [matview, projection, rollup table, summary table, precomputed view, read model]
solves: [my dashboard takes thirty seconds to load because it re-runs the same huge aggregation every time, the same expensive join runs on every request even though the underlying rows barely change, reporting queries are hammering the production database and slowing down writes, counting rows on every page view is melting my database, "the data is stored the way we write it, not the way anyone actually queries it"]
asks: [How do I save a slow SQL report's output as its own table and refresh it every few minutes?, What is it called when a database keeps the finished answer of a query on disk and updates it periodically?, "My sales totals take ages to add up, so can I work them out once and keep the answer?", Should a stored GROUP BY over 200 million orders use incremental or full refresh when slightly old totals are acceptable?]
---

# Materialized View

Precomputes an expensive query's result once and stores it as its own durable structure. Every read is then a cheap lookup, not a live recomputation from source data.

## What it is
<!--meta block=description-->

Some queries, such as sales by region, are costly to compute and read far more often than their data changes. A materialized view stores the query's result as its own table or index and refreshes it on a schedule, on demand or on change. Reads become cheap lookups of a ready answer. The price is staleness, and something must own the refresh.

## Explained
<!--meta block=explain-->

Reads fetch the stored answer instead of redoing a join or sum, and a refresh keeps that answer current. Choose it over the live query when three things hold. Computing the answer is the main cost, the source changes far less often than readers ask, and a slightly old answer is fine. Do not use it when every read must show the latest write.

- **Staleness.** The view is only as fresh as its last refresh. Tell consumers its age and pick an interval the business accepts.
- **Silent drift.** Incremental refresh can diverge from the source. Compare with a full recompute now and then, and keep a rebuild path.
- **Refresh falls behind.** A refresh longer than its interval never catches up. Alert on duration against the interval.

**Example.** A dashboard shows sales by region, and the live query over 200 million orders takes 40 s. With 50 views a minute, that is 2,000 s of query work each minute, about 33 cores busy on the primary, one per query. You store the result in a 6-row table refreshed every 5 minutes. The refresh costs 40 s per 5 minutes, about 8 s of work a minute, and each view reads 6 rows in milliseconds. The cost is that sales can be up to 5 min 40 s old, interval plus refresh. If the data grows until the refresh takes 6 minutes, it never catches up, which is why you alert when duration nears the interval.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the expensive join or aggregate get computed? On the refresh path at steps 2 and 3, never on the read at step 4, which is a lookup. A full refresh runs the query once per refresh, not once per read. An incremental refresh applies only the changed rows."
flowchart LR
    App["Write path"]
    subgraph SoT["Source of truth"]
        Src[("Source tables")]
    end
    Refresh["Refresh process"]
    MV[("Materialized view — computed")]
    Reader["Read path"]
    App -->|"1 insert / update rows"| Src
    Src -->|"2 change events or scheduled scan"| Refresh
    Refresh -->|"3 recompute or apply the delta"| MV
    Reader -->|"4 look up the shaped result"| MV
```

## Variations
<!--meta block=variations-->

- **Database-native materialized view** — Postgres, Oracle, and others support it as a first-class object. Who keeps it fresh depends on the engine. Postgres gives a refresh command, not a freshness guarantee, so you schedule `REFRESH MATERIALIZED VIEW` and track the lag yourself. Oracle's `ON COMMIT` views and SQL Server's indexed views maintain themselves as the sources change.
- **Full or incremental refresh** — Recompute the whole view from scratch each time. This is simple and correct, but expensive at scale. Or apply only the delta of changed source rows, which is faster but harder to get right.
- **[Event Sourcing](../../architecture/event-sourcing.md) projection** — The view is built or incrementally updated by folding an event stream. Its source is the event history, not current-state tables, so you can rebuild the view by replaying the events.
- **[Command query responsibility segregation (CQRS)](../../architecture/cqrs.md) read model** — The view is the query side of a write/read split. It is denormalized and shaped for the queries callers actually make.
- **Push or pull refresh** — With push, each change updates the view, inside the write's transaction or through events. With pull, a background job reads source changes and recomputes on an interval.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Reads become cheap** — a direct lookup instead of a live join or aggregation.
- **Decouples the read shape from the write/storage shape**; the view is built for the query.
- **Shields the source-of-truth store from repeated**, expensive analytical queries.
- **Refresh cost is paid once per interval, not once per read**, so it wins only when reads outnumber refreshes.

### Cons
<!--meta polarity=con-->

- **The view can be stale**, lagging the source by up to the refresh interval plus the refresh's own duration, or by the replication delay.
- **Another artifact to build**, store, and keep in sync — extra storage and refresh infrastructure.
- **Incremental refresh logic** is a real source of bugs: partial updates, ordering, replay.
- **Does not replace the source of truth** — you still need somewhere to rebuild the view from.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A query is read far** more often than the rows behind it actually change.
- **The read path needs a shape** — aggregated, joined, denormalized — that is expensive to compute live.
- **Results that are seconds-to-minutes stale are acceptable**, not strict real-time.

### Avoid when
<!--meta polarity=avoid-->

- **Reads must reflect every write** immediately and staleness is not tolerable.
- **The underlying query is already cheap** — precomputing it only adds refresh overhead for no gain.
- **The read shape changes constantly**; a new view per query shape becomes its own maintenance burden.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A 6-row rollup behind a busy dashboard** — The live sales-by-region query over 200 million orders takes 40 s. At 50 views a minute it keeps about 33 cores busy on the primary. Store the result in a 6-row table refreshed every 5 minutes. Each view now reads 6 rows in milliseconds, and the primary pays 40 s per refresh instead of per read. You accept totals up to 5 min 40 s old.

- **A PostgreSQL view refreshed without blocking readers** — PostgreSQL gives you the object and a refresh command, not a freshness guarantee. You own the schedule. Add CONCURRENTLY so readers keep the old rows during the rebuild. That option needs a unique index on the view to reconcile the two versions.

  ```sql
  CREATE MATERIALIZED VIEW sales_by_region AS
    SELECT region, sum(amount) AS total
    FROM orders GROUP BY region;
  -- CONCURRENTLY needs a unique index to match old rows to new ones.
  CREATE UNIQUE INDEX ON sales_by_region (region);
  -- Run from your scheduler; record the time so consumers see the view's age.
  REFRESH MATERIALIZED VIEW CONCURRENTLY sales_by_region;
  ```

- **An incremental view checked against a full rebuild** — You feed the view from a [change-data-capture](change-data-capture.md) stream. Each changed source row then updates the view without a full recompute. Incremental logic drifts through partial updates, ordering and replay. Run a full recompute on a schedule, compare it with the view, and alert on any difference. Keep that rebuild path working, because the source of truth is what you rebuild from.

- **A per-user feed kept current at write time** — A feed recomputed per request gathers every followed account's posts on each open. Maintain each user's feed as a view updated when a post is written, so a read fetches one ready list. Each post now costs one update per follower's feed. This is the read side of [CQRS](../../architecture/cqrs.md). You rebuild the feed from the posts when its shape changes.

### Bad
<!--meta polarity=bad-->

- **A view over a query that is already cheap** — You materialize a lookup the database already answers from an index in milliseconds. Reads get no faster, and you now pay for refresh work, extra storage and a sync job. Leave a cheap query live.
- **A view behind a read that must show the latest write** — A checkout page reads stock levels from a view refreshed every 5 minutes. A customer buys the last unit, and the page keeps offering it until the next refresh, so later orders fail. Read the source wherever every read must reflect every write.
- **A refresh that outgrows its interval** — The data grows until the full refresh takes 6 minutes on a 5-minute schedule. Each run starts before the last one finishes, so the view never catches up and its age keeps climbing. Alert when refresh duration nears the interval. Then lengthen the interval or move to incremental refresh.
- **A new view for every query shape** — Each new report gets its own view, and the read shapes change constantly. You end up running dozens of views, each with its own refresh job and its own staleness to explain. A view pays off for a stable, heavily read shape. A shape that will not settle is cheaper to query live.

## Use cases
<!--meta block=usecases-->

- **Reports that load the store that takes your writes** — Many readers hit the primary store with one heavy aggregate. Precompute it on a schedule, and the analytical load stops competing with transactions, provided the reports tolerate a bounded staleness. It is one fix for a [busy database](../../../hazards/busy-database.md).
- **Rankings and top-k lists read on every request** — A leaderboard or a most-viewed list comes from a costly windowed aggregation. Keep it as a standing rollup table, so each request reads the ranking instead of sorting the raw events again.
- **A page that runs one query per row to assemble itself** — Precompute the joined result, and the follow-up queries disappear. Each page load becomes one lookup, and it shows rows as old as the last refresh. See [N+1 queries](../../../hazards/n-plus-1-query.md).
- **A service that needs another service's data on every request** — Keep a local read copy built from the owner's events. You then stop calling the owner on every request. The copy lags the owner by the event delay, so it suits data that can be slightly old.
- **An event-sourced system that needs current state** — Fold the event stream into a view shaped for the queries callers make. The view is one more subscriber to history, so you rebuild it by replaying events when its shape changes.
- **Time-range charts over raw metrics** — Maintain rollups per interval as samples arrive. A chart over a long range then reads precomputed rollups instead of aggregating every raw sample at query time.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an incrementally refreshed view"
// Materialized view: running totals per customer.
// Reads never touch the orders table or recompute a SUM.
class OrderTotalsView {
  private totals = new Map<string, number>();
  private lastPosition = -1;

  // Called for every committed order event, in stream order — the "refresh" step.
  // A feed can deliver an event twice, so skip a position already applied.
  // With several partitions, keep one lastPosition per partition.
  // If you persist the view, save totals and lastPosition in one transaction.
  apply(event: OrderPlaced): void {
    if (event.position <= this.lastPosition) return;
    const prior = this.totals.get(event.customerId) ?? 0;
    this.totals.set(event.customerId, prior + event.amountCents);
    this.lastPosition = event.position;
  }

  totalFor(customerId: string): number {
    return this.totals.get(customerId) ?? 0;
  }
}

interface OrderPlaced {
  position: number; // rises along one ordered stream, from 0 or higher
  customerId: string;
  amountCents: number;
}

// Full rebuild, e.g. after a schema change or a corrupted view.
// Builds a fresh view, so the corrupted one is discarded, not added to.
// Pass the whole stream, from its first event.
async function rebuild(
  events: AsyncIterable<OrderPlaced>,
): Promise<OrderTotalsView> {
  const fresh = new OrderTotalsView();
  for await (const event of events) fresh.apply(event);
  return fresh;
}
```

## In the wild
<!--meta block=wild-->

- **PostgreSQL** — Materialized views since 9.3 (2013); `REFRESH MATERIALIZED VIEW` reruns the whole query on demand, and nothing schedules it for you {#wild-postgresql}
- **ClickHouse** — Insert-triggered views can store partial totals per insert; background merges combine them and queries compute the final value. Refreshable views (24.10) rerun the query {#wild-clickhouse}
- **Oracle Database** — Snapshots renamed materialized views in 8i (1999). Query rewrite sends matching queries to a view, and fast refresh replays materialized view logs {#wild-oracle}
- **Snowflake** — Dynamic tables, generally available (GA) April 2024; you declare a `TARGET_LAG` freshness goal and Snowflake schedules refreshes, incremental where the query allows {#wild-snowflake}
- **Materialize** — Streaming database, launched 2020; keeps each materialized view current incrementally as source changes arrive, so no refresh job runs {#wild-materialize}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **refresh strategy** — full recompute or incremental delta. Use full recompute while a rebuild is cheap, and incremental when it is not.
- **refresh cadence** — how often the view is recomputed: on a schedule, on demand, or on upstream change events. Staleness can reach interval plus refresh duration, so set the interval no longer than the staleness bound allows, and longer than the refresh takes.
- **refresh concurrency** — whether a refresh blocks readers or runs alongside them. A plain rebuild can take an exclusive lock. A non-blocking mode, such as PostgreSQL's CONCURRENTLY option, keeps the old view readable until the new one is ready.
- **staleness bound** — the maximum lag the read side is allowed to show behind the source. This freshness service-level agreement (SLA) decides how often the view must refresh.

### Signals to watch
<!--meta polarity=signal-->

- **view staleness** — time since the last successful refresh, or the replication lag feeding an incremental view. It says how far behind the source a read can be now.
- **refresh duration** — how long a refresh takes to complete. The duration grows with the data volume, and once it passes the cadence interval the view can no longer keep up.
- **refresh failure rate** — how often a scheduled refresh errors or is skipped. A silently failing refresh leaves the view frozen while reads keep treating it as current
- **view storage size** — bytes the materialized result occupies. This is the standing cost of trading recompute for storage, and it grows with every new view shape.

### Failure modes under load
<!--meta polarity=failure-->

- **refresh falls behind** — runs queue or overlap, depending on engine and scheduler, and staleness grows without bound. Skip a tick while a run is in progress, and alert on skipped runs.
- **refresh locks out readers** — a blocking rebuild takes an exclusive lock, so every read stalls for the whole recompute. This is a read outage on a schedule unless you use a concurrent refresh mode.
- **incremental drift** — a bug in the delta logic leaves the view quietly disagreeing with the source. Examples are a missed change, a wrong ordering or a bad replay. Nothing surfaces the drift until someone reconciles against a full rebuild.
- **stale reads taken as fresh** — callers act on aggregates that lag reality because the view exposes no freshness signal. The data looks authoritative until a decision rests on out-of-date numbers.

### Readiness checklist
<!--meta polarity=check-->

- Decide and document the staleness SLA, and expose a last-refreshed timestamp so reads can tell how current the view is
- Use a non-blocking refresh where the engine offers one, so a rebuild does not lock readers out. In PostgreSQL this mode needs a unique index and is usually slower when many rows change.
- Keep the source of truth and be able to fully rebuild the view from it after corruption or a schema change
- Monitor refresh duration against the cadence and alert when it approaches or exceeds the interval
- Reconcile an incremental view against a full rebuild periodically to catch silent drift

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Performance](../../../themes/performance.md) — Precompute expensive reads {#fluency-performance}
- [Scaling Reads](../../../themes/scaling-reads.md) — Precompute an expensive read as a maintained table {#fluency-scaling-reads}
- [Proximity Search](../../../themes/proximity-search.md) — Resolve fixed geometry once at write time so reads never redo the test {#fluency-proximity-search}
- [Microservices Design](../../../themes/microservices-design.md) — Keep a local read copy of another service's data {#fluency-microservices-design}
- [Event Modeling](../../../themes/event-modeling.md) — The read model built from the event stream {#fluency-event-modeling}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [CQRS](../../architecture/cqrs.md) — The read side is a materialized projection
- [Event Sourcing](../../architecture/event-sourcing.md) — Project events into read views
- [Big Data](../../architecture/big-data.md) — Analytical serving is one of the largest uses of a precomputed view.
- [Retrieval-Augmented Generation](../../ml/rag.md) — A vector index over documents is one of these, rebuilt by an embedding job rather than a query
- [Change Data Capture](./change-data-capture.md) — A change-data-capture stream is one way to keep the view fed as the source changes
- [Event-Carried State Transfer](../../messaging/event-carried-state-transfer.md) — Events carrying full state let a consumer build and refresh the view with no call back.

**Alternative to**

- [Sliding Window](./sliding-window.md) — A standing rollup replaces a hand-kept window when every event is stored anyway.

**Part of**

- [CQRS](../../architecture/cqrs.md) — The read model is a materialized view

**Often confused with**

- [Cache-Aside](../../caching/cache-aside.md) — Precomputed projection vs. lazily-filled cache
- [Index Table](./index-table.md) — Precomputes the result; an index table only precomputes how to find the records

**Prevents**

- [N+1 Query](../../../hazards/n-plus-1-query.md) — Precompute the joined result so the N follow-up queries disappear entirely
- [Extraneous Fetching](../../../hazards/extraneous-fetching.md) — Turns a per-request scan into a lookup, paid for with a bounded staleness
- [Distributed Monolith](../../../hazards/distributed-monolith.md) — A local view lets a service answer without calling the data's owner on each request.
- [Busy Database](../../../hazards/busy-database.md) — Computes the costly shape once on a schedule, so a read becomes a lookup; staleness must be bounded
- [No Caching](../../../hazards/no-caching.md) — Removes repeated recomputation of the same unchanged result

**Demonstrated by**

- [Top-K](../../../designs/top-k.md) — expensive windowed aggregation is precomputed into seven published lists read directly at query time
- [Ad Click Aggregator](../../../designs/ad-click-aggregator.md) — counts computed ahead of the query turn a slow GROUP BY over millions of rows into an instant lookup
- [Metrics & Monitoring](../../../designs/metrics-monitoring.md) — precomputed, maintained rollups are what make heavy time-range aggregations cheap at read time
- [Facebook News Feed](../../../designs/fb-news-feed.md) — a per-user feed is a textbook materialized view — computed from posts, redundant with them, and rebuilt to make reads O(1)
- [Instagram](../../../designs/instagram.md) — the per-user feed is a materialized view kept current by write-time updates instead of recomputed on read
- [Facebook Post Search](../../../designs/fb-post-search.md) — the design keeps a live materialized view of the whole post corpus so search never touches the base data
- [Yelp](../../../designs/yelp.md) — a computed value maintained at write time so the hot read path never recomputes it
- [Tinder](../../../designs/tinder.md) — the precomputed per-user feed is a read model built from source data and refreshed off the hot path
- [Google Docs](../../../designs/google-docs.md) — an expensive-to-recompute read (replaying a long op history) is served from a maintained, refreshed snapshot
- [Online Chess](../../../designs/online-chess.md) — an order-statistics rank index kept beside the durable record — computed from it, disposable, reconcilable — is a materialized view
- [LeetCode](../../../designs/leetcode.md) — an expensive scan-group-sort query is replaced by a precomputed read model maintained on write
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — a projection that commits with its source: each event moves the flow state in the same commit

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Several managed engines refresh these for you.
- [Data & Analytics](../../../capabilities/data-analytics.md) — Cloud analytics services sell this precompute step as scheduled summary tables.

<!-- relationships:end -->
