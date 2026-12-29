---
title: Relational databases
description: "Which SQL engine to run — the license, the scale story and who operates it for you"
area: comparisons
owner: Oleksandr Derechei
tags: [persistence, throughput, cloud]
status: stable
aliases: [postgres, postgresql, mysql, mariadb, sqlite, cockroachdb, rds, aurora, rdbms, sql database, relational database, cockroach, distributed sql, alloydb, cloud sql]
solves: [I cannot choose a database engine for a new service and the options all look alike, we have outgrown a single database node and writes are the bottleneck, which managed database will not lock us into one cloud, I cannot tell whether one big database server will do or we must spread data over many, the database license changed and now we may owe money for it]
asks: ["How do I decide between PostgreSQL, MySQL, SQLite and CockroachDB for a new application?", "Which open source SQL engines have permissive licenses, and which does every major cloud offer as a managed service?", "Which database with tables should I start with for my first app, and is a single file enough?", "When do Citus or Vitess sharding, or a distributed engine such as CockroachDB, make sense for growing transactional writes?"]
---

# Relational databases

The open and source-available SQL engines to pick between: PostgreSQL, MySQL, MariaDB, SQLite and CockroachDB. It covers what each license and scaling story commits you to, and which engines the clouds run for you.

## What this compares
<!--meta block=description-->

Every engine here gives you tables, joins and a transaction that either commits whole or not at all, so the choice is not about SQL. It is about the license you inherit, what happens when one machine stops being enough, and who runs it. SQLite runs inside your process in one file: no network hop, but one writer at a time. This page omits the commercial SQL Server and Oracle Database; the [managed databases](../capabilities/databases.md) page covers cloud services.
## Explained
<!--meta block=explain-->

Start with PostgreSQL, since its license is permissive and every major cloud offers it as a managed service. Choose MySQL when your team and runbooks already know it. SQLite is a database file inside your own process. Choose it when one machine is enough and writes can take turns, because only one runs at a time. Consider a distributed engine such as CockroachDB last.

- **Replicas lag the primary.** They add read capacity, so send a user's reads to the primary briefly after that user writes.
- **Sharding routes every query by key.** It adds write capacity; Citus (PostgreSQL, AGPLv3) or Vitess (MySQL, Apache-2.0) runs the routing, or you build it.
- **Distributed SQL slows every write.** It splits the data for you, but each commit waits for several nodes.

**Example.** Take illustrative limits for one PostgreSQL server: 5,000 writes and 15,000 reads a second. Writes are 2,000, so one primary holds them. Reads are 20,000, so you add 2 replicas that take 10,000 each. Add a third to survive losing one. They lag the primary by about 1 second. A user saves a profile, the page reloads from a replica, and the old profile shows. The fix is to read from the primary for 5 seconds after that user's write. If 5% of the reads follow a write, the primary serves 1,000 reads a second on top of its writes.

## The contenders
<!--meta block=contenders-->

- **PostgreSQL** — The strict, extensible default, under the permissive PostgreSQL License. Every major cloud runs it for you: Amazon RDS (Relational Database Service) and Aurora, Azure Database for PostgreSQL, and Google Cloud SQL and AlloyDB. Each major version gets five years of fixes, so start on the newest one that your cloud and extensions support. Version 19 came out in November 2026; 15, the oldest still supported, ends in November 2027. Citus, the Microsoft-owned extension that shards it, is AGPLv3 (Affero General Public License). Change Citus and serve users with it, and you owe them its source. Azure runs Citus for you as elastic clusters; Amazon RDS, Aurora and Google Cloud SQL do not offer it.
- **MySQL** — GPLv2 and owned by Oracle. Its default storage engine is InnoDB, and its replication is mature. Running MySQL behind your own service adds no license duty. Shipping it inside a closed-source product does: release that source, or buy a commercial license from Oracle. Amazon RDS and Aurora, Azure Database for MySQL and Google Cloud SQL offer it managed, and Oracle sells its own service, HeatWave. Start on 9.7 LTS (long-term support), or on 8.4 LTS where your cloud does not offer 9.7. Version 8.0 reached end of life in April 2026.
- **SQLite** — Public domain, from a team led by Richard Hipp. It runs inside your process, with no server to operate: the database is a file your application opens. The price is no standby. Lose the machine or its disk, and the application is down and every write since the last backup is gone. Litestream narrows that loss: it copies changes to object storage every second. Cloudflare D1 is a managed database with SQLite's SQL.
- **MariaDB** — The GPLv2 fork of MySQL, mostly compatible and diverging in features. The non-profit MariaDB Foundation keeps the code open, and the company MariaDB plc writes most of the code and sells an enterprise edition. Of the three major clouds, only Amazon RDS runs it as its own engine; MariaDB plc sells MariaDB Cloud on all three. Start on the 11.8 or 12.3 long-term release, because 10.6 reached end of life in July 2026.
- **CockroachDB** — Distributed SQL from Cockroach Labs that speaks the PostgreSQL wire protocol and keeps serving when a node disappears. Since November 2024 you self-host it under a source-available enterprise license. Under $10M annual revenue, parent and affiliates included, the license is free. You renew it each year and must send telemetry, or the cluster is throttled. Above that you pay. CockroachDB Cloud, the vendor's managed service, includes the license and bills for compute and storage, whatever your revenue.

## How they compare
<!--meta block=matrix-->

| Criterion | PostgreSQL | MySQL | MariaDB | SQLite | CockroachDB |
| --- | --- | --- | --- | --- | --- |
| License | PostgreSQL License, permissive | GPLv2, Oracle-owned; in a closed product, release the source or buy a commercial license | GPLv2 fork; in a closed product, release the source | Public domain | Source-available, enterprise license; the free key is renewed each year |
| What you run | A server process | A server process | A server process | A library in your process | A cluster of nodes |
| Write scale past one node | Split the data yourself, or run Citus (AGPLv3, Microsoft-owned) | Split the data yourself, or run Vitess (Apache-2.0) | Split the data yourself, or run MariaDB's Spider engine, which has no failover of its own | None: one writer at a time, on one machine | Any node accepts writes; the data is split across nodes for you |
| Managed by the big three clouds | All three | All three | Amazon RDS only; Azure Database for MariaDB retired in September 2025. The vendor runs MariaDB Cloud | No server to manage; outside the three, Cloudflare runs D1 | None of the three; the vendor runs CockroachDB Cloud |
| Extension ecosystem | Widest: PostGIS, pgvector | Plugins, narrower; spatial types built in, no vector distance function in MySQL itself; some managed services add one | Plugins, narrower; spatial and vector types built in | Small; an optional module indexes spatial data, vector search needs a loadable extension | No loadable PostgreSQL extensions; spatial and vector types built in |
| What compatibility buys you | Most drivers also connect to CockroachDB | Its clients also connect to MariaDB and TiDB | MySQL clients connect; features differ more with each version | The same file opens on other operating systems | PostgreSQL drivers connect; some SQL needs changes |
| Self-hosted ops burden | Backups are yours; automatic failover needs a separate tool, such as Patroni | Backups are yours; MySQL's InnoDB Cluster, three servers or more, fails over automatically | Backups are yours; MariaDB's Galera Cluster, the separate package `mariadb-server-galera` since 12.3, keeps taking writes while most nodes are up | Back up one file through the backup API; no standby, so a lost disk loses the writes since then | Failover and rebalancing are automatic; backups, upgrades and load balancing are yours |
| Reads at scale | Async replicas by default; reads can be stale | Async replicas by default; reads can be stale | Async replicas by default; reads can be stale | Local reads with no lag, on one machine only | Strong by default, from the replica that leads that slice of data (a range); a query can accept a nearer, slightly stale copy |
| Transactions spanning regions | One primary; writes from other regions are slower | One primary by default; writes from other regions are slower | One primary by default; writes from other regions are slower | None: one file on one machine | Each commit waits for a quorum of copies; distant copies slow it |
| License cost as you grow | Free at any size | Free, unless a closed product needs the commercial license | Free at any size | Free at any size | Self-hosted: free under $10M annual revenue, paid above; the cloud service's price includes it |

## Choosing between them
<!--meta block=choosing-->

Use PostgreSQL unless you can name a requirement it does not meet. The license is permissive, and every major cloud runs it for you. Geospatial or vector search usually arrives as an extension, not a second datastore to operate.

Choose MySQL when the team, the ORM (object-relational mapper) and the runbooks are already there. That familiarity outweighs most features you gain by switching. The exception is one that you need and your MySQL service lacks, such as a vector distance function. If you still run 8.0, upgrade to 8.4 LTS first, because you cannot upgrade from 8.0 to 9.7 directly. Then move to 9.7 LTS where your cloud offers it. Choose MariaDB when you want the MySQL you know without Oracle as its owner. Do not count on it staying compatible with MySQL.

Choose SQLite when the whole database fits on one machine and its writes can take turns. You have no server to run, and a backup is one file, copied through SQLite's backup API or `VACUUM INTO`. There is no standby, so choose a backup interval whose writes you can afford to lose.

Take CockroachDB only when you need writes in more than one region with full SQL. If one write region is enough, use replication, or sharding if writes outgrow one primary. [Replication](../patterns/distributed/coordination/replication.md) adds read capacity and a standby you can promote. [Sharding](../patterns/distributed/routing/sharding.md) adds write capacity, but you must route every query by key. Distributed SQL does both for you, but each commit is slower.

Compare the license bill before you pick a distributed engine. Self-hosting CockroachDB needs a paid license above $10M annual revenue. YugabyteDB, which speaks PostgreSQL, and TiDB, which speaks MySQL, are Apache-2.0, so self-hosting either costs no license fee. Their makers also sell each as a managed service: Yugabyte sells YugabyteDB Aeon, and PingCAP sells TiDB Cloud. Self-hosting Google Spanner commercially, as Spanner Omni, needs a paid agreement. Amazon Aurora Distributed SQL (DSQL) is available only as a managed service.

Cloud-built engines are a separate option. Aurora speaks PostgreSQL or MySQL, and AlloyDB speaks PostgreSQL. Both replace the storage layer, which gives failover and storage scaling that are hard to reproduce on your own hardware. Azure SQL Database runs the Microsoft SQL Server engine, so moving to it from PostgreSQL or MySQL is a migration.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Start a new service on PostgreSQL** — A booking service must save a booking and its payment together, or neither. It expects 200 writes and 1,000 reads a second, which one primary holds. The PostGIS extension adds a search for venues near a point, so you run one system, not two.
- **Read from the primary for 5 seconds after a user writes** — Reads hit 20,000 a second. One server answers about 15,000, so you add 2 replicas, or 3 to survive losing one. They lag about 1 second. Without routing, a user saves a profile and the reload shows the old one. Send that user's reads to the primary for 5 seconds after the write. Budget the extra load: 1,000 reads a second if 5% of reads follow a write.
- **Ship SQLite inside a single-writer tool** — A desktop photo catalog holds 50,000 records, and one person edits it. SQLite runs in the tool's own process, so there is no server to install. A backup becomes one file, taken with SQLite's backup API or its vacuum-into command, never a plain copy of the live file. You accept one writer at a time and no standby.
- **Keep MySQL where your team already runs it** — An order system takes 800 writes a second on one MySQL primary. Its runbooks and alerts are written for MySQL. Stay on a supported release such as 8.4 LTS. Moving to PostgreSQL means retraining the team, and the load does not need it.

### Bad
<!--meta polarity=bad-->

- **Choose CockroachDB for an app in one region** — An invoicing app takes 300 writes a second, all from one region. It has no use for multi-region writes, yet each commit still waits for several nodes. Use one PostgreSQL primary with replicas until writes in more than one region are a real requirement.
- **Put many concurrent writers on one SQLite file** — SQLite allows one writer at a time. A web app with dozens of request handlers writing at once queues them behind each other, and latency climbs with traffic. Short writes that can wait their turn are fine, from one process or several. Move to a server engine when writers cannot wait in line.
- **Shard to fix a read bottleneck** — The primary takes 2,000 writes a second against a 5,000 limit. Reads run at 20,000, past the 15,000 one server answers. Sharding adds write capacity you do not need, and makes you route every query by key. Add 2 read replicas instead, at 10,000 reads each, or 3 to survive losing one.

## Use cases
<!--meta block=usecases-->

- **A new project with no database yet** — You need tables, joins and atomic transactions and have no engine to inherit. Use PostgreSQL unless you can name a requirement it does not meet.
- **An app on one machine whose writes can take turns** — A desktop tool or a small service keeps its data in one file. SQLite removes the server and the connection pool. It has no standby, so a lost disk loses every write since the last backup.
- **Reads outgrow one primary while writes still fit** — Add replicas to carry the reads. Replicas lag. After a user writes, send that user's reads to the primary for longer than the lag, such as 5 seconds for a 1-second lag.
- **Writes outgrow what one primary can take** — Split the data by key across machines to add write capacity. Every query must then find its shard, so build the routing or run Citus (AGPLv3) for PostgreSQL or Vitess (Apache-2.0) for MySQL. Check first that your managed service offers it.
- **Users in several regions write the same data with full SQL** — Use distributed SQL such as CockroachDB. Replicas add no second write region, and sharding restricts joins and transactions across shards. The price is a quorum round trip on each commit, plus a license fee if you self-host CockroachDB past $10M annual revenue.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Sharding](../patterns/distributed/routing/sharding.md) — PostgreSQL, MySQL and MariaDB take writes on one primary by default; splitting the data by key adds write capacity

**Specializes**

- [Databases](../capabilities/databases.md) — The engines behind the managed relational offerings — license, scale story and who runs them for you.

**Implements**

- [Quorum & Consensus](../patterns/distributed/coordination/quorum-consensus.md) — A transaction spanning regions costs a quorum round trip per commit, which is the price of accepting writes in more than one region.
- [Write-Ahead Log](../patterns/distributed/coordination/write-ahead-log.md) — PostgreSQL, MySQL, MariaDB and CockroachDB record each change in a log before they write the changed data page to disk; SQLite does so only in its optional WAL mode, and otherwise recovers from a rollback journal. That log makes crash recovery possible. PostgreSQL also replicates from it; MySQL and MariaDB replicate from a separate binary log, and CockroachDB from its Raft log.
- [Replication](../patterns/distributed/coordination/replication.md) — PostgreSQL, MySQL and MariaDB serve reads from lagging replicas; SQLite has none, and CockroachDB reads are strong unless a query asks for a slightly stale follower read.

<!-- relationships:end -->
