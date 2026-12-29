---
title: Stale Cache
description: "Reads hit the cache while writes hit the store, so the cache serves old data"
area: hazards
owner: Oleksandr Derechei
tags: [caching, data-access]
status: stable
aliases: [cache inconsistency, stale read, stale data, outdated cache, cache invalidation problem]
solves: [users see old data after an update until the entry expires, we write to the database but reads keep serving the previous value, a price change took ten minutes to show up on the site, the cached copy and the source of truth disagree]
asks: [How do I decide how long each kind of cached information is allowed to be wrong before it does harm?, What is the problem called when an in-memory store keeps returning an outdated value that no longer matches the database?, "I changed my profile picture, so why does the website still show me the previous one?", Our single global TTL leaves permissions and prices outdated too long; how should we set expiry per data type?]
---

# Stale Cache

When writes go to the store and reads come from the cache, each write opens a window where the cache serves the old value.

## What it is
<!--meta block=description-->

A stale cache is a cached copy that no longer matches the store, the source of truth, while reads still use it. Each write to the store leaves the copy wrong until the copy is deleted, updated or expired. No error appears, so the first sign is often a user who still sees a value they changed. To confirm, compare the two: only the cached copy is old. If the store is old too, check the write path.

## Explained
<!--meta block=explain-->

Some staleness is the price of caching, not a bug. Reading the store every time costs too much, so ask how long each kind of data can be wrong. That time is its staleness budget. A feed can often lag ten minutes, but a price or a permission usually a minute at most. Write the budget down per kind of data and set each expiry inside it, because one global expiry treats them all alike. Where each wrong value has a cost, as with a price, also delete the key on each write. [Cache-aside](../patterns/caching/cache-aside.md) does this. Where even seconds do harm, read the store at the step that acts on the value, such as the charge at checkout. Each tightening adds load on the store, so tighten only where a wrong value does harm.

**Example.** A product price falls from 20 to 15 at 12:00. The page is read 100 times a second and cached for 10 minutes. Up to 60,000 reads show 20, until 12:10 at the latest, while checkout reads the store and charges 15. Now delete the key right after each price write. If the delete lands 10 ms after the write, about 1 read shows the old price. A delete can also fail. A 60 s expiry then limits the harm to 6,000 reads. The cost is that the cache reloads this price 10 times as often as with the 10 minute expiry.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does a read after a write still return the old value?"
flowchart TB
    A["Write updates the source of truth"] -->|"cache key left untouched"| B["Cache still holds the previous value"]
    B -->|"read path checks cache first"| C["Reads keep hitting the cache"]
    C -->|"until the key is deleted or expires"| D["Old value served — the staleness window"]
```

- Read-cache, write-store asymmetry: reads and writes take different paths. A write to the store does not touch the cached copy unless something deletes or updates it.
- No invalidation on write: the store changes but the cache key stays in place. It serves the old value until its TTL (time to live) runs out. A batch job or another service that writes directly to the store often causes this.
- Long TTLs chosen for hit rate: the longer an entry is allowed to live, the wider the window in which it can be wrong.
- Multiple cache layers: a device, a CDN (content delivery network), each app instance and a [shared cache](../patterns/caching/distributed-cache.md) can all hold a copy. The copy in an app instance is an [in-process cache](../patterns/caching/in-process-cache.md). Each copy expires on its own schedule.
- Read-write race: a reader misses and fetches the old value from the store. A writer then updates the store and deletes the key. The reader stores the old value last, and it stays until its TTL ends.
- Reload from a lagging replica: a deleted key refills from a replica that has not yet applied the write. The old value goes back into the cache.
- No freshness check: nothing compares the cached copy with the store, so a missed delete stays unnoticed until a user reports it.

## What it costs
<!--meta block=cost-->

- **Users act on wrong data.** A stale read looks like a fresh one, so nothing warns the user that the value has already changed.
- **Some wrong values do real harm.** An old price promises the wrong amount. An old permission lets in a user whose access was removed. An old balance can approve a payment that the account cannot cover.
- **Readers see different values.** Two users served by different copies, such as two CDN edges, can see different values at the same moment. That makes the report hard to reproduce.
- **A shorter window is not free.** Deleting on each write and shortening TTLs both lower the hit rate that the cache was there to provide.
- **The first reads after a write are slow.** Invalidating on write makes them miss and pay the full fetch, which hurts most on keys written often.

## How to avoid it
<!--meta block=mitigation-->

Set each expiry inside the staleness budget, because the budget is the longest lag you accept. Where a wrong value within that time does little harm, as in a feed, **accept [eventual consistency](../themes/consistency-and-replication.md)**: the expiry alone is enough. Where each wrong value has a cost, as with a price, also delete the key on each write. The delete makes the usual lag short, and the expiry bounds the worst case. Where even seconds do harm, the step that acts on the value must read the store itself, not a cache or a lagging replica.

**Invalidate on write**, as [cache-aside](../patterns/caching/cache-aside.md) does. Delete the cached key in the code path that writes to the store, after the write commits. The next read then misses and reloads the value. On a busy key many reads miss at once, which can start a [cache stampede](./cache-stampede.md), so let one caller reload it. Prefer a delete to an update in place, because two concurrent writers can update the cache in the wrong order. Keep a **short TTL** as a backstop. A delete can fail, another service can write without it, and a late refill can store the old value again. The TTL caps how long that wrong copy lives.

The delete leaves two refills open: a racing reader and a lagging replica. Against a racing reader, use a [lease](../patterns/distributed/coordination/lease.md) if your cache supports it. The cache gives the reader a token on the miss, the delete cancels the token, and the cache refuses the late refill. Without leases, use a version number on each row. The writer does not delete the key. It replaces the value with a marker that holds only the new version, and readers treat the marker as a miss. Writers and readers both use a [conditional write](../patterns/distributed/coordination/conditional-write.md), which refuses a version older than the one in the cache. Keep the marker for longer than the slowest refill takes.

Against a lagging replica, the writer sets a short-lived flag for the key before the delete. A miss that finds the flag reads the primary. Keep the flag for longer than the replication lag. Or delete the key a second time, after a wait that is longer than the lag. If the lag grows past the time you chose, the old value can return and stays until the TTL ends.

[Write-through](../patterns/caching/write-through.md) updates the cache in the same call as the store, at the cost of write latency. It is still an update in place, so two writers, a late refill or a failed cache write can leave the old value there. Make the cache refuse older versions, which stops the first two, and keep the TTL for the third. [Refresh-ahead](../patterns/caching/refresh-ahead.md) reloads busy keys shortly before they expire, so a short TTL does not make their readers wait. It does not react to writes, so a copy can still be wrong for up to its TTL.

Every other copy needs its own move. Delete the key in the shared cache first, because the other copies refill from it. Then send the delete to every app instance, or give the in-process copies a TTL of a few seconds and wait until it has passed. Purge the [CDN](../patterns/distributed/routing/cdn.md) edges last. You cannot reach a copy on a device, so only its expiry bounds it. When one copy fills from another, their TTLs add up, and the sum must fit the budget.

Measure freshness as well. Compare a sample of cached values with the store, and alert when a copy stays wrong for longer than its budget. If the budget is zero for every read of some data, do not cache it. That is [no caching](./no-caching.md): the staleness goes away, but every read hits the source again.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Delete the price key in the same code path that writes the price** — The next read reloads the new price, as [cache-aside](../patterns/caching/cache-aside.md) does. A failed delete, a racing reader or a lagging replica can still leave the old one, so the key also needs an expiry.

  ```typescript
  async function setPrice(id: string, price: number) {
    await db.update("products", id, { price });
    await cache.del(`price:${id}`); // next read reloads 15, not 20
  }
  ```

- **Write the staleness budget down per kind of data** — A feed keeps a long expiry and a high hit rate. A price or a permission gets a delete on write and a short expiry. You pay the extra source load only where a wrong value does harm.

- **Keep a short expiry behind the delete** — It removes a wrong value that the delete missed. It costs more reloads, so use it only for data with a short budget.

- **Measure freshness so a stale copy raises a signal** — Compare a sample of cached copies with the store. Alert when one stays wrong for longer than its budget. Without that signal, a user reports the wrong value first.

### Bad
<!--meta polarity=bad-->

- **One global expiry for every kind of data** — Set it long and prices stay wrong for minutes. Set it short and the feed loses hit rate and loads the source for no gain.
- **Tighten expiry everywhere after one stale-price complaint** — You lower the hit rate and raise source load across every key. The price problem needed a delete on write.
- **Delete on write with no expiry at all** — One delete fails, or one late refill stores the old value. The copy then stays wrong until the next write, or until someone clears it by hand.
- **Update the server cache and forget the copies past it** — [Write-through](../patterns/caching/write-through.md) updates only the server cache. A [CDN](../patterns/distributed/routing/cdn.md) edge still serves the old page until expiry or purge. A [client-side cache](../patterns/caching/client-side-cache.md) on a device cannot be invalidated centrally, so only its expiry bounds the error.

## Use cases
<!--meta block=usecases-->

- **A user changed something and still sees the old value** — Compare the cached copy with the store before you debug the write path.
- **Prices or permissions served from a cache** — Delete the key on every write and keep a short expiry as a backstop. A short lag remains. Where that lag does harm, read the store at the step that acts: the charge at checkout, or access to sensitive data.
- **A shared cache in front of a fleet of app servers** — Every server that reads a [distributed cache](../patterns/caching/distributed-cache.md) gets the same stale entry. One missed delete shows the old value on all servers at once, so delete in the write path and keep a short expiry.
- **Pages or assets served from CDN edges** — Edge copies outlive the origin's change until expiry or purge. Purge on change for data with a short budget.
- **Writes that bypass the caching layer** — A [read-through](../patterns/caching/read-through.md) entry does not see writes made elsewhere, such as by a batch job or another service. Keep a short expiry on any key those writers touch.
- **A listing of stock that can run out** — The [Gopuff design](../designs/gopuff.md) can list a sold-out item for up to 60 s. That is 10 s on the device, 45 s in the cache and 5 s of replica lag. Checkout reads the store, so it refuses the order.

## In production
<!--meta block=wild-->

- **[Scaling Memcache at Facebook](https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/nishtala)** — 2013; leases refuse a late refill, and a marker sends misses on a just-written key to the primary {#wild-memcache-2013}
- **[Meta Polaris](https://engineering.fb.com/2022/06/08/core-infra/cache-made-consistent/)** — 2022; reports cached values that still disagree with the database after one, five or ten minutes {#wild-polaris-2022}
- **[Cloudflare 1.1.1.1 lookup failures](https://blog.cloudflare.com/1-1-1-1-lookup-failures-on-october-4th-2023/)** — 2023; some resolvers kept an old root zone after reloads failed, and some queries failed once its signatures expired {#wild-cloudflare-1111-2023}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Dual-Write Inconsistency](./dual-write-inconsistency.md) — A cache written beside its store is a dual write
- [Scaling Reads](../themes/scaling-reads.md) — Each cached copy added to scale reads can serve old data
- [No Caching](./no-caching.md) — The opposite trade: drop the cache and staleness goes, but every read hits the source again
- [Caching](../themes/caching.md) — The hazard caching creates; the caching theme sets the expiry and invalidation that bound it

**Mitigated by**

- [Refresh-Ahead](../patterns/caching/refresh-ahead.md) — Reloads a busy key early, so a short TTL does not make its readers wait; the TTL still bounds the stale window
- [Cache-Aside](../patterns/caching/cache-aside.md) — Delete the key on write so the next read reloads; a late refill can still re-cache the old value until the TTL ends
- [Write-Through](../patterns/caching/write-through.md) — Updates this cache with the store on each write; two writers or a failed cache write still need a versioned set and a TTL
- [Lease](../patterns/distributed/coordination/lease.md) — A lease handed out on the miss and revoked by the delete rejects a racing reader's stale refill
- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — A version-checked set refuses an older value from a racing refill or out-of-order writer

**Threatens**

- [CDN](../patterns/distributed/routing/cdn.md) — Edge copies outlive the origin's change until expiry or purge
- [Client-Side Cache](../patterns/caching/client-side-cache.md) — Copies on devices cannot be invalidated centrally
- [Read-Through](../patterns/caching/read-through.md) — A cached entry has no knowledge of writes made elsewhere
- [Distributed Cache](../patterns/caching/distributed-cache.md) — Every instance reads the same stale entry, so the error is fleet-wide
- [Gopuff](../designs/gopuff.md) — A design whose cached listing can show an item for up to 60 s, end to end, after the last unit is claimed.
- [In-Process Cache](../patterns/caching/in-process-cache.md) — Each instance holds its own copy that goes stale alone

<!-- relationships:end -->
