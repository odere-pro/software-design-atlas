---
title: Client-Side Cache
description: "Cache on the user's own device, so repeat requests never leave it"
area: caching
owner: Oleksandr Derechei
tags: [caching, latency]
status: stable
aliases: [browser cache, HTTP cache, on-device cache, local cache, service worker cache, offline cache, localStorage cache]
solves: [users re-download the same images and data on every page load, my app needs to keep working offline and sync when it reconnects, the network round trip is the bottleneck even with a CDN, navigating back to a page someone already visited reloads everything from scratch, people on metered mobile connections burn their data downloading the same files again]
asks: ["How do I make returning visitors reuse the JavaScript files they already have, yet still receive a new release?", What is it called when websites store files on the visitor's phone or laptop to avoid asking the server twice?, Can my website save its pictures on someone's phone so they load faster next time?, "Should we ship content-hashed filenames with immutable, one-year Cache-Control headers and a short-lived HTML document that names them?"]
---

# Client-Side Cache

Stores data directly on the user's device: the browser's HTTP cache, local storage, or an app's on-device store. A repeated read is then answered without any network request at all.

## What it is
<!--meta block=description-->

Every other cache still sits across a network from the user, even a CDN edge milliseconds away. A client-side cache stores data on the user's own device, in the browser's HTTP cache, localStorage or an app's local store. A repeat read makes no network request at all, which also takes that load off the origin server.

## Explained
<!--meta block=explain-->

The device answers a repeat read from its own copy, as long as the copy is inside its lifetime. Layer it in front of a [CDN](../distributed/routing/cdn.md) (servers near the user that hold copies). The device answers repeat reads, and the edge still serves every first visit. It pays most when the round trip is the cost. Static files and offline apps are the clear cases. You give up control: once data lives on the device, you have the least say over when it refreshes.

- **Hard to withdraw a copy.** New content under an unchanged URL with a long lifetime strands users on the old copy; hash the filename.
- **Each device fills its own cache.** Each new visitor downloads everything once, so keep first-visit files small.
- **Storage can vanish.** Treat it as a copy, never the record, and clear private data on logout.

**Example.** Your app serves main.js at 400 kilobytes and sees 10,000 visits a day, 2,000 of them from new devices. With a one-year lifetime and the file name main.3f9a.js, the 8,000 returning visits download nothing, so the day moves 800 megabytes instead of 4 gigabytes. You ship a fix and the file becomes main.7c21.js. Each returning device fetches it once, provided the HTML page that names it is short-lived or revalidated; otherwise devices never learn the new name. Had the file stayed /main.js with that lifetime, the devices behind those 8,000 visits would run the broken copy for up to a year.

## How it works
<!--meta block=structure-->

```mermaid caption="What can the server still change once the bytes are on the device? Nothing until the device makes its next request. That reply can name a new URL, or wipe the cache with Clear-Site-Data."
flowchart LR
    App["App code on the device"]
    subgraph Dev["On the device: the server cannot reach this copy until the next request"]
        Store[("Local store: bytes + max-age + ETag")]
    end
    Edge["CDN edge"]:::ext
    Origin["Origin"]:::ext
    App -->|"1 read: still inside max-age?"| Store
    Store -->|"2 yes, serve locally, nothing leaves the device"| App
    Store -->|"3 expired: conditional GET with the ETag"| Edge
    Edge -->|"4 only if the edge has no fresh copy"| Origin
    Origin -->|"5 reply to the edge"| Edge
    Edge -->|"6 304 Not Modified, or fresh bytes and a new lifetime"| Store
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **HTTP caching** — The browser caches responses automatically, with no application code at all. The server's headers control it: `Cache-Control` / `max-age` for freshness, `ETag` / `Last-Modified` for cheap revalidation.
- **Web storage / IndexedDB** — The app explicitly stashes data in `localStorage`, `sessionStorage`, or IndexedDB, so it controls what stays and when it clears. Use it for API responses and app state.
- **Service-worker offline cache** — A service worker intercepts requests and serves cached responses, enabling true offline use and fine-grained cache strategies (cache-first, network-first, stale-while-revalidate).
- **Native on-device store with sync** — A mobile app keeps data in memory or on local disk and syncs with the server when connectivity returns.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The fastest read a client can get**: served from the device with no network request, though disk or worker startup still cost some time.
- **Offloads the origin** and the network for anything the client already holds.
- **Enables offline use** — the app keeps working when connectivity drops.
- **For static assets**, HTTP caching gets much of this for free, driven only by response headers.

### Cons
<!--meta polarity=con-->

- **The least control over freshness**: once data is on the device, invalidating it is hard and it readily goes stale.
- **Per-device only** — nothing is shared between users, and every client warms its own cache.
- **Storage is limited** and can be evicted or cleared by the browser or OS at any time.
- **A security surface**: sensitive data cached on a device can be read by anyone with access to it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Static assets** — images, scripts, styles — can be reused across page loads instead of re-downloaded.
- **The workload is offline-capable or client-heavy**, and the app must work without a live connection.
- **Non-sensitive per-user data rarely changes** and the network round trip is the dominant cost, even with a CDN.

### Avoid when
<!--meta polarity=avoid-->

- **The data must always** be fresh or consistent across users — the freshness window is hardest to control here.
- **The data is sensitive** and should not rest on a device you do not control.
- **The server must authorize or observe every read**, which a device-served cache bypasses.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Fingerprint static files and keep them a year** — You name the bundle main.3f9a.js and send a one-year max-age, so returning visits download nothing. The HTML page that names the bundle revalidates on every load. A fix ships as a new file name, and each device fetches it once.

  ```typescript
  // A hashed name never changes content: keep it a year.
  function headersFor(path: string): Record<string, string> {
    if (/\.[0-9a-f]{4,}\.(js|css)$/.test(path)) {
      return { "Cache-Control": "public, max-age=31536000" };
    }
    // The HTML names the current hashes, so revalidate it on every load.
    return { "Cache-Control": "no-cache", ETag: etagOf(path) };
  }
  ```

- **Serve the app shell from a service worker** — A service worker answers requests for scripts, styles and the page frame from its cache, cache-first. Data requests go network-first and fall back to the cached copy. Name the cache after the release and replace it when a new worker installs, or the shell never updates. The app still opens offline.

- **Record locally, sync later** — A mobile app writes each new record to its on-device store first, then syncs with the server when connectivity returns. The user keeps working in a dead zone instead of seeing an error. Until the upload lands the phone holds the only copy, so sync on reconnect; the server becomes the record once it does.

### Bad
<!--meta polarity=bad-->

- **A year-long lifetime on a fixed file name** — You serve /main.js with a one-year max-age, then ship a fix under the same name. Returning devices never ask for /main.js again, so they run the broken copy for up to a year. The HTML they do fetch can name a new script URL. It can also carry a Clear-Site-Data "cache" header, which wipes the origin's whole cache.
- **Account details in localStorage** — You cache a user's profile and order history in localStorage and never clear it on logout. On a shared or lost device, anyone who opens the browser can read it. Sensitive data belongs on your servers, behind a check on every read.
- **Prices that must be current, held on the device** — You cache a price list on each client for a day to save round trips. You change a price, and every device keeps showing the old one until its copy expires. Users act on figures you have already withdrawn, and you cannot invalidate them centrally.
- **Device storage treated as the record** — You keep a user's drafts only in IndexedDB and never send them to the server. The browser evicts the storage under disk pressure, or the user clears site data. The drafts are gone, because the cache was the only copy.

## Use cases
<!--meta block=usecases-->

- **A content site heavy with static files** — Images, scripts and styles repeat across every page a visitor opens. With a content hash in each file name, caching them on the device makes each later page load fetch only the HTML.
- **An app used where the signal drops** — A commuter opens the app on a train between stations. A local copy lets the app open and show the last data instead of an error screen.
- **Rarely changing, non-sensitive per-user data** — A user's display settings or a saved list change rarely. Reading them from the device removes a round trip that costs more than the read, even behind a CDN.
- **Showing a user their own write at once** — After a user saves a change, the server's read path may lag behind the write. Show the device's copy until the server returns the change, then drop it, so the copy cannot go stale for long.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a browser-side cache in localStorage with a short TTL"
// Cache on the device itself: a repeated read never leaves the browser.
// You control freshness with a TTL, since the client won't be told to refresh.
function readCached<V>(key: string): V | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;

  let entry;
  try { entry = JSON.parse(raw); } catch { localStorage.removeItem(key); return null; }  // corrupt entry: treat as a miss
  const { value, expiresAt } = entry;
  if (Date.now() > expiresAt) { localStorage.removeItem(key); return null; }  // stale → drop
  return value as V;
}

function writeCached<V>(key: string, value: V, ttlMs: number): void {
  try { localStorage.setItem(key, JSON.stringify({ value, expiresAt: Date.now() + ttlMs })); }
  catch { /* quota or eviction: treat as a miss, do not cache */ }
}

```

## In the wild
<!--meta block=wild-->

- **Browser HTTP cache** — every major browser, per RFC (Request for Comments) 9111, 2022. Reuses a response inside its max-age, then revalidates it by ETag. {#wild-http-cache}
- **Workbox** — Google's service-worker library, v7 current; ships CacheFirst, NetworkFirst and StaleWhileRevalidate strategies over the Cache API. {#wild-workbox}
- **TanStack Query** — v5 since 2023; an in-app data cache governed by staleTime, optionally persisted to localStorage through persistQueryClient. {#wild-tanstack-query}
- **Firestore offline persistence** — on by default on Android and Apple; answers reads from the on-device cache when offline and syncs writes on reconnection. {#wild-firestore-offline}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Cache-Control lifetime** — How long a response may be reused without asking the server again. A device's own cache ignores s-maxage, which sets the lifetime for shared caches such as the CDN. no-store keeps a response off the device
- **Validators for revalidation** — Whether responses carry an ETag or Last-Modified. With one, a client re-checks a stale entry by conditional request and gets 304 Not Modified instead of the whole body
- **Content-hashed asset URLs** — Filenames that change whenever the bytes change. Assets can then have a long lifetime, and a new URL replaces them without waiting for expiry
- **Per-route caching strategy** — Which policy a request follows in a service worker: cache-first, network-first or stale-while-revalidate. Also set what is served when the network is unavailable
- **Device store and storage budget** — Which store holds the data: in-memory, Web Storage, IndexedDB or the Cache API. The budget is how much of the browser or OS storage allowance the app may occupy

### Signals to watch
<!--meta polarity=signal-->

- **Share of reads served from the device** — Requests answered locally with no network at all. Measure it in the client, for example with real-user timing where no bytes moved, because servers never see these hits
- **Ratio of 304 to 200 responses** — How many conditional requests come back Not Modified. Mostly full 200s often means validators are missing or not being honoured
- **Bytes transferred on a repeat visit** — Network bytes on a second visit compared with a first; if it barely falls, nothing is being reused
- **Storage used against the quota** — How close the app sits to its storage allowance. Past it, new writes fail. When the device runs low on space, the browser can delete the data offline mode depends on
- **Age of the entries being served** — How old locally-served values actually are, which is the staleness users experience

### Failure modes under load
<!--meta polarity=failure-->

- **Stale bytes pinned on returning devices** — Devices serve the old copy until its lifetime ends. A new URL avoids it, and a Clear-Site-Data "cache" response wipes the HTTP cache. A service worker's cache has no lifetime of its own, so the app's code must delete old entries there
- **Eviction under storage pressure** — The browser or OS reclaims space and clears the store, so an offline-capable app loses its data without warning
- **Deploy skew between shell and API** — A device still holds an old application bundle while the server has moved on. The cached client code then calls an interface that has changed
- **Every new device pays the full cost** — Nothing is cached before a first visit. The CDN, or the origin if there is none, serves the entire payload to each new or cleared device
- **Private data outliving the session** — Cached responses persist after logout unless explicitly cleared, leaving them readable by the next person to use the device

### Readiness checklist
<!--meta polarity=check-->

- Set an explicit Cache-Control on every response — silence leaves the lifetime to heuristics you do not control
- Version immutable assets by content hash so a deploy replaces them by URL instead of waiting on expiry
- Send a validator (ETag or Last-Modified) on anything cacheable, so a stale entry can be re-checked without re-downloading it
- Mark responses carrying personal or authorization-dependent data no-store, and clear device storage on logout
- Handle the quota-exceeded and eviction paths explicitly — treat device storage as a cache that can vanish, never as the record
- Test the second visit and the offline path, not just the first load; a cold-only test never exercises the cache
- Keep a way to force a client past a bad cached entry. Use a versioned URL, a Clear-Site-Data: "cache" response or a kill switch the app checks on start

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Caching](../../themes/caching.md) — Placement on the user's device {#fluency-caching}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [CDN](../distributed/routing/cdn.md) — The device checks its own cache before even the edge
- [Cache-Aside](./cache-aside.md) — The localStorage sketch is cache-aside run on the device: check the store, fill it on a miss

**Often confused with**

- [In-Process Cache](./in-process-cache.md) — Both keep a copy next to the reader; this one lives on the user's device, so a hit never reaches your servers

**Prevents**

- [No Caching](../../hazards/no-caching.md) — Stops a repeated read at the client, so it never reaches the source at all

**Exposed to**

- [Stale Cache](../../hazards/stale-cache.md) — Can fall into stale cache when copies on devices cannot be invalidated centrally

**Demonstrated by**

- [Tinder](../../designs/tinder.md) — a client-side cache absorbs the read-your-own-writes gap without a server-side cache to maintain
- [Strava](../../designs/strava.md) — the phone is a client-side cache that is the source of truth for the workout until sync

<!-- relationships:end -->
