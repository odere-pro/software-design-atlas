# Worked fixes on comparison pages

Each one has the fault, the change and the reason. Commits 93f1c63 and fe6e95b hold the
`message-brokers` fixes in full.

## A cell that merges two behaviours

- **Fault:** the NATS cell of "Adding throughput" said "More subscribers, or a queue group". Each
  plain subscriber gets its own copy, so more of them multiply the work.
- **Change:** "More subscribers in one queue group".
- **Reason:** the cell must answer its criterion. The wrong half was true for fan-out, which is another row.

## An absolute in a relation note

- **Fault:** the note to Idempotency said "Delivery is at least once on every contender". The
  matrix says that NATS core is at most once.
- **Change:** "on every contender but NATS core", in `relations.json`, then `make gen`.
- **Reason:** the page was right and its generated block was not. No edit of the page can fix that.

## Advice that builds a single point of failure

- **Fault:** "Run one server per cluster, and enable JetStream only where a message must survive a
  restart."
- **Change:** "One server has no failover, so run three where one must be able to fail."
- **Reason:** the reader who follows the line gets an outage. The number comes from the NATS clustering documentation.

## A walk that contradicts the matrix

- **Fault:** `choosing` gave replay as a reason to leave the cloud's service for Kafka. The matrix
  shows three cloud services that keep records.
- **Change:** "For replay alone, try your cloud's own log first: Kinesis, Event Hubs, or Pub/Sub with
  retention set. Each caps retention, so check that the cap covers the history you need."
- **What was still wrong:** the next reader asked for the caps. With web search, write them: a cap
  that decides the choice is a fact for the matrix.

## A library that does not do what the sentence says

- **Fault:** Solid Queue stood in a list of job libraries that "commit with the business data". Its
  default setup uses a separate database.
- **Change:** the name left the list.
- **Reason:** the claim was true for the other two. One wrong name is cheaper to remove than to explain.

## A fix that made the advice wrong

- **Fault:** the exit example on `object-stores` was too flat.
- **First change:** "Move everything and stop using the old store, and AWS, Azure and Google waive the
  fee."
- **What it broke:** the old text said "the old cloud". Azure waives the fee only when you cancel your
  subscriptions, so a reader who leaves only the store still pays.
- **Last text:** "Leave for good, and AWS, Azure and Google waive the fee. Ask first and read the
  terms: AWS wants two months' notice, and Azure usually wants every subscription cancelled."
- **Reason:** the terms page decides, and a fresh checker found it. The writer had read the FAQ.

## A durability cell without its default

- **Fault:** SeaweedFS, "Replication configured per volume". The default is one copy.
- **Change:** "One copy by default; set replication per volume."
- **Reason:** the reader who installs it and changes nothing loses data with one disk.

## A cost with no tool against it

- **Fault:** SQLite "removes the backups", then, after the first fix, "every write since the last
  backup is gone". Both left the reader with half of the answer.
- **Change:** the cost stays, and one sentence follows: "Litestream narrows that loss: it copies changes
  to object storage every second."
- **Reason:** a well-known tool changes how a reader weighs the cost.

## A missing product, with no new column

- **Fault:** readers asked for TiDB, YugabyteDB and RustFS.
- **Change:** "YugabyteDB, which speaks PostgreSQL, and TiDB, which speaks MySQL, are Apache-2.0, so
  self-hosting either costs no license fee."
- **Reason:** one sentence gives the name, the license and the use. The owner decides on a column.

## An add-on that the managed service does not run

- **Fault:** the page sends the reader to managed PostgreSQL, then to Citus for write growth.
- **Change:** "Azure runs Citus for you as elastic clusters; Amazon RDS, Aurora and Google Cloud SQL do
  not offer it."
- **Reason:** two correct pieces of advice can exclude each other.
