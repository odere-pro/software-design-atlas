---
title: Proximity Search
description: Answering 'what is near this location' without scanning everything
area: themes-data
owner: Oleksandr Derechei
tags: [data-modeling, read-optimization, latency]
status: stable
aliases: [geospatial search, nearby search, nearest neighbour search, find nearby, radius search]
asks: ["How do I list the restaurants within two kilometres of a user, sorted by distance, without checking every row?", "Which techniques let a database look up map points by closeness, such as grid cells or trees of boxes?", How does an app show me the closest taxis or shops on a map so quickly?, "Should I index moving drivers' latitude and longitude with geohash, H3 or an R-tree in PostGIS?"]
---

# Proximity Search

An ordinary index sorts by one value, so it cannot keep all neighbours on a map close together. You answer "what is near here" one of two ways: walk a spatial tree, or encode space into sortable keys. This page helps you choose between the two.

## The question
<!--meta block=description-->

Proximity search queries by location: the nearest driver, restaurants within two kilometres, friends nearby. An ordinary index on latitude and longitude does it badly. It sorts by one value first, so neighbours on the map can sit far apart. Two families answer it: a spatial tree, or a location encoded as one sortable key. Both only narrow the candidates, so exact distance math must follow, in the database or in your code.

## Explained
<!--meta block=explain-->

Proximity search finds the things nearest a point, such as drivers within 1 km, and an ordinary index does it badly. An index sorts on one value first, and a location has two, so neighbours on the map can sit far apart. There are two fixes. A spatial tree is an index that nests boxes inside bigger boxes. Choose it for shapes such as delivery zones, or for points that rarely move. An encoded cell is one short key for a grid square, such as a [geohash](../patterns/distributed/routing/geohash.md). Choose it for points that move constantly, because an update is one small key write. Large sets spread across machines by [sharding](../patterns/distributed/routing/sharding.md) on the region or a shorter key prefix, so near points stay together. Without a tree or cells, an index on latitude narrows the search only to a strip around the globe. You then compute distance on every row in it. If that scan is fast enough, you need neither.

- **Candidates, not answers.** The index only narrows the search. An exact distance calculation on the candidates must follow.
- **Edge misses.** Near points can sit in the next cell. Scan the 8 neighbours too, with cells at least the radius wide and high.
- **One key, one point.** A shape needs many cells. Use a spatial tree, or an index that builds the cell set for you.

**Example.** A ride app tracks 200,000 drivers who report every 4 s, which is 50,000 writes a second. Each write updates the driver's entry in an index keyed by cell, and moves it when the driver crosses a cell edge. A rider asks for drivers within 1 km. With cells 1 km wide and high, the app scans the rider's cell and its 8 neighbours. At about 20 drivers per cell, it computes exact distance on 180 candidates, not on 200,000. A dispatcher also asks whether a pickup is inside an airport zone, a polygon. One cell key cannot hold it, so that query goes to a spatial index in PostGIS, the spatial extension of PostgreSQL.

## The trade-space
<!--meta block=tradespace-->

The two families divide by the **shape of the data** and **how often it moves**. Polygons, roads and delivery zones suit a spatial tree, and so do points that rarely move. Points that move constantly suit an encoded cell.

Among **spatial trees**, a **quadtree** splits each overfull cell into four quadrants, so a dense city subdivides deeply while open ocean stays one coarse cell. The common form cuts at the midpoint, so depth and query time grow where points are dense. Its small nodes, linked by pointers, cost many disk reads, so it suits memory. A **k-d tree** (Bentley, 1975) alternates the split axis per level and can cut at the median point. Built that way from a known set, its depth stays about log n whatever the skew, but later inserts can unbalance it. The **Bkd-tree** (block k-d tree, 2003) packs points into blocks on disk. Elasticsearch uses Lucene's version for geo fields, with a new tree for each write-once part of the index, so no insert unbalances an old tree. The price is that moving a location reindexes its whole document. Elasticsearch splits a shape into triangles and stores each one as a point with seven dimensions. The **R-tree** (Guttman, 1984) indexes shapes directly, on disk. It wraps each object in a minimum bounding rectangle, nests nearby rectangles under larger ones, and keeps every leaf at the same depth. Its rectangles can overlap, so a query point inside two boxes forces a search of both subtrees. The **R\*-tree** (1990) chooses where to insert so that boxes overlap less. Moving a point in an R-tree means deleting and reinserting it, which can split nodes.

**Encoded cells** skip the custom tree: convert `(lat, lon)` into one cell id and store it in the ordinary index you already have. An update is one small write, or a delete and an insert when the key changes. **Geohash** threads a space-filling curve through 2-D space and turns each point into a short base-32 string, so a shared prefix means the same cell. Reading one cell is then a prefix or range scan. Redis stores a variant of it as a 52-bit integer on a sorted-set score. Geohash's weakness is its flat lat/lon grid, whose cells shrink toward the poles. **S2** (Google) projects the sphere onto the six faces of a cube, which keeps cell areas roughly uniform. Its 64-bit cell ids follow a Hilbert curve, another space-filling curve. S2 can also cover a shape with a set of cells. MongoDB's `2dsphere` index does this, so it answers containment and intersection too. **H3** (Uber) uses hexagonal cells, whose neighbours are all roughly equidistant. That suits "N rings out" queries and heatmaps, and Uber uses it for pricing and dispatch. You look up each H3 cell in a ring by its id, not with one range scan.

Both families need the **exact post-filter**. The index gives candidates, and distance or geometry math must test them. `ST_DWithin` in PostGIS and `GEOSEARCH` in Redis run it for you. If you store the keys yourself, you write it. Only encoded cells have the **cell-boundary problem**: a point near the edge of its cell has near neighbours in adjacent cells. So a correct query scans the ring of neighbouring cells too, 3×3 on a square grid. A tree needs no ring, because its search visits every box that touches the search area. Three case studies here are practice designs, not the companies' real systems. The [Uber](../designs/uber.md) design keeps moving drivers in geohash cells, although Uber itself uses H3. The [Yelp](../designs/yelp.md) design finds fixed businesses with an R-tree. The [Tinder](../designs/tinder.md) design saves a user's position only after a move of over 1 km, so a search engine's geospatial index can take the updates.

```mermaid caption="Which index fits your data, what does each give up, and what do both still need?"
flowchart TB
    Q{"What do you store, and does it move?"}
    Q -->|"shapes, or points that rarely move"| T["Spatial tree — R-tree / Bkd-tree"]
    Q -->|"points that move constantly"| C["Encoded cell — geohash / S2 / H3"]
    T -->|"candidates · gives up: cheap moves"| PF["Exact-distance / geometry post-filter"]
    C -->|"candidates from the cell and its neighbours · gives up: one key per shape"| PF
```

## Patterns that carry the load
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Geohash](../patterns/distributed/routing/geohash.md) {#tour-geohash}

The encoded-cell answer. Turn each point into a short, prefix-sortable key, so reading one cell becomes a range scan on the B-tree or sorted set you already have. A radius query scans the 3×3 ring of cells, each at least the radius wide and high, then filters by exact distance. For the nearest few, widen the ring until no unread cell can hold a closer point. S2 and H3 are the same idea with cells of near-uniform area.

**Runs as:** Redis geospatial, Elasticsearch geohash\_grid, MongoDB 2d index, PostGIS ST\_GeoHash.

### [Trie](../patterns/distributed/coordination/trie.md) {#tour-trie}

A prefix tree walks one path to a prefix, and everything that starts with it sits below that node. Its job here comes before the location query: a user types "Mis", and the tree completes it to a place name. That place gives the point or zone to search.

**Runs as:** Linux kernel routing table, Redis radix tree (rax), Go httprouter, OpenSearch completion suggester.

### [Materialized View](../patterns/distributed/coordination/materialized-view.md) {#tour-materialized-view}

Skip the polygon test at query time when both sides stay fixed, such as a business and a neighbourhood boundary. Run the test once and store the zone's id in an indexed column, which the write or a background job maintains. A database's own materialized view can hold the same result, as fresh as its last refresh. Rerun the test when a business moves or a boundary is redrawn. This does not help a radius query around a user, because the centre is a new point on each request.

**Runs as:** PostgreSQL, Amazon Redshift, ClickHouse, Azure Synapse, Oracle Database.

### [Sharding](../patterns/distributed/routing/sharding.md) {#tour-sharding}

Shard when one node cannot hold the location index or absorb its updates. Split the space itself, by geohash prefix or by region, so nearby points sit on the same shard. A local-area query then usually touches one shard, and more when it crosses a boundary. Do not hash the full cell key, because that scatters neighbours. The cost is skew: a dense city loads one shard far more than empty ocean, so split busy prefixes into longer ones.

**Runs as:** Vitess, Spanner, MongoDB, Citus, Elasticsearch.

<!-- tour:end -->

## How to decide
<!--meta block=decide-->

| If your situation is… | Reach for | Why |
| --- | --- | --- |
| Points that move constantly (drivers, live users), huge update rate | Encoded cells — [geohash](../patterns/distributed/routing/geohash.md) / S2 / H3 on an ordinary index | Cheap writes; candidates come from a scan of the cell and its neighbours |
| Point-and-radius "what is within N km" on a key-value store | Geohash on a sorted set (e.g. Redis geo) | Reuses the store you already run; Redis scans the ring and filters by distance for you |
| Polygon containment or line intersection ("is this inside the zone") | Spatial tree — R-tree in PostGIS; or MongoDB `2dsphere`, which covers shapes with S2 cells | The index narrows the shapes to a few candidates, then an exact test confirms |
| Points that rarely move (restaurants), or lines and polygons that rarely change | R-tree (PostGIS) or Bkd-tree (Elasticsearch) | On-disk indexes that take points and shapes; moving a point is costly (see the trade-space) |
| Both the object and the region are fixed — "which neighbourhood is this in" | Store the answer ahead of time, as a [materialized view](../patterns/distributed/coordination/materialized-view.md) | Turns a repeated polygon test into a column read; each move or redrawn boundary repeats the test |
| Counts per cell compared across latitudes, or "N rings out" analytics | S2 or H3 for near-uniform area; H3 for rings | Geohash cells shrink toward the poles; hexagons give roughly equidistant neighbours |
| The location index outgrows one node | [Shard](../patterns/distributed/routing/sharding.md) the space by region or geohash prefix | Colocate nearby points so a local-area query usually stays on one shard; dense cells make a [hot partition](../hazards/hot-partition.md), so split busy prefixes |
| Users type a place name, not a point | [Trie](../patterns/distributed/coordination/trie.md) of place names | Completes the name from its first letters; the place gives the point or zone |

## Related areas
<!--meta block=siblings-->

- [Scalability](./scalability.md) — Spreading any data or traffic over more machines; here, only the location index.
- [Performance](./performance.md) — Making any slow read or computation faster; here, only the search by location.
- [System Design Interview](./system-design-interview.md) — Running the whole interview; "design Uber" and "design Yelp" are prompts that need this page.
