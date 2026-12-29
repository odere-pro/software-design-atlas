---
title: Geohash
description: Encode a lat/long point into a short prefix-sortable key for range-scan nearest-neighbour
area: distributed-scale
owner: Oleksandr Derechei
tags: [data-modeling, read-optimization, latency]
status: stable
aliases: [geo hash, geohashing, geohash prefix, nearby search key, geo index key]
solves: [I need to find all points near a location fast using an ordinary index, a 2-D nearest-neighbour query is slow without a special spatial index, how do I store locations so 'find things nearby' becomes a cheap range scan, my nearby-drivers query scans the whole table and times out, sorting by latitude then longitude still returns a huge band of far-away results]
asks: [How do I turn GPS coordinates into a single text key that a normal B-tree can search by proximity?, What is it called when the world map is cut into a grid and each square gets a letter code?, How can I turn a spot on the map into a short code that close places share?, How do we query moving vehicles within 500 metres when our key-value store only supports prefix scans on sort keys?]
---

# Geohash

A scheme that folds a two-dimensional point into one short, prefix-sortable string, so nearby queries run as a plain range scan on an index you already have. The cost is a scan of neighbouring cells to catch matches across a cell edge.

## What it is
<!--meta block=description-->

A geohash encodes a latitude and longitude as one short string by recursively splitting the globe into 32 cells, so a longer string names a smaller cell and a shared prefix means nearness. It answers what is near here with a prefix or range scan on an ordinary sorted index, which a two-column index cannot do. Points near a cell edge get different prefixes, so you scan a 3 by 3 ring and filter by exact distance.

## Explained
<!--meta block=explain-->

A geohash turns a latitude and longitude into one short string, so that places close together share the start of their string. The globe is split into 32 cells, each cell into 32 smaller ones, and each character names one choice. More characters mean a smaller cell, from about 5 km at five characters to a few metres at nine. Because the key is plain text, finding what is near becomes a prefix scan on the sorted index your database already has. Without it, a normal index sorts on one column and cannot keep two-dimensional neighbours adjacent, so the database reads a wide band of rows and checks the distance on every one. Choose it over a dedicated spatial index when your data is mostly moving points, since an update is one small key write. Choose a spatial tree such as an R-tree when you need shapes like polygons.

- **Cell edges.** Close points can straddle an edge and get different prefixes, so scan the cell and its 8 neighbours, then filter by exact distance.
- **Uneven cells.** Cells ignore density and shrink toward the poles, so choose the prefix length by how crowded the area is.

**Example.** A ride app tracks 100,000 drivers who each report every 4 s, so 25,000 single-key writes a second. It stores each driver under a 6-character geohash, a cell about 1.2 km by 0.6 km. A rider asks for drivers within 500 m, under the 0.6 km cell height, so a ring of 9 cells covers the radius anywhere below about 66° latitude. Scanning only the rider's cell would miss a driver 30 m away across the edge, so the app scans all 9. If a city cell holds about 20 drivers, that is 180 candidates, which the app narrows with exact distance. The cost is that extra scan and filter on every query.

## How it works
<!--meta block=structure-->

```mermaid caption="How does an ordinary sorted index answer \"what is near here\"? Step 2 collapses two dimensions into one sortable key, and steps 4 and 5 are inseparable — the scan narrows the planet to nine cells, and the distance check turns candidates into the answer."
flowchart LR
    Device["Moving device"]:::ext
    Svc["Location Service"]
    Client["Nearby query"]:::ext
    subgraph Narrow["Narrow to nine cells, then verify"]
        Index[("Sorted index on geohash key")]
        Filter["Exact-distance check"]
    end
    Device -->|"1 report lat/lon"| Svc
    Svc -->|"2 write encoded key"| Index
    Client -->|"3 ask for points within 500 m"| Svc
    Svc -->|"4 scan 6-char cell + 8 neighbours"| Index
    Index -->|"5 candidate points"| Filter
    Filter -->|"6 points inside the radius"| Client
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **String versus integer encoding** — Each base-32 character is five bits, so the same value is either text (a SQL `LIKE 'dr5ru%'` prefix scan on a B-tree) or an interleaved integer (a numeric range scan). Both keep nearby points adjacent in sort order, but key width and precision differ, so lengths do not map one to one. Redis keeps a 52-bit integer on a sorted-set score and Postgres can keep text; Redis's integer is its own variant, so do not mix its values with standard geohash strings.
- **Precision by prefix length** — Cell size shrinks with each added character — roughly 5 km at five characters, a few metres at nine. Choose a length that matches your search radius so the neighbour ring stays small and the candidate set stays cheap to post-filter.
- **S2 (Google) — spherical cells on a Hilbert curve** — Geohash treats latitude and longitude as a flat rectangle, so its cells distort by latitude (wide near the equator, narrow near the poles). S2 projects the sphere onto the six faces of a cube and threads a Hilbert space-filling curve through them. The result is cells of roughly uniform area anywhere on Earth, with 64-bit hierarchical ids that truncate to a parent cell. It also models the sphere, so it handles shapes that cross the antimeridian. MongoDB's 2dsphere index is built on it.
- **H3 (Uber) — a hexagonal grid** — Uses hexagonal cells instead of squares. A hexagon has six neighbours at roughly equal distance, which suits "N rings out" queries and heatmaps better than a square's mix of edge and corner neighbours. Its 64-bit ids do not follow a space-filling curve, so you skip the range scan. Instead you call grid-math functions to compute the ring of neighbour ids and look them up with an `IN` list. Hexagons cannot tile hierarchically: a finer cell is not wholly inside its parent, so counts rolled up across resolutions are approximate. That is the price of the even neighbour distances. Uber built it and uses it for dispatch and surge pricing.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Reuses the B-tree** or sorted-set index every database already ships — no dedicated spatial extension to install and operate.
- **Cheap location updates** — with the hash in the key, an update is one short key write while the point stays in its cell. A move into a new cell is a delete plus an insert, so moving points still cost more than static ones.
- **A shared prefix means the same bounded cell**, so "nearby" is a cheap prefix or range scan over a few cells rather than a full-table distance computation.
- **Prefix length tunes precision on the fly** — coarser or finer cells without rebuilding any structure.

### Cons
<!--meta polarity=con-->

- **Cell boundaries break naive queries**: two close points can differ in prefix, so a correct search must scan the cell plus its eight neighbours and post-filter by exact distance.
- **It encodes points only** — it cannot represent a line or a polygon, so containment and intersection questions need a real spatial tree instead.
- **The flat latitude/longitude grid distorts** cell area toward the poles, so S2 and H3 trade this for near-uniform cell area at other costs (see variations).
- **A fixed grid ignores density** — a cell in a dense city holds far more candidates than a rural one, so you post-filter more where data is thickest.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Your data is mostly moving points** — drivers, live users, devices — updated constantly.
- **You want proximity search** on a plain key-value store or relational index without adopting a spatial extension.
- **The geohash question is point-and-radius** ("what is within N km of here"), answered by a prefix scan, not polygon containment.
- **You want to shard or colocate nearby points**, using the prefix as a locality-preserving partition key.

### Avoid when
<!--meta polarity=avoid-->

- **You need true geometry** — polygon containment, line intersection, "is this address inside this delivery zone" — where an R-tree (PostGIS) is the right tool.
- **Uniform cell area across latitudes matters**, for example spatial analytics that compares counts per cell — prefer S2 or H3.
- **The data is static geometry** managed inside the database — a block k-d tree (BKD) or R-tree index built for shapes fits better than an encoded key.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Ring scan for a ride app** — 100,000 drivers sit under 6-character geohashes, cells about 1.2 km by 0.6 km. A 500 m search fits under the 0.6 km cell height, so the 3 by 3 ring covers it; cells narrow toward the poles, so check the width at your latitude. At about 20 drivers per city cell, the 9 cells give about 180 candidates to filter by exact distance. Each update stays one key write.
- **Nearby search on the index you already run** — Store the hash as text and answer nearby with a prefix scan such as LIKE 'dr5ru%' on an ordinary B-tree. You install and operate no spatial extension. Shorten the prefix for a coarser cell without rebuilding anything, so one column serves several search radii.
- **Prefix as a partition key** — Shard geo data by a short geohash prefix so nearby points land on the same partition. A nearby query then reads one partition, or a few at a cell edge, instead of fanning out to every shard. A dense city cell holds far more points than a rural one, so expect uneven partitions.

### Bad
<!--meta polarity=bad-->

- **Scanning only the caller's own cell** — A driver 30 m away across a cell edge carries a different prefix, so a single-cell prefix scan never returns them. The rider sees no car while one is around the corner.
- **Delivery-zone checks with a geohash** — Is this address inside this delivery zone is a polygon containment question. A geohash encodes points only and cannot represent the zone, so cells along the boundary answer wrong. Use a spatial tree such as an R-tree (PostGIS) for shapes.
- **Comparing counts per cell across latitudes** — Geohash cells shrink toward the poles, so the same prefix length covers less ground in the north than at the equator. Counts per cell then compare unequal areas, and the analytics mislead. Use S2 or H3 for near-uniform cell area.
- **Mixing Redis scores with standard geohash strings** — Redis stores its own 52-bit integer as a sorted-set score, a variant with a different key width and precision. Comparing those values with standard base-32 strings from another store returns wrong neighbours. Keep each encoding inside the system that produced it.

## Use cases
<!--meta block=usecases-->

- **Live tracking of moving points** — Drivers, live users or devices report their position every few seconds. Each report is one short key write while the point stays in its cell, and a delete plus an insert when it crosses into a new one.
- **Proximity on a key-value or relational store** — You need what is within N km of here and your store has a sorted index but no spatial extension. A prefix or range scan over a few cells answers it.
- **Nearby people or places** — A dating feed or a local business search asks a bounded point-and-radius question. A geohash index turns that into a scan over the 9-cell ring plus an exact-distance filter.
- **Pruning before an exact check** — A ride app has 100,000 drivers and must rank a rider's candidates. The cell scan cuts the field to the few drivers in the 9-cell ring, and only those get the exact-distance filter instead of every driver.
- **Map buckets at a chosen precision** — You group documents by geohash cell to draw counts on a map. The prefix length sets the bucket size, so zooming in means a longer prefix and no rebuilt structure. Cells shrink toward the poles, so do not compare counts across latitudes; reach for S2 or H3 for that.

## Code sketch
<!--meta block=sketch-->

```sql summary="SQL — a \"nearby\" query is a prefix scan over the 3×3 ring"
-- Each row stores its point's geohash once, written at insert time,
-- plus geohash6, its first 6 characters, under a plain B-tree index.
-- Nearby points share a prefix, so proximity becomes a string match.
-- :cells is the caller's own cell plus the 8 around it, at precision 6.

SELECT id, lat, lon
FROM places
WHERE geohash6 IN (:cells)   -- one index lookup per cell, not a table scan

-- Then drop rows whose real haversine distance exceeds the radius:
-- the index gives candidates, exact distance gives answers.
```

```typescript summary="TypeScript — how that string is produced: interleaved bit bisection"
// Geohash's base-32 alphabet (no a, i, l, o — easy to misread).
const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

// Interleave lon/lat bits by bisecting each range in turn.
function geohash(lat: number, lon: number, precision = 9): string {
  let latLo = -90, latHi = 90, lonLo = -180, lonHi = 180;
  let hash = "", bits = 0, ch = 0, even = true; // longitude first

  while (hash.length < precision) {
    if (even) {
      const mid = (lonLo + lonHi) / 2;
      if (lon >= mid) { ch = (ch << 1) | 1; lonLo = mid; }
      else            { ch = ch << 1;        lonHi = mid; }
    } else {
      const mid = (latLo + latHi) / 2;
      if (lat >= mid) { ch = (ch << 1) | 1; latLo = mid; }
      else            { ch = ch << 1;        latHi = mid; }
    }
    even = !even;
    if (++bits === 5) { hash += BASE32[ch]; bits = 0; ch = 0; }
  }
  return hash;
}

// Longer prefix, smaller cell: 6 characters is roughly a 1.2 km box,
// 9 characters roughly 5 m. Precision is the dial the query above scans on.

```

## In the wild
<!--meta block=wild-->

- **Redis geospatial** — since 3.2 (2016); `GEOADD` stores a 52-bit geohash as a sorted-set score, and GEOSEARCH scans the score ranges of the 9 cells. {#wild-redis-geo}
- **Elasticsearch geohash_grid** — since 2014; the aggregation buckets geo_point documents by geohash cell at precision 1 to 12, to draw counts on a map. {#wild-elasticsearch-geohash-grid}
- **MongoDB 2d index** — legacy index, still supported; computes geohash values for legacy coordinate pairs on a flat plane and indexes those values. {#wild-mongodb-2d-index}
- **PostGIS ST_GeoHash** — since 1.4 (2009); returns a geometry's standard base-32 geohash as text, ready for a B-tree prefix index. {#wild-postgis-st-geohash}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Prefix length (precision)** — How many characters of the hash you index and match on; each character divides the cell by 32. Pick the longest prefix whose smaller cell side is at least your radius, so a 6-character cell serves radii up to about 0.6 km.
- **Encoding: string or integer** — Match the form to the index the store already runs: text for a prefix scan, a number for a range scan.
- **Neighbour ring width** — How many rings of cells a geohash query scans. Keep one ring, and widen it only when the radius is large relative to the cell.
- **Candidate cap per query** — A bound on rows the scan may return before the exact-distance post-filter runs, so a dense cell cannot hand it an unbounded set. A cap that trips drops true matches, so prefer a longer prefix or a paged scan, and count every truncation.

### Signals to watch
<!--meta polarity=signal-->

- **Candidate set size per query** — Rows the geohash cell scan returns before post-filtering, against rows actually within the radius. The ratio is how much work the index wastes.
- **Post-filter discard rate** — The share of scanned candidates the exact-distance check throws away. A rate that climbs over time means the prefix length no longer matches the radius asked for.
- **Query latency by region** — Read latency split by area, not averaged, since a dense city cell and an empty rural one do very different amounts of post-filtering.
- **Points per cell skew** — Maximum against median occupancy across cells. The spread tells you whether a fixed grid still fits the data.

### Failure modes under load
<!--meta polarity=failure-->

- **Dense-cell post-filter blowup** — Distance math peaks in busy city cells, where traffic is heaviest.
- **Radius outgrows the cell** — A search radius large relative to the cell pulls in rings beyond the standard nine, and the candidate set grows with the area scanned.
- **Boundary misses** — A query that scans only the point's own cell silently omits neighbours across the cell edge, giving wrong answers rather than slow ones.
- **Shard hotspot on the prefix** — Using the geohash prefix as a partition key colocates nearby points by design, so a dense region concentrates its load onto one partition.
- **Latitude distortion** — Cells vary in real area toward the poles, so one prefix length does not mean one ground distance everywhere.

### Readiness checklist
<!--meta polarity=check-->

- Scan the ring of neighbour cells, not the single cell, and post-filter by exact distance (see the first con).
- Compute prefix length from the search radius you serve, and re-check it when that radius changes.
- Bound the candidate set per query so one dense cell cannot hand the post-filter unbounded rows.
- Match the encoding, text or integer, to the index the datastore already operates.
- If the prefix doubles as a partition key, measure the densest region's share before going live.
- Where per-cell counts are compared against each other, use a uniform-area system instead.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Proximity Search](../../../themes/proximity-search.md) — Encode space into a sortable key so a plain index answers nearby {#fluency-proximity-search}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Sharding](./sharding.md) — Shard geo data by geohash prefix so nearby points land on the same partition
- [Trie](../coordination/trie.md) — Shared prefix means same cell, the property a prefix tree exploits

**Demonstrated by**

- [Uber](../../../designs/uber.md) — proximity search over a stream of live coordinates is exactly what a geohash index makes fast
- [Tinder](../../../designs/tinder.md) — the feed's 'nearby people' retrieval is exactly the bounded spatial lookup a geohash index makes fast
- [Gopuff](../../../designs/gopuff.md) — a delivery network marks cells inside each warehouse's drive-time area ahead, so no request pays for a drive-time call

<!-- relationships:end -->
