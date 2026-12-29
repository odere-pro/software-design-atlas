---
title: CDN
description: "Caches and serves static content from the edge, near the user"
area: distributed-scale
owner: Oleksandr Derechei
tags: [caching, latency, edge]
status: stable
aliases: [content delivery network, content distribution network, edge cache, edge caching]
solves: [users on the other side of the world say the site takes eight seconds to load, our origin falls over every time a post hits the front page, we serve the exact same logo image a million times from one machine, the bandwidth bill is enormous and it is all the same unchanging files, the app feels instant in our office and sluggish everywhere else]
asks: [How do I make images and scripts load fast for visitors in Australia when my server is in Germany?, What is the network of servers around the world that keeps copies of website files close to visitors?, "Why is my website slow for people in far away countries, and how do I fix that?", How do we choose TTLs and versioned filenames so points of presence stop serving the old logo after a deploy?]
---

# CDN

Keeps copies of static content on edge servers near users. A nearby cache answers a request, so the request does not cross continents to a single origin.

## What it is
<!--meta block=description-->

A **content delivery network** is a set of cache servers in many regions between users and your origin server. Without one, distance sets the round-trip time, and one origin takes every spike and every crawler. With one, each request goes to a nearby cache, which answers from a fresh copy without touching the origin. The origin then sees only misses, such as first requests and refreshes after a copy expires.

## Explained
<!--meta block=explain-->

A content delivery network (CDN) steers each request to a nearby point of presence (PoP), a site of cache servers, by DNS or by anycast. Anycast gives many servers one address, so the network routes to one of them, usually a near one. If the PoP holds a fresh copy, it answers at once. If not, it fetches the file once from your own server, the origin, and keeps the copy. Without a CDN, a user across the globe pays the speed-of-light round trip on every request, and every spike lands on one origin. Choose a CDN over a bigger origin when many users want the same content. Distance sets the limit, and a faster origin cannot shorten it.

- **Stale copies.** A copy can stay until its time to live (TTL) ends. Use short TTLs for changing files and versioned names otherwise.
- **Personal content.** It barely caches, so serve it from the origin and cache only the shared parts.
- **Origin misses.** First requests reach the origin, and an edge can drop a rarely used copy early. Size the origin for the misses.
- **Another layer.** It is one more vendor to debug, so log cache hits and misses.

**Example.** Your origin is in Frankfurt and a user in Sydney is about 300 ms away. Fetching a product image takes 3 round trips, setup plus the request, so about 900 ms. From a Sydney cache 20 ms away it takes 60 ms. At 1,000 requests a second with a 95% hit rate, the origin sees 50 a second, not 1,000. The cost shows when you replace the logo. Caches keep the old one for up to the 1 hour TTL. So you publish the new logo as logo.v2.png, a new name that is a new cache entry.

## How it works
<!--meta block=structure-->

```mermaid caption="How does everyone after the first user avoid the trip to the origin? Only step 4 travels to the origin. In steps 7 to 9, the edge answers each later request from its copy. This point of presence asks the origin again only after the copy expires, is purged or is dropped to free space."
flowchart LR
    User["First user"]
    DNS["DNS"]
    subgraph PoP["Nearest point of presence"]
        Edge["Edge server"]
        Store[("Cached copy, held for its TTL")]
    end
    Origin["Origin server"]:::ext
    Later["Later users nearby"]
    User -->|"1 resolve the host"| DNS
    DNS -->|"2 return an address"| User
    User -->|"3 ask the nearest PoP for the object"| Edge
    Edge -->|"4 fetch the object once"| Origin
    Edge -->|"5 store it for its TTL"| Store
    Edge -->|"6 serve the bytes"| User
    Later -->|"7 ask for the same object"| Edge
    Edge -->|"8 read the fresh copy"| Store
    Edge -->|"9 answer locally, origin untouched"| Later
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Pull CDN, a [Read-Through](../../caching/read-through.md) cache** — The default: on a miss the edge fetches from origin itself and stores the result.
- **Push CDN** — The origin proactively uploads or replicates content to edges ahead of demand, instead of waiting for a first request. Common for large media libraries with a known release schedule: Netflix Open Connect fills caches inside internet service provider (ISP) networks during off-peak hours.
- **[Consistent Hashing](./consistent-hashing.md) inside a PoP** — DNS or anycast picks the PoP, then a hash of the key picks the cache server inside it. Each PoP can then hold one copy of an object, not one on every server. Akamai grew out of the 1997 Massachusetts Institute of Technology (MIT) paper that introduced consistent hashing.
- **Multi-CDN** — Route across two or more CDN vendors, by region or health. An outage or peering problem at one provider then does not stop delivery entirely.
- **Edge compute** — Run request-time logic at the PoP itself: auth checks, redirects, A/B routing, image transforms. Even these dynamic decisions then skip the trip to the origin.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Cuts latency** by answering from a PoP physically close to the user, not the origin.
- **Absorbs traffic spikes** and bandwidth cost at the edge, which shields the origin while the hit ratio stays high. A poor cache key sends spikes straight to the origin.
- **Keeps serving through a short origin outage** — cached content stays available until its TTL expires. It stays longer if the edge is set to serve stale copies.
- **Scales to a global audience** without provisioning the origin for worldwide peak load.

### Cons
<!--meta polarity=con-->

- **Cache invalidation is the hard part** — stale content lingers until TTL expiry or a purge propagates everywhere.
- **Personalized, highly dynamic, or per-user content** does not cache well, so it takes no load off the origin. It can still load faster, because the connection setup ends at a nearby edge.
- **Another layer of infrastructure**, config, and vendor to operate and debug.
- **Does not remove the origin dependency** — cold paths and misses still hit it directly.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You serve static assets** — images, scripts, video, downloads — to a geographically spread audience.
- **Traffic is spiky or global**, and you want the edge, not the origin, to absorb it.
- **Latency to a distant origin** region is the bottleneck users actually feel.

### Avoid when
<!--meta polarity=avoid-->

- **Content is deeply personalized per** request with no cacheable overlap between users.
- **Your whole audience is near the origin** — there is no distance to remove, and the origin carries your peak load and bandwidth without help.
- **Reads must be strictly consistent** and a stale cached response is unacceptable.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Serve product images worldwide from the nearest cache** — Your origin sits in Frankfurt, about 300 ms from a user in Sydney. An image fetch of 3 round trips takes about 900 ms. A Sydney cache 20 ms away answers in 60 ms. At 1,000 requests a second and a 95% hit rate, the origin sees 50 a second. You buy that cut in latency and load without growing the origin.
- **Publish a changed file under a new versioned name** — You replace the logo by publishing logo.v2.png, not by overwriting logo.png. The new name is a new cache entry, so no cache holds an old copy of it. The page that points at it changes in place, so give that page a short TTL. Users get the new logo once that page refreshes, with no purge of the logo.
- **Cache the shared parts of a page and leave the personal parts at the origin** — A results page holds shared results and personal data. You cache the shared results at the edge, where many users ask for the same thing. The page loads the small personal part from the origin in a separate request that is never cached. The hit ratio stays high because no per-user content enters the cache.
- **Let the edge absorb a viral spike and a short origin outage** — A news photo that thousands request at once is one cached object. Once an edge holds it, that edge answers every request, so almost none of the spike reaches the origin. If the origin goes down for a few minutes, cached content keeps serving until its TTL ends. Set the edge to serve stale past that only where a stale response is acceptable.

### Bad
<!--meta polarity=bad-->

- **Putting fully personalized pages behind the CDN** — With the user in the cache key, no two users share an entry. The hit ratio stays near zero, and requests still travel to the origin. Without the user in the key, the edge can serve one user's page to another. Mark these responses private or no-store in Cache-Control. You then gain no offload, and you pay for one more layer to configure and debug.
- **Overwriting a file in place under a long TTL** — You replace logo.png and expect users to see the new one. An edge can keep the old copy until its 1-hour TTL ends or a purge reaches it. Users in different regions see different logos in the meantime. A purge does not clear the browsers, which keep their own copy until its max-age ends. Use a versioned name instead.
- **Building the cache key from a value that changes on every request** — A per-request value in the key makes every request a distinct object. Each one misses, so a traffic spike passes straight through to the origin. Keep the key to what selects the content, and log cache hits and misses. A hit ratio near zero on shared files points at the key.
- **Sizing the origin for the hit-ratio average alone** — First requests and refreshes still reach the origin. At 1,000 requests a second and a 95% hit rate, the origin sees 50 a second. A purge of many popular files at once can send close to all 1,000. A shield tier cuts the fetches from many edges to about one per file, but each purged file still needs that one. Size the origin for that burst, and purge in batches.

## Use cases
<!--meta block=usecases-->

- **A media library served worldwide** — Images, video and downloads go to users spread across many regions. Popular files are immutable, so each edge fetches one copy from the origin and serves every later request close to the user.
- **A single-region file store that distant users find slow** — Your files live in one region and users far from it wait on distance. An edge cache near those users fetches each file from the origin once, then answers every later request for it nearby until its TTL ends.
- **Hot short-link redirects** — A small set of redirects takes most of the traffic. Serving them from edge locations near the user keeps them fast and keeps the origin out of the hot path.
- **Duplicate search or query results shared across users** — Many users run the same non-personalized query. The edge caches the result and absorbs the duplicates before they reach the origin.
- **A large media release on a known schedule** — You know which files everyone will want and when. Push them to the edges ahead of demand, so the first wave of users hits warm caches instead of the origin.
- **Delivery that must survive one provider outage** — Route traffic across two or more CDN vendors by region or health. One provider outage or peering problem then degrades delivery in a region instead of stopping it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal pull-mode edge cache"
interface Origin {
  fetch(path: string): Promise<{ body: string; ttlSeconds: number }>;
}

interface CacheEntry {
  body: string;
  expiresAt: number;
}

class EdgeNode {
  private cache = new Map<string, CacheEntry>();
  private inflight = new Map<string, Promise<string>>();

  constructor(private readonly origin: Origin) {}

  async serve(path: string): Promise<string> {
    const hit = this.cache.get(path);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.body; // cache hit — no origin request
    }
    const pending = this.inflight.get(path);
    if (pending) return pending; // concurrent misses share one origin fetch
    const isCurrent = () => this.inflight.get(path) === fetching; // false after a purge
    const fetching: Promise<string> = this.origin.fetch(path).then(({ body, ttlSeconds }) => {
      if (isCurrent()) this.cache.set(path, { body, expiresAt: Date.now() + ttlSeconds * 1000 });
      return body;
    }).finally(() => { if (isCurrent()) this.inflight.delete(path); });
    this.inflight.set(path, fetching);
    return fetching; // cache miss
  }

  purge(path: string): void {
    this.cache.delete(path);    // explicit invalidation ahead of TTL
    this.inflight.delete(path); // a fetch already running no longer fills the cache
  }
}
```

## In the wild
<!--meta block=wild-->

- **Akamai** — Since 1998; Tiered Distribution sends edge misses through parent caches near the origin, so the origin answers far fewer requests. {#wild-akamai}
- **Cloudflare** — Anycast routes requests to the nearest data center; with Tiered Cache, only upper-tier ones ask the origin. Workers run code at the edge. {#wild-cloudflare}
- **Fastly** — Varnish-based; Instant Purge has invalidated an object network-wide in about 150 ms on average since 2011. {#wild-fastly}
- **Amazon CloudFront** — Origin Shield, since 2020, adds one central cache layer. It cuts misses for one object to as few as one origin request. {#wild-cloudfront}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Cache TTL / max-age** — How long an edge serves an object before it revalidates with the origin. Set it with Cache-Control or an edge override per asset class. Use long TTLs for fingerprinted assets, and short TTLs or revalidation for HTML. Work out each from how often the content changes and how fast a purge reaches every edge.
- **Cache key composition** — Which parts of the request vary the cached object: path, selected query params, headers, cookies. A key with too many parts destroys the hit ratio.
- **Origin timeout and failover** — How long the edge waits on origin and whether it fails over to a backup origin or serves stale content.
- **Tiered caching / origin shield** — Whether misses funnel through a mid-tier before hitting origin, so origin sees far fewer requests.
- **Purge and invalidation strategy** — TTL expiry versus explicit purge for pushing new content out ahead of TTL. A purge clears the edges, not the browsers, so give a file that keeps its name a shorter TTL in browsers than at the edges.

### Signals to watch
<!--meta polarity=signal-->

- **Cache hit ratio** — The fraction of requests served from the edge — the primary health metric for offload.
- **Origin request rate and egress** — What actually reaches origin after edge offload, and the bandwidth it costs.
- **Edge latency and error rate** — p99 and error rate split by edge-served versus origin-served responses.
- **Bandwidth served from edge** — Bytes delivered at the edge versus fetched from origin.

### Failure modes under load
<!--meta polarity=failure-->

- **Hit-ratio collapse** — The cache key varies on a cookie or volatile query param, so nearly everything misses and origin is flooded.
- **Stale content after deploy** — TTL too long or a purge that did not propagate leaves old assets served from some PoPs.
- **Cache stampede** — Many edges miss the same key at once when it expires and hit origin simultaneously; needs a shield tier that coalesces requests.
- **Origin outage past TTL** — Once cached copies expire, the edge has nothing to serve, and errors surface to users. Serve stale on origin error, with a grace window longer than the expected outage.

### Readiness checklist
<!--meta polarity=check-->

- Cache key normalized — irrelevant query params and cookies stripped to maximize hits.
- Cache-Control and TTLs set per asset class; static assets fingerprinted in the URL for safe cache-busting.
- Purge and invalidation path tested and fast enough for the content's change rate.
- Origin protected by a shield tier that coalesces requests, so a miss storm cannot overwhelm it.
- Hit ratio and origin offload monitored with alerts.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [System Design Interview](../../../themes/system-design-interview.md) — Serve content from the edge, near the user {#fluency-system-design-interview}
- [Handling Spikes](../../../themes/spike-handling.md) — Serve the static surge from the edge {#fluency-spike-handling}
- [Performance](../../../themes/performance.md) — Cut latency by serving from the edge {#fluency-performance}
- [Scaling Reads](../../../themes/scaling-reads.md) — Cache read-heavy responses at the edge, near users {#fluency-scaling-reads}
- [Caching](../../../themes/caching.md) — Cache at the network edge, near the user {#fluency-caching}
- [Global Traffic & Ingress](../../../themes/global-traffic-and-ingress.md) — Answer at the edge so no region is touched at all {#fluency-global-traffic-and-ingress}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Valet Key](./valet-key.md) — Private CDN content is gated by valet-key signed URLs or cookies
- [Consistent Hashing](./consistent-hashing.md) — Inside one point of presence, a hash of the key picks the cache server
- [Cache-Aside](../../caching/cache-aside.md) — The edge loads its own misses, which is read-through. The application at the origin can run cache-aside for its own data
- [Client-Side Cache](../../caching/client-side-cache.md) — The edge tier behind the client's own cache
- [Object Storage](./object-storage.md) — Caches and serves objects that live in an object store, close to the user.
- [Reverse Proxy](./reverse-proxy.md) — Each edge node is a caching reverse proxy near the user
- [Storage](../../../capabilities/storage.md) — The origin behind a content delivery network (CDN) is often a storage bucket, which serves static files without an application server.
- [API Routing](./api-routing.md) — Edge functions can run API routing rules at the edge
- [Read-Through](../../caching/read-through.md) — Each edge loads from origin itself on a miss

**Often confused with**

- [Distributed Cache](../../caching/distributed-cache.md) — An edge tier near users, not a shared tier beside the app

**Prevents**

- [No Caching](../../../hazards/no-caching.md) — Absorbs repeat reads of the same content before they reach the origin

**Exposed to**

- [Stale Cache](../../../hazards/stale-cache.md) — Can fall into stale cache when edge copies outlive the origin's change until expiry or purge

**Demonstrated by**

- [Bitly](../../../designs/bitly.md) — Bitly serves its hottest redirects from edge PoPs close to the user
- [Instagram](../../../designs/instagram.md) — global low-latency media delivery is exactly what a content delivery network (CDN) provides, fetching from origin only on a miss
- [Facebook Post Search](../../../designs/fb-post-search.md) — the design shows a content delivery network (CDN) absorbing duplicate search traffic before it reaches the origin
- [Google News](../../../designs/google-news.md) — pushing thumbnail bytes to the edge so most requests never reach the origin is exactly what a content delivery network (CDN) is for
- [YouTube](../../../designs/youtube.md) — serving popular immutable media from the geographic edge is the content delivery network (CDN)'s defining use
- [Ticketmaster](../../../designs/ticketmaster.md) — shared, non-personalised query results are exactly the content a content delivery network (CDN) can safely cache close to users

**Implemented by**

- [Networking](../../../capabilities/networking.md) — Cloud providers sell a content delivery network (CDN) as a managed service.

<!-- relationships:end -->
