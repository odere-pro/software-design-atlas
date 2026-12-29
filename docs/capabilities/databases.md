---
title: Databases
description: "Relational, key-value, document and in-memory — what each cloud calls it, and what managed does not cover"
area: capabilities
owner: Oleksandr Derechei
tags: [persistence, cloud]
status: stable
aliases: [managed databases, DBaaS, cloud database, database as a service, NoSQL database service]
solves: [I know the AWS database service but not what it is called on Azure or Google Cloud, we moved to a managed database and the slow queries are still slow, our application keeps running out of database connections and adding replicas makes it worse, I cannot compare two clouds database bills because they are not priced in the same unit, the PostgreSQL extension we depend on is not available on the managed service]
asks: ["How do I match RDS, DynamoDB and ElastiCache to their equivalents at Microsoft and Google?", "Which hosted storage engines do AWS, Azure and GCP each offer for tables, documents and key lookups?", "If a cloud company runs my database for me, what do I still have to look after myself?", "What stays our responsibility on RDS, Cloud SQL or Azure SQL: partition keys, connection pooling, version lag, failover retries?"]
---

# Databases

The database engines a cloud runs for you, what each one is for, what every provider calls it, and which hard problems it already solves.

## What the cloud gives you here
<!--meta block=description-->

Every cloud rents you database engines it runs for you: relational, key-value, document, wide-column and in-memory. You pay the provider to handle failover, backups, patching and disk growth, while you keep the schema, the queries and the access pattern. Most relational and in-memory engines port, because they share common SQL dialects and cache protocols. Many key-value, document and wide-column stores have their own API. The bill, version lag and connection limits never port.

## Explained
<!--meta block=explain-->

Choose by the access pattern you can guarantee, not by the data. If every query is known and names one record, a key-value store keeps its speed at any size. If queries are open-ended, or someone will write new ones next quarter, take the relational engine. It can join and filter on any column, so it can answer a new question. Those scans and joins need more memory and CPU than a lookup by key, so expect to pay for a bigger instance. A managed service does not choose your partition key, which decides whether one [hot partition](../hazards/hot-partition.md) takes all the traffic. It will not turn a query that runs once per row into one query. It bills you for a larger instance to run the extra queries.

- **Connection limits.** The limit often grows with instance size, and idle application copies still hold pools; put a connection pooler in front before you resize.
- **Version lag.** Supported versions and extensions trail the open-source release; check your extension list against the provider's catalogue at design time.
- **Failover pause.** Writes can fail for a minute or two, sometimes longer; make your client retry work that is safe to repeat for that long.

**Example.** A relational instance allows 100 connections. Each copy of your service keeps a pool of 10. At 8 copies you hold 80, and all is well. A traffic spike autoscales you to 12 copies, which want 120 connections, so 20 connections are refused while the database CPU sits at 20 percent. A bigger instance fixes it at a price. A pooler in transaction mode is usually cheaper: 12 copies connect to it, and it holds 30 real connections to the database. The cost is one more component and a small extra hop on every query. Transaction mode also breaks some session features, so test your driver first.

## The capabilities
<!--meta block=capabilities-->

- **Managed relational engine** — A standard open-source or commercial SQL engine on hardware the provider patches, backs up and fails over. Reach for it by default: joins, secondary indexes and multi-row transactions are there when you need them. A schema on an open-source engine moves to another provider with few changes, if the target offers the same version and extensions.
- **Key-value store** — A store that routes every request by a partition key and returns one item. You declare throughput, pay for each request or size a set of nodes, by product and mode. Use it for access patterns you can name in advance. Its latency holds as the table grows, because each request touches one partition.
- **Document store** — A store of self-describing records, usually JSON, indexed on fields inside the record with no fixed schema. Reach for it when the shape of a record varies by tenant or by version, and a relational table needs dozens of nullable columns.
- **[Managed in-memory cache](../patterns/caching/distributed-cache.md)** — A cluster that speaks a common cache protocol, run by the provider in its own tier. Every application instance sees the same entries. It keeps repeated reads off the database, at the price of entries that can be out of date.
- **[Read replicas](../patterns/distributed/coordination/replication.md)** — Asynchronous copies of the primary that serve reads and accept no writes. They buy read capacity and a warm promotion target. The price is replication lag: a read issued straight after a write can miss it.
- **[Automatic failover to a standby](../patterns/distributed/coordination/leader-election.md)** — A second copy in another availability zone that the provider promotes when the primary stops answering. It turns a dead machine from a long outage into a short one, usually a minute or two and sometimes longer. Two jobs stay yours. On most services you must turn the standby on and pay for it. Your client must also retry for that long and not give up.
- **[Point-in-time restore](../patterns/distributed/coordination/write-ahead-log.md)** — Continuous archiving of the engine's write log. From a backup and that log the provider builds a new database. It holds the data as it stood at a chosen time inside the retention window. The original stays as it is, and writes after the chosen time are missing from the new one. After a bad migration or a wrong `DELETE`, copy the lost rows back or move the application to the new database. Replicas do not help there, because they copy the mistake.
- **Cloud-native scale-out relational** — A relational engine whose storage is a distributed service rather than a disk on the instance. Replicas attach to the same storage instead of copying it, so it is fast to add a reader and to recover from a failure. The price is usually a storage layer that only one provider runs.
- **Scale-to-zero relational** — A relational tier billed by consumption that suspends itself when idle and resumes on the next connection. Use it for development environments and low-traffic services with long quiet periods. You still pay for storage during a pause. The resume usually takes up to a minute. Depending on the product, the first connection waits for it or fails with an error, so make your client keep retrying.
- **Wide-column store** — A store of sparse rows grouped into column families and kept sorted by key, built for sustained write rates and range scans. Some engines sort the whole table by row key. Others hash the partition key and sort only within one partition, so a range scan cannot cross partitions. Reach for it for time series and event data, where you read a span of keys rather than one item by name.
- **[Change stream off the primary](../patterns/distributed/coordination/change-data-capture.md)** — A feed of committed writes that other systems consume without querying the tables. The order usually holds for one key or one partition, not across the whole database. It keeps a search index, a cache or a downstream service current without a nightly job or a dual write in your code. Check that the feed carries deletes. If its default mode leaves them out, a search index keeps the deleted records.
- **Globally distributed strongly consistent relational** — A relational engine that spreads across regions and still orders transactions consistently for every reader. It buys you one logical database across continents. The price is write latency, and a schema whose keys you must design to spread the writes.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Managed relational, open-source engines | Amazon RDS | Azure Database for PostgreSQL, Azure Database for MySQL | Cloud SQL | [PostgreSQL](../comparisons/relational-databases.md), MySQL |
| Managed relational, SQL Server | RDS for SQL Server | Azure SQL Database, Azure SQL Managed Instance | Cloud SQL for SQL Server | Babelfish for PostgreSQL (understands T-SQL) |
| Cloud-native scale-out relational | Amazon Aurora | Azure SQL Database Hyperscale, Azure HorizonDB (PostgreSQL) | AlloyDB for PostgreSQL | Neon |
| Key-value store | Amazon DynamoDB | Azure Cosmos DB, Azure Table Storage | Bigtable (wide-column, used for key lookups) | [Redis](../comparisons/key-value-stores.md), Valkey |
| Document store | Amazon DocumentDB | Azure DocumentDB (MongoDB-compatible), Azure Cosmos DB | Firestore | FerretDB, MongoDB (SSPL) |
| Managed in-memory cache | Amazon ElastiCache | Azure Managed Redis (replaces Azure Cache for Redis, retiring September 2028; its Enterprise tiers retire March 2027) | Memorystore | Valkey, Memcached |
| Read replicas | RDS read replicas | Azure Database for PostgreSQL read replicas, Azure SQL Database active geo-replication | Cloud SQL read replicas | PostgreSQL streaming replication |
| Point-in-time restore | RDS point-in-time restore | Azure SQL Database and Azure Database for PostgreSQL point-in-time restore | Cloud SQL point-in-time recovery | PostgreSQL WAL archiving |
| Scale-to-zero relational | Aurora Serverless v2 (minimum capacity set to 0) | Azure SQL Database serverless (the first connection to a paused database fails, so retry) | AlloyDB Express (preview) | Xata (self-hosted PostgreSQL) |
| Wide-column store | Amazon Keyspaces | Azure Managed Instance for Apache Cassandra | Bigtable | Apache Cassandra |
| Change stream off the primary | DynamoDB Streams, AWS DMS ongoing replication (from Amazon RDS) | Cosmos DB change feed (the default mode leaves out deletes), logical decoding in Azure Database for PostgreSQL | Spanner change streams, Bigtable change streams, Datastream (from Cloud SQL) | Debezium |
| Automatic failover to a new primary | RDS Multi-AZ failover, Aurora failover | zone-redundant Azure SQL Database, zone-redundant high availability in Azure Database for PostgreSQL | Cloud SQL high availability | Patroni (PostgreSQL), Percona's fork of Orchestrator (MySQL) |
| Materialized view maintained by the engine | Amazon Redshift materialized views | Azure Data Explorer materialized views; Azure Synapse dedicated SQL pool, for existing pools | BigQuery materialized views | RisingWave |
| Globally distributed strongly consistent relational | Amazon Aurora DSQL | no first-party equivalent | Spanner | CockroachDB (source-available), YugabyteDB |
| Managed data warehouse | Amazon Redshift | Microsoft Fabric Warehouse | BigQuery | ClickHouse |
| Database migration | AWS Database Migration Service | Azure Database Migration Service | Database Migration Service | pgloader (one-time load into PostgreSQL) |
| Cache that reads and writes through to the database | Amazon DynamoDB Accelerator (DAX), read-through and write-through for DynamoDB | Azure Cosmos DB integrated cache | in-memory tier of Bigtable (Enterprise Plus edition; a write refreshes the cached row, but does not add one) | Hazelcast, Apache Ignite |
| Automatically sharded database | Amazon DynamoDB | Azure Cosmos DB | Spanner | MongoDB sharding (SSPL); Vitess (you choose the shard ranges and start each reshard) |
| Conditional write | DynamoDB condition expressions | Cosmos DB ETag with If-Match | Bigtable check-and-mutate | etcd transactions |
| Distributed lock and lease | DynamoDB Lock Client (library over conditional writes) | Azure Blob Storage leases | no first-party equivalent; build one on Cloud Storage generation preconditions | etcd, Apache ZooKeeper, Consul (source-available) |
| Approximate distinct count | Amazon Redshift HLLSKETCH, ElastiCache PFCOUNT | Azure Data Explorer hll() and dcount_hll() | BigQuery HLL_COUNT functions | Valkey PFADD and PFCOUNT, Apache DataSketches |
| Connection pooler | Amazon RDS Proxy | built-in PgBouncer in Azure Database for PostgreSQL (not on the Burstable tier) | Cloud SQL Managed Connection Pooling (Enterprise Plus edition) | PgBouncer |

## Choosing between them
<!--meta block=choosing-->

Start from the managed relational engine and justify anything else. It answers questions nobody has written yet, it holds the constraints in one place, and most engineers already know it. Ask one question first, and it is not about scale: can you name every access pattern in advance? If you can, and each read goes by a key, a key-value store fits. If you cannot, stay relational. The table below gives the other reasons to leave, such as records that differ per tenant.

| If you need… | Choose | Because |
| --- | --- | --- |
| A default store for a new service | Managed relational engine | It can answer a question you add later. On an open-source engine, most of the schema moves with you |
| Fixed access patterns over an unbounded item count | Key-value store | Every request is routed by partition key, so latency does not move as the table grows |
| Records whose shape differs per tenant | Document store | Indexes fields inside the record, with no migration for every new field |
| Read traffic growing faster than writes | A cache first, then read replicas | Both add read capacity without a change to the primary. A cache serves repeated reads from memory; a replica also serves queries that differ each time |
| A dead machine to cost a minute or two rather than hours | Synchronous standby with automatic failover | Promotion is the provider's job; yours is a client that retries for as long as the failover takes |
| To recover from a bad migration or a wrong `DELETE` | Point-in-time restore | Builds a new database with the state from before the mistake. Writes made after that point are not in it |
| Time-series or event data at a sustained write rate | Wide-column store | Rows sorted by key make a scan of a key range cheap within a partition, and writes stay sequential |
| A development database idle most of the week | Scale-to-zero relational tier | Compute is billed only while the database is active, and storage always. The price is a resume delay |
| One logical database across continents | Globally distributed relational engine | Cross-shard transactions stay consistently ordered; every write waits for replicas in another region |

Make a separate decision about connections. On many managed engines the connection limit scales with instance size. Every application replica holds a pool even when idle, so autoscaling the application can use up every connection. Put a connection pooler between the two before you resize the database. If you resize first, you buy memory only to get more connections.

Managed does not mean tuned, and two faults stay yours. The first is a web page that runs one query per row: you fix it with one query that fetches the set. The second is a key-value table whose partition key has few distinct values. It concentrates traffic on a few partitions, and no instance class fixes that. You change the key, a [sharding](../patterns/distributed/routing/sharding.md) decision the provider does not make for you.

When a relational read path outgrows the primary, add a [cache](../patterns/caching/cache-aside.md) first, then replicas. If neither is enough, split the read model from the write model with [command query responsibility segregation (CQRS)](../patterns/architecture/cqrs.md). Watch the cache for a single [hot key](../hazards/hot-key.md): every request for it goes to one node, and sharding the cache does not spread one key.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A key-value store for lookups that always name one record** — Your session service holds 2 million live sessions. It reads and writes them by session ID only. Every query names one record, so a managed key-value store keeps its speed as the table grows. You still choose the partition key: a key with few distinct values concentrates traffic on [a few partitions](../patterns/distributed/routing/sharding.md), and no instance class fixes that.
- **A relational engine when the questions are still open** — Your order table has 20 million rows. Next quarter someone will ask for refunds by region and month. A relational engine answers that with one new query. The report scans every row. On the primary it would slow the checkout, so you run it on a read replica, at an illustrative 200 dollars a month. DynamoDB has no join or grouping, so there your code must add up the refunds.
- **A pooler before a resize when connections run out** — The instance allows 100 connections and each service copy pools 10. A spike scales you to 12 copies, and 20 connections are refused while database CPU sits at 20 percent. Put a connection pooler in transaction mode in front: the 12 copies connect to it, and it holds 30 real connections. The price is one more component and a small extra hop on every query, and some session features stop working.
- **Retries that last longer than a failover** — Your managed instance fails over to a standby, and writes fail for 90 seconds. The service puts each order on a queue and answers the user. A worker retries the write with backoff for up to three minutes. Each write carries a key, so a repeat lands once. The failover then shows up as a slow order instead of a lost one.

### Bad
<!--meta polarity=bad-->

- **Buying a bigger instance to fix refused connections** — Connections are refused at 12 service copies while database CPU sits at 20 percent. You resize, the refusals stop, and you now pay for compute the database does not use. A later spike hits the new limit the same way.
- **A key-value store chosen because the data looks simple** — You store 5 million orders by order ID. Each one looks like a plain key and value. Next quarter finance needs all orders unpaid for 30 days. No key names those orders, so you scan the whole table or build a second copy keyed for that query. Choose by the access pattern you can guarantee, not by the shape of the data.
- **Expecting the managed service to fix a query that runs once per row** — Your page lists 200 orders. It runs one query for each customer name. At an illustrative 2 milliseconds a query, that adds 0.4 seconds to every page load. The managed service does not merge the queries, and a bigger machine still runs all 200. The fix is one query that fetches the set.
- **Designing around an extension the provider does not offer** — You build time-series tables on the TimescaleDB extension, then move to Amazon RDS for PostgreSQL. Its extension catalogue does not include TimescaleDB. The migration stalls while you rewrite the feature. Check your extension list against the provider's catalogue at design time.

## Use cases
<!--meta block=usecases-->

- **A team with no one to run a database at night** — Rent the engine. Keep only the schema, the queries and the access pattern. Turn on the standby: on Amazon RDS and Cloud SQL, automatic failover to another zone is an option. You give up control of version timing in exchange.
- **A workload you may move to another cloud** — Pick an engine that speaks PostgreSQL, MySQL or the Redis protocol, so your connection code ports. A [compatible engine](../comparisons/relational-databases.md) can still plan or lock differently, or refuse an extension, so test your extensions and slow queries on the target. Budget for the bill, version lag and connection limits.
- **A read-heavy service that must survive losing its primary** — Add a cache first, then [read replicas](../patterns/distributed/coordination/replication.md). Keep a standby with automatic failover for the primary. Check whether a replica serves reads or only waits to be promoted. Writes can still fail for a minute or two in a failover, so plan the client retry.
- **Hot reads on a slower database** — Put a managed in-memory store in front. Your code reads it first and fills it on a miss, which is [cache-aside](../patterns/caching/cache-aside.md). Watch for one hot key: every request for it goes to one cache node, and sharding the cache does not spread it.
- **Two writers updating the same record** — Two agents change one order's address at once. Use the store's conditional writes, so a write is rejected when the version you read has changed. That is [optimistic concurrency control](../patterns/distributed/coordination/optimistic-concurrency-control.md) without a lock. The losing writer rereads and tries again instead of silently overwriting.

## What does not port
<!--meta block=portability-->

- **The bill is not metered in the same unit**: Amazon RDS charges for an instance by the hour plus storage. Azure SQL Database can sell a bundled unit of CPU, memory and I/O, the database transaction unit (DTU). Azure Cosmos DB counts request units. Standard provisioned throughput bills the rate that you reserve, used or not. Serverless mode bills the units that you use. Bigtable on Google Cloud charges for nodes. You cannot compare two clouds from the instance size alone. Model the workload's real read and write rates, or the cost estimate for the move will be wrong.
- **Connection limits differ by provider**: each sets its own maximum per instance size. With 8 gigabytes of memory, PostgreSQL gets 400 connections by default on Cloud SQL and 859 on Azure. Amazon RDS computes its default from the memory of the instance. Read the figure for your instance class before you size the pool (see Explained for the pooler).
- **"Compatible with PostgreSQL" is an API claim, not a behaviour claim**: a compatible engine accepts the same wire protocol and much of the same SQL. It can still plan a query differently, lock differently, or refuse an extension you depend on. Test the extensions and the slow queries, not the connection.
- **Version support lags upstream by different amounts**: each provider certifies and retires major versions on its own schedule. PostgreSQL 18 came out on 25 September 2025. It reached Amazon RDS on 14 November, Cloud SQL on 20 November and Azure on 1 December. In December 2026, PostgreSQL 19 was out upstream, but Amazon RDS, Cloud SQL and Azure Database for PostgreSQL offered it only as a preview. If you depend on a feature of the newest release, check that the new provider supports it before you move.
- **A cross-region replica is not always a readable replica**: the mode decides. A Cloud SQL cross-region replica and an Azure SQL Database geo-secondary serve reads. An Azure SQL secondary designated as a license-free standby does not take your read workload. On Amazon RDS for Oracle, a read-only replica serves queries and a mounted one accepts no user connections. Read the mode before you plan to send traffic to the second region.
- **Failover is neither free nor instant**: promoting a standby drops open connections, and writes fail until it ends. Amazon RDS with one standby and zone-redundant Azure Database for PostgreSQL typically need 60 to 120 seconds. Cloud SQL needs about 60. Aurora usually needs less than 60 with a replica, and up to about 10 minutes without one. A large transaction can make it longer. Give the client retry with backoff on idempotent work. Do not hold a user's request open that long: fail fast, or queue the work. Let the health check tolerate the gap, or the platform restarts healthy application copies.
- **The concurrency primitive differs**: relational engines give you multi-row transactions, and most give you row locks. Key-value and document stores give you a [conditional write](../patterns/distributed/coordination/conditional-write.md) on one item. Limits on larger transactions differ. DynamoDB takes up to 100 items, Azure Cosmos DB up to 100 operations on one partition key, and Bigtable one row. Logic that was a transaction becomes an [optimistic retry loop](../patterns/distributed/coordination/optimistic-concurrency-control.md), and you must decide what the application does when it loses.
- **You usually do not get superuser**: Amazon RDS, Cloud SQL and Azure Database for PostgreSQL withhold PostgreSQL superuser and give you a weaker admin role. Extensions, some system settings and filesystem access are then available only where the provider allows them. Find a replacement for every runbook step that needs superuser before the migration, not during it.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [CQRS](../patterns/architecture/cqrs.md) — Split the read model from the write model once a cache and read replicas no longer carry the reads.
- [Write-Ahead Log](../patterns/distributed/coordination/write-ahead-log.md) — Point-in-time restore archives the engine's write log and replays it into a new database, up to a chosen time.

**Generalizes**

- [Key-value & cache stores](../comparisons/key-value-stores.md) — The key-value slice of this capability, argued product by product.
- [Search engines](../comparisons/search-engines.md) — Compares engines for a search index that sits beside the database and that a change stream can keep current.
- [Relational databases](../comparisons/relational-databases.md) — Which SQL engine sits inside the managed service, and what each commits you to.

**Implements**

- [Replication](../patterns/distributed/coordination/replication.md) — Read replicas and automatic failover are the managed form of this.
- [Leader Election](../patterns/distributed/coordination/leader-election.md) — Automatic failover uses leader election, which the provider runs for you.
- [Distributed Cache](../patterns/caching/distributed-cache.md) — Managed Redis and Memcached implement this pattern.
- [Change Data Capture](../patterns/distributed/coordination/change-data-capture.md) — Change streams and change feeds emit row changes as events that other systems read.
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — Some managed warehouses keep these up to date for you.
- [LSM Tree](../patterns/distributed/coordination/lsm-tree.md) — Wide-column stores are log-structured merge (LSM) engines you rent, with compaction running without you scheduling it.
- [Quorum & Consensus](../patterns/distributed/coordination/quorum-consensus.md) — A globally consistent relational service commits through a replica majority, so each write waits for that round trip.
- [Cache-Aside](../patterns/caching/cache-aside.md) — The managed in-memory cache is the store your application code reads aside and fills on a miss.
- [Read-Through](../patterns/caching/read-through.md) — A managed cache that loads missing entries from the database for you implements this pattern.
- [Write-Through](../patterns/caching/write-through.md) — A managed cache that writes each update to the database before it acknowledges implements this pattern.
- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — The store rejects a write when your stated condition no longer holds.
- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — Conditional writes and version tags give you optimistic concurrency without a lock.
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — Lease-backed locks are available as a library, a blob lease or a coordination service.
- [Lease](../patterns/distributed/coordination/lease.md) — Blob leases and coordination-service leases hand out time-limited ownership.
- [HyperLogLog](../patterns/distributed/coordination/hyperloglog.md) — Warehouses and in-memory stores count distinct values approximately in small, fixed memory.
- [Sharding](../patterns/distributed/routing/sharding.md) — These stores split data across partitions by key without you choosing the shard map.
- [Outbox](../patterns/distributed/coordination/outbox.md) — A change stream can relay committed outbox rows to a broker
- [Unique ID Generation](../patterns/distributed/coordination/unique-id-generation.md) — PostgreSQL 18 generates time-ordered version 7 UUIDs with a built-in function, so a key column can default to one.
- [Failover](../patterns/distributed/coordination/failover.md) — A managed standby that the provider promotes when the primary fails implements this pattern.

<!-- relationships:end -->
