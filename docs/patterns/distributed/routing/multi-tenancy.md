---
title: Multi-Tenancy
description: "Many customers on shared infrastructure, with a tenant key and a choice of how much each tenant shares"
area: distributed-scale
owner: Oleksandr Derechei
tags: [partitioning, isolation, boundaries]
status: stable
aliases: [multitenancy, multi-tenant architecture, tenant isolation, SaaS tenancy, silo pool bridge model, schema per tenant, database per tenant]
solves: [one database per customer costs too much but I cannot let customers see each other's rows, one customer's big report slows the product for all the other customers, a big customer wants its own database and region while small ones stay shared, one forgotten filter in a query showed one customer another customer's data]
asks: [How do I serve thousands of business customers from one deployment while keeping each company's records private?, What is the architecture called where many companies use the same running copy of a software product?, Many companies use my one app; how do I keep their information apart without making a copy for each?, "Should our B2B SaaS use row-level security on shared tables, separate schemas, or a dedicated stamp for enterprise accounts?"]
---

# Multi-Tenancy

Serve many customers from shared infrastructure, and tag every request and every record with a tenant. For each tenant, choose how much of the stack is shared and how much is its own.

## What it is
<!--meta block=description-->

Multi-tenancy is one deployment of a product serving many customers, called tenants. Each tenant sees only its own data and gets a fair share of capacity. Every request carries a tenant identity from the front door to the last query. The design choice is a point between shared tables and one full stack per customer, and it trades cost against isolation. Tenants can sit at different points.

## Explained
<!--meta block=explain-->

Tag every request with a tenant id from the front door to the last query, then choose how much each tenant shares. Shared everything puts all tenants in the same tables with a tenant key on each row. Schema per tenant and database per tenant give each its own container in the same system. A stamp per tenant gives each a full copy of the stack. Each step costs more and isolates more. Choose a mix over one stack per customer when most customers are small, since a dedicated stack costs more than they pay.

- **Data leaks.** A missed filter in shared tables leaks data, so enforce the tenant key below the application with a database row policy.
- **Noisy neighbour.** One heavy tenant slows the rest, so cap each tenant's use of shared resources.

**Example.** A product has 2,000 small tenants and 3 large ones. The small ones share one database, every row keyed by tenant id, with a row policy that filters each session to its tenant. The 3 large ones each get their own database, listed in a tenant catalog. A request looks up its tenant there and goes to the right place. One small tenant starts a report that takes 40 percent of the shared disk throughput. A per-tenant cap on database time cuts it off; a request-rate limit alone would miss one long query. Cost: the team runs 4 databases, each with its own restore plan, and a catalog, not 2,003 databases.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a request reach only its own tenant's data? The tenant id is read at 1, a catalog at 2 and 3 says where that tenant lives, and the request goes at 4 to a shared pool, a dedicated database or its own stamp."
flowchart LR
    Req["Request with tenant id"]
    Res["Resolve tenant"]
    Cat[("Tenant catalog")]
    Pool[("Shared database, rows keyed by tenant")]
    Silo[("Dedicated database")]
    Stamp["Tenant's own stamp"]
    Req -->|"1 read tenant from token"| Res
    Res -->|"2 look up placement"| Cat
    Cat -->|"3 placement"| Res
    Res -->|"4 small tenant"| Pool
    Res -->|"4 larger tenant"| Silo
    Res -->|"4 tenant with its own stamp"| Stamp
```

```mermaid caption="How does the shared model still catch a forgotten filter? The tenant travels with the request through every layer. It is checked against a per-tenant limit at 3. It is set as a database setting at 5. The query at 6 has no tenant filter, and the row policy at 7 still filters its rows."
sequenceDiagram
    autonumber
    participant C as Client
    participant G as Gateway
    participant S as Service
    participant D as Database
    C->>G: request with token
    G->>G: read tenant t42 from token
    G->>G: check t42 against its rate limit
    G->>S: request with tenant t42
    S->>D: set tenant t42 for this transaction
    S->>D: query with no tenant filter
    D->>D: row policy keeps rows where tenant = t42
    D-->>S: only t42's rows
    S-->>C: response
```

The walk has four parts:

1. **Identify** the tenant at the edge, from a token or host name. Trust it only after you verify it. Every later layer reads it from the request context and never from a parameter a client could change.
2. **Place** the tenant. A catalog maps each tenant to its data and compute, so a tenant can move with no client change.
3. **Isolate** the data. In the shared model the tenant key is on every row. A database row policy enforces it below the application, so one forgotten `WHERE` clause cannot leak rows. In the other models the boundary is a schema, a database or a stamp. In PostgreSQL, enable row level security on each table, or its policies are ignored. The table owner, a superuser and a `BYPASSRLS` role skip the policies. Connect the application as none of these.
4. **Limit** the resources. A per-tenant quota or rate limit on the shared parts stops one tenant from using more than its share.

## Variations
<!--meta block=variations-->

- **Shared everything (pool)** — all tenants share tables and compute, and a tenant key on each row separates them. It is the cheapest per tenant and needs the fewest databases to run, but it needs per-tenant limits and metrics.
- **Schema per tenant (bridge)** — one database, one schema for each tenant. It gives a cleaner boundary and per-tenant changes to structure. A migration must run once per schema, so thousands of tenants make deploys slow.
- **Database per tenant (silo)** — each tenant gets a database, and often its own compute. Backups, restores and encryption keys are per tenant. With its own compute a noisy tenant harms only itself; on a shared server it still competes. Cost and connection counts rise with the tenant count.
- **[Deployment stamp](./deployment-stamp.md) per tenant** — a full copy of the stack for a tenant, or a group of them. It gives the strongest isolation, and one failure reaches only the tenants in that stamp. It costs a whole stack for each unit, so it is used for large or regulated tenants.
- **Tiered mix** — small tenants share a pool and large or regulated ones get silos or stamps, with a catalog that records where each lives. It fits most products, and you pay for the catalog and for running more than one model.
- **Sharded pool** — the shared database is split by tenant key across several nodes, as in [sharding](./sharding.md). The pool then scales past one machine, and the largest tenant can be moved to its own shard.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Low cost per tenant** — shared compute and storage mean a small customer costs a fraction of a dedicated stack.
- **One fleet to run** — you deploy, patch and monitor one product, so a release reaches every tenant at once.
- **Isolation is chosen per tenant** — you can move one tenant to a silo or stamp for stronger isolation, without changing the product.
- **Capacity pooled across tenants** — when tenants' peaks are uncorrelated, shared capacity serves more tenants than separate stacks would. Tenants in one timezone or one sales event peak together.

### Cons
<!--meta polarity=con-->

- **A missing filter leaks data** — enforce the tenant key below the application code, such as with a database row policy. Test it with a second tenant.
- **Noisy neighbours** — a tenant that takes a shared resource slows the rest, so limit per tenant and watch per-tenant load.
- **Per-tenant needs are hard to meet** — a separate backup, key, region or release date fits a silo, not a pool. Shared tables make one tenant's restore touch the rest.
- **More isolation costs more** — each step toward silo and stamp multiplies databases, connections and operations work by the tenant count.
- **One failure reaches every tenant** — a bad release or a pool outage affects all tenants at once. Release in stages, or split tenants across stamps.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You sell one product to many customers** and a dedicated stack for each would cost more than the customer pays.
- **Tenants differ a lot in size**, so most are small and a few are large enough to deserve their own isolation.
- **You want one release process** for all customers, with the option to move some to stronger isolation later.

### Avoid when
<!--meta polarity=avoid-->

- **Each customer has a hard legal or contract need** for dedicated infrastructure or its own region — do not share a pool, schema or server. Give each customer a [deployment stamp](./deployment-stamp.md).
- **One tenant dominates the load** — move it to its own shard or give it a silo. [Sharding](./sharding.md) on the tenant key alone leaves its rows on one shard.
- **You have a single customer** — a tenant key is pure overhead; add it when the second one signs.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Tiered mix with a tenant catalog** — You run 2,000 small tenants in one shared database. Each of the 3 large ones gets its own database. A tenant catalog records where each tenant lives, so a request looks up its tenant and goes to the right database. You run 4 databases and a catalog, not 2,003 databases.
- **Tenant key enforced by a row policy** — A database row policy filters each session to its tenant. A query that forgets its filter still returns only that tenant's rows. Test it with a second tenant.
- **A per-tenant cap on database time** — One small tenant starts a report that takes 40 percent of the shared disk throughput. A per-tenant cap on database time cuts it off, so the other tenants keep their share. A request-rate limit alone misses it, because one long query is one request. Watch per-tenant load beside the cap to see which [noisy neighbour](../../../hazards/noisy-neighbour.md) hit it.
- **A sharded pool with the largest tenant on its own shard** — Your shared database outgrows one machine. Split it by tenant key across several nodes, as in [sharding](sharding.md), and move the largest tenant to its own shard.

### Bad
<!--meta polarity=bad-->

- **A tenant filter written only in application code** — Each query adds the tenant filter by hand. One endpoint forgets it, and a customer sees another customer's rows. Nothing below the application catches the miss. Add a database row policy as a second layer, as [defense in depth](../../../principles/defense-in-depth.md) asks, and test with a second tenant.
- **Sharding on the tenant key when one tenant dominates** — You shard the pool on the tenant key. One tenant drives most of the load, and all of its rows land on one shard, so that shard runs hot. More shards do not help, because the key never splits that tenant. Move it to its own shard or a silo.
- **A schema for each of thousands of tenants** — You give every tenant its own schema in one database. Each migration must run once per schema, so a change to one table runs thousands of times and slows every deploy. Keep small tenants in the shared pool.
- **A database for every small tenant** — You give each of 2,000 small tenants its own database. Cost rises with the tenant count, so a small customer costs more to host than it pays. Pool the small tenants and keep silos for the large or regulated ones.

## Use cases
<!--meta block=usecases-->

- **One product sold to many small customers** — Pool them in shared tables with a tenant key on each row. A database row policy enforces the key. A small tenant then costs a fraction of a dedicated stack.
- **Customers that differ a lot in size** — Most tenants are small and a few are large. Put the small ones in a shared pool and give the large ones their own database or [deployment stamp](deployment-stamp.md), recorded in a tenant catalog.
- **A tenant with its own backup, key or region** — One tenant needs a separate backup, encryption key or region. A silo or stamp gives it per-tenant restores and keys, while the other tenants stay in the pool.
- **A small team that patches every customer at once** — A security fix must reach every customer the same day. In one shared fleet, a single release reaches every tenant.
- **Tenants whose peaks do not line up** — Tenants that peak at different hours let pooled capacity serve more of them than separate stacks would. Tenants in one timezone or one sales event peak together, so size the pool for that case. Cap each tenant's use of shared resources, not only its [request rate](../resilience/rate-limiter.md).

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — resolve a tenant, rate-limit it and run a query scoped to it"
type Placement = { model: "pool" | "silo"; dsn: string };
const catalog = new Map<string, Placement>([
  ["t1", { model: "pool", dsn: "postgres://shared" }],
  ["t2", { model: "silo", dsn: "postgres://t2-db" }],
]);
// Fixed window per tenant, in this process; several processes need a shared store.
// Bounds request rate only: a heavy query needs a statement timeout or IO cap.
const used = new Map<string, { start: number; count: number }>();
const LIMIT = 100, WINDOW_MS = 1_000;       // pool requests per tenant per window

async function handle(tenantId: string, sql: string, run: Run) {
  const place = catalog.get(tenantId);
  if (!place) throw new Error("unknown tenant");
  if (place.model === "pool") {
    const now = Date.now();
    let w = used.get(tenantId);
    if (!w || now - w.start >= WINDOW_MS) used.set(tenantId, w = { start: now, count: 0 });
    if (++w.count > LIMIT) throw new Error("tenant over limit");
  }
  // In the pool, set the tenant for this transaction: a row policy filters
  // every query to this tenant, so a forgotten WHERE cannot leak another's rows.
  // The setting is transaction-local (true), so it and the query share one
  // transaction on one connection. The row policy (CREATE POLICY ... USING
  // (tenant = current_setting('app.tenant'))) must exist, with row level
  // security enabled on the table. The app role must not be the table owner,
  // a superuser or BYPASSRLS. A silo holds one tenant, so it needs no setting.
  const scope: [string, unknown[]][] = place.model === "pool"
    ? [["select set_config('app.tenant', $1, true)", [tenantId]]]
    : [];
  return run(place.dsn, [["begin", []], ...scope, [sql, []], ["commit", []]]);
}
type Run = (dsn: string, stmts: [string, unknown[]][]) => Promise<unknown>;
```

## In the wild
<!--meta block=wild-->

- **PostgreSQL row-level security** — Since 9.5 (2016); once enabled on a table, `CREATE POLICY` rules filter the rows that each query sees. {#wild-pg-rls}
- **Citus** — Open source, Microsoft-owned since 2019; distributes Postgres tables by one column, and its multi-tenant guide makes that column the tenant id. {#wild-citus}
- **Salesforce** — Current platform; many customer orgs on one instance share a database schema, and each row carries its owner's OrgID. {#wild-salesforce}
- **Azure SQL Database elastic pools** — generally available (GA) in 2016; many databases share pooled compute, which suits one database per tenant. {#wild-azure-sql-elastic-pools}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **isolation model per tenant tier** — Which tenants share tables, which get a schema or database, and which get a stamp. Size, price and compliance need usually decide.
- **per-tenant rate limit and quota** — The cap on requests, rows or storage one tenant may take from a shared part. Too loose lets a tenant crowd out others. Too tight throttles a real peak.
- **tenant-to-placement catalog** — What each tenant maps to (model, database, region). To move a tenant, copy its data, pause or replicate its writes until the copy is current, then change the row. Refresh any cached placement before writes resume.

### Signals to watch
<!--meta polarity=signal-->

- **latency and error rate per tenant** — Aggregates hide the one tenant being hurt, so break every key metric down by tenant.
- **share of shared resource by tenant** — Top tenants by database time, disk input and output, and connections. It shows a noisy neighbour before the other tenants complain.
- **queries run without a tenant context** — Any such query outside a named admin or migration path may return another tenant's rows; investigate each.

### Failure modes under load
<!--meta polarity=failure-->

- **cross-tenant data leak** — A query without the tenant filter, or a cache key without the tenant, returns another tenant's data.
- **noisy neighbour** — One tenant's load takes a shared database or queue and slows everyone on it.
- **per-schema migration drag** — A change must run in every schema or database, so thousands of tenants turn a deploy into a long rolling job.

### Readiness checklist
<!--meta polarity=check-->

- Enforce the tenant key below application code, such as a row policy, not only in queries
- Test isolation with two tenants, and include caches, queues and file paths
- Put a per-tenant limit on every shared resource
- Break every dashboard and alert down by tenant
- Keep a catalog so a tenant can move to a stronger model

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Scale Units & Stamps](../../../themes/scale-units-and-stamps.md) — The isolation models run from shared tables to a stamp per tenant, and a catalog lets you move a tenant between them. {#fluency-scale-units-and-stamps}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Partition Around Limits](../../../principles/partition-around-limits.md) — Partition around limits sizes each tenant's share to its own ceiling
- [Deployment Stamp](./deployment-stamp.md) — A stamp per tenant is the strongest isolation model.
- [Sharding](./sharding.md) — A shared pool can be sharded by the tenant key.
- [Defense in Depth](../../../principles/defense-in-depth.md) — Tenant isolation needs layers: edge identity, application context and a database row policy.
- [Rate Limiter](../resilience/rate-limiter.md) — A per-tenant limit caps what one tenant takes from a shared part.
- [Bulkhead](../resilience/bulkhead.md) — Separate pools per tenant class give the silo and bridge tiers their runtime isolation.
- [Identity providers](../../../comparisons/identity-providers.md) — Each identity product compared there picks its own tenant isolation: realms, organizations or one deployment per tenant.

**Prevents**

- [Noisy Neighbour](../../../hazards/noisy-neighbour.md) — Per-tenant limits and stronger isolation keep one tenant from draining shared resources.

**Implemented by**

- [Resource Organisation](../../../capabilities/resources.md) — An account, subscription or project per tenant is the silo model's billing and permission boundary.

<!-- relationships:end -->
