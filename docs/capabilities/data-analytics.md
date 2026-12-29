---
title: Data & Analytics
description: "Lake, pipeline, warehouse and model layer — and what every cloud calls each stage"
area: capabilities
owner: Oleksandr Derechei
tags: [data-modeling, data-access, read-optimization, transformation, cloud]
status: stable
aliases: [analytics, big data, data platform, data warehouse, data lake, ETL, lakehouse, business intelligence]
solves: [I know the AWS analytics service but not what Azure or Google Cloud call it, our dashboards run straight against the production database and checkout gets slow every morning, the same report costs pennies on one cloud and hundreds on another and nobody can explain why, we want to move the warehouse and nobody can tell me whether the data comes with it, every new question means a ticket for an engineer to write another job]
asks: ["How do I build reporting on a cloud, from event ingestion to dashboards, and which service does each step?", "What are the cloud services called that collect raw events, reshape them and answer business questions?", Which cloud tools help me turn piles of sales records into charts for my boss?, "Should we buy a bundled platform or assemble ingestion, transformation and a query engine billed per byte scanned?"]
---

# Data & Analytics

The pipeline from raw events to answers. It covers where the data lands, what reshapes it, what queries it and the search and model layer on top. It also names what each cloud calls every stage and which parts you cannot take with you.

## What the cloud gives you here
<!--meta block=description-->

Data analytics (data lake, pipeline, warehouse and model layer) turns raw events into answers for dashboards, reports and models. You buy a pipeline, not a product. Events land in cheap storage and jobs reshape them. A query engine answers questions, and a search and model layer sits on top. The file format you keep your data in sets much of the price of leaving.

## Explained
<!--meta block=explain-->

Your product database is built for writes, so you ask your questions of a separate copy built for scanning. That is the split between a write model and a read model that [command query responsibility segregation](../patterns/architecture/cqrs.md) makes inside one service. Here the split is spread across rented stages. Decide on three things. The best choice for one can hurt another. Freshness: a nightly load is one job you can re-run, so buy a lag of seconds only where someone acts within seconds. Query shape: engines that bill by bytes scanned reward a few big scheduled scans, so price your real query mix, not the per-terabyte headline. File format: it outlasts the rest. Any engine that supports the format can read open column files in object storage, while a warehouse's private format turns leaving into a full export. Compare the assembled pipeline against a bundled platform, not one service against one service.

- **Fresh data.** A one-minute lag needs a change stream and consumers that cope with seeing a change twice; ask what an hour-old answer costs first.
- **Per-viewer scans.** Without a cache hit, each viewer's refresh is billed; precompute a summary table and accept data up to an hour old.
- **Private format.** Leaving a warehouse is a full export; keep the authoritative copy in open files and query it from the warehouse.
- **Bundled platform.** It needs fewer integrations and has one security model, but you can replace and customise fewer of its parts.

**Example.** Illustrative bytes-scanned price: 5 dollars per terabyte. A dashboard has 200 viewers, each refreshing 20 times a day, and each refresh scans 50 gigabytes. That is 200 times 20 times 50 gigabytes, or 200 terabytes a day, which costs 1,000 dollars. Instead, one scheduled query runs hourly and writes a small summary table that every viewer reads. The table keeps the columns that they filter on. The query scans 24 times 50 gigabytes, or 1.2 terabytes a day, which costs 6 dollars. The price you pay is freshness: the dashboard is up to an hour old.

## The capabilities
<!--meta block=capabilities-->

- **[Data lake storage](../patterns/distributed/routing/object-storage.md)** — Object storage holding raw and processed data as files, partitioned by date or tenant and usually written in a columnar format. It is usually the cheapest durable place to keep everything you might one day want to ask about. Most other stages read from it. An open table format adds a metadata layer over the files. It records the schema and which files form each version of a table, so several engines read the same rows.
- **Metadata catalog and governance** — A registry of which datasets exist, what columns they hold, who owns them and who may read them. Without it a lake becomes a folder of files nobody can find, and access control has to be re-invented inside every query engine separately.
- **[Batch extract, transform, load (ETL) and pipeline orchestration](../patterns/architecture/pipe-filter.md)** — Scheduled jobs that read from one place, reshape the rows and write them somewhere else. A scheduler knows which job depends on which. The scheduler is the part people underestimate: retries, backfills and the dependency graph become most of the work once you pass a handful of jobs.
- **[Distributed batch compute](../patterns/distributed/coordination/mapreduce.md)** — A managed cluster that splits a large dataset across many machines, runs your code on each piece and combines the results. Reach for it when the transformation needs real code or non-tabular data. If it is all SQL, the warehouse you already pay for does it with no second cluster.
- **Stream ingestion** — An append-only log, usually partitioned, that accepts events at high rate and holds them for a fixed retention window. It decouples producers from consumers, and its retention window limits how much history you can replay from the stream after a consumer bug.
- **[Stream processing](../patterns/concurrency/batching.md)** — A managed runtime that reads the log continuously and computes windowed aggregates, joins and enrichments as events arrive. Some runtimes handle one event at a time and others accumulate micro-batches. Waiting for a micro-batch to fill usually makes the answer less fresh.
- **Cloud data warehouse** — A columnar SQL engine with its own storage layout, tuned for scanning billions of rows and returning an aggregate. Analysts do most of their work here. Pricing models differ so much that the cheapest provider changes with the workload.
- **[Query-in-place over object storage](../patterns/messaging/scatter-gather.md)** — A SQL engine that reads lake files directly, with no load step and no cluster kept warm between questions. It fans the scan across workers and merges their partial results. It wins for occasional questions over data you already have, and usually loses to a loaded warehouse on hourly ones.
- **Business intelligence and dashboards** — A modelling layer plus a chart tool, so people who do not write SQL can ask bounded questions. Its real job is to fix one shared meaning for "active user", so two dashboards never disagree.
- **[Managed search and vector index](../patterns/ml/embeddings.md)** — A service that indexes documents for keyword search. It also stores vectors so you can retrieve by similarity rather than by exact term. A provisioned search cluster bills for the capacity you keep online, so a rarely queried index costs what a busy one does. A storage-priced vector store bills per gigabyte and per query, which suits that rarely queried index.
- **[Machine-learning training and deployment platform](../patterns/ml/feature-engineering.md)** — A managed environment for notebooks, training jobs, a model registry and an endpoint that serves predictions. It saves you work that is the same in each company: accelerator provisioning, experiment tracking and staged rollout. It is also the least portable thing in this category.
- **Foundation-model platform** — An API over hosted large models, with fine-tuning, grounding against your own data and safety filtering around them. You are renting inference capacity and a model you did not train. Three questions decide the purchase: token pricing, context limits and what the provider does with a prompt you send.
- **Retrieval, features, evaluation and agent services** — Services that sit on top of a model platform. Retrieval grounds answers in your documents. A feature store serves the same features to training and inference. Evaluation scores model output against a test set. A runtime runs a model in a tool-calling loop, with memory kept across sessions. A sandbox runs the code an agent writes, and a gateway exposes your APIs as tools. You buy them to avoid building plumbing, and some tie you to the provider's models or index formats.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Data lake storage | Amazon S3 | Azure Data Lake Storage | Cloud Storage | Ceph; [MinIO](../comparisons/object-stores.md)'s community repository is archived |
| Metadata catalog | AWS Glue Data Catalog, with AWS Lake Formation for permissions | OneLake catalog in Microsoft Fabric; Microsoft Purview Unified Catalog retires in November 2027 | Knowledge Catalog, formerly Dataplex Universal Catalog | Apache Polaris, Unity Catalog; Hive Metastore for older lakes |
| Batch ETL pipelines | AWS Glue | Azure Data Factory | Cloud Data Fusion | Apache Spark; dbt, for transforms inside the warehouse |
| Managed Spark | Amazon EMR | Azure Databricks | Managed Service for Apache Spark, formerly Dataproc | Apache Spark |
| Stream ingestion | Amazon Kinesis Data Streams | Azure Event Hubs | Managed Service for Apache Kafka; Pub/Sub, which has no partitions and orders by key only if you turn it on | [Apache Kafka](../comparisons/message-brokers.md) |
| Stream processing | Amazon Managed Service for Apache Flink | Azure Stream Analytics | Dataflow | Apache Flink |
| Cloud data warehouse | Amazon Redshift | Microsoft Fabric Warehouse; Azure Synapse Analytics, for existing pools | BigQuery | ClickHouse |
| Query-in-place over object storage | Amazon Athena | Fabric lakehouse SQL analytics endpoint; Azure Synapse serverless SQL pool | BigQuery BigLake tables | Trino, DuckDB |
| Business intelligence | AWS Quick Sight, in AWS Quick | Power BI | Looker; Data Studio, formerly Looker Studio | Apache Superset, Metabase |
| Managed search and vector search | Amazon OpenSearch Service; Amazon S3 Vectors | Foundry IQ, formerly Azure AI Search | Agent Search, formerly Vertex AI Search; Vector Search (Gemini Enterprise Agent Platform), for vectors only | [OpenSearch](../comparisons/search-engines.md) |
| ML training and deployment | Amazon SageMaker AI | Azure Machine Learning | Gemini Enterprise Agent Platform, formerly Vertex AI | Kubeflow, MLflow |
| Foundation-model platform | Amazon Bedrock | Microsoft Foundry Models | Model Garden (Gemini Enterprise Agent Platform) | vLLM, to serve open-weight models yourself |
| Managed retrieval for model grounding | Amazon Bedrock Knowledge Bases | Foundry IQ, formerly Azure AI Search | RAG Engine (Gemini Enterprise Agent Platform) | LlamaIndex, Haystack |
| Feature store | Amazon SageMaker Feature Store | Azure Machine Learning managed feature store | Feature Store (Gemini Enterprise Agent Platform) | Feast |
| Model and prompt evaluation | Amazon Bedrock Evaluations | Microsoft Foundry evaluation | Gen AI evaluation service (Gemini Enterprise Agent Platform) | MLflow |
| Managed agent runtime | Amazon Bedrock AgentCore | Microsoft Foundry Agent Service | Agent Runtime (Gemini Enterprise Agent Platform) | LangGraph |
| Managed agent memory | Amazon Bedrock AgentCore Memory | Microsoft Foundry Agent Service memory (preview) | Memory Bank (Gemini Enterprise Agent Platform) | Mem0, Letta |
| Sandboxed code execution for agents | Amazon Bedrock AgentCore Code Interpreter | Azure Container Apps dynamic sessions | Code Execution (Gemini Enterprise Agent Platform) | E2B |
| Managed MCP tool gateway | Amazon Bedrock AgentCore Gateway | Azure API Management MCP servers | Apigee MCP support | agentgateway, IBM ContextForge |
| Open table format on the lake | Amazon S3 Tables | OneLake Delta tables in Microsoft Fabric | Apache Iceberg managed tables in BigQuery; Iceberg tables in the Lakehouse runtime catalog | Apache Iceberg, Delta Lake |
| Pipeline orchestration on managed Airflow | Amazon Managed Workflows for Apache Airflow | Apache Airflow jobs in Microsoft Fabric | Managed Service for Apache Airflow, formerly Cloud Composer | [Apache Airflow](../comparisons/workflow-orchestrators.md) |
| Bundled analytics platform | Amazon SageMaker Unified Studio, one interface over separate AWS services | Microsoft Fabric | BigQuery, with notebooks, machine learning and governance | no direct open-source equivalent |

## Choosing between them
<!--meta block=choosing-->

Start from how fresh the answer has to be, then from how often the question gets asked. Batch is the default and should stay the default: land the raw files, transform on a schedule, query the result. A job you can re-run over yesterday is a job you can debug. Move a stage to streaming only when a person or a system acts on the answer within seconds. Expect to pay for streaming in operational complexity more than in compute.

| If you need… | Choose | Because |
| --- | --- | --- |
| Occasional questions over files you already have | Query-in-place engine | You pay per query and keep no cluster warm between them |
| The same questions every hour, from many people | Loaded data warehouse | Repeated scans over a tuned layout usually cost less than reading the raw files again |
| Transformations that are all SQL | Load raw, transform in the warehouse | The engine you already pay for does the work, with no second cluster to size |
| Transformations needing real code or non-tabular data | Managed Spark | Arbitrary code over partitioned data is the job it exists for |
| A dashboard that loads instantly for everyone | Precomputed aggregates, a [Materialized View](../patterns/distributed/coordination/materialized-view.md) per question | Each viewer reads a result computed once, not a join computed per viewer |
| An answer within seconds of the event | Stream processing over an ingestion log | A job that runs every hour gives an answer that is up to an hour old |
| One team, and nobody to run the plumbing | A bundled analytics platform | At that size, fewer connections to maintain are worth more than the best product for each stage |
| Several teams running several engines on one dataset | Open table format on the lake | Each engine that supports the format reads the same files. Name one engine that writes each table. Managed Iceberg tables in BigQuery accept writes only through BigQuery; Iceberg tables in Google's Lakehouse runtime catalog also accept them from Spark, Flink or Trino |

The unit a warehouse bills in decides your bill, and it is not the same unit everywhere. The first item under What does not port names the unit for each provider. A handful of large scheduled queries is usually cheapest under bytes scanned. A dashboard that refreshes for every viewer is usually cheapest under provisioned compute. The ranking flips when the workload does. Run your real query mix against each pricing model before you commit, because a price per terabyte alone does not predict your bill.

Freshness costs more than volume. Keeping a warehouse within a minute of the operational database means a [Change Data Capture](../patterns/distributed/coordination/change-data-capture.md) stream. Streaming on a partitioned log adds a partitioning decision: events are ordered only within a partition. The key you pick defines the ordering you get. It also decides whether one tenant's traffic piles onto one shard while its peers idle, the [Hot Partition](../hazards/hot-partition.md) hazard arriving through the ingestion layer. The [Streaming](../themes/streaming.md) theme covers the full design.

Do not buy the model layer, the machine learning (ML) part, as a separate thing. Training features come out of the same batch and streaming jobs that feed the dashboards. The classic failure is the training path and the serving path computing one feature two different ways. The model then scores well in tests and helps nobody in production, so [Evaluation](../patterns/ml/evaluation.md) has to span both. Prefer a platform that trains against your lake instead of one that wants its own copy, and keep each feature defined in exactly one place. [ML System Design](../themes/ml-system-design.md) covers how those pieces fit together. [Gen AI at Scale](../themes/genai-scale.md) covers the serving side once the model is a hosted one you rent.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **An hourly summary table behind a shared dashboard** — The 200 viewers each refresh 20 times a day, and each refresh scans 50 gigabytes. At 5 dollars per terabyte, those 200 terabytes cost 1,000 dollars a day. One scheduled query writes a small summary every hour instead, grouped by the columns that viewers filter on. It scans 1.2 terabytes a day, which costs 6 dollars. You pay for that saving with a dashboard up to an hour old.
- **Open column files as the authoritative copy** — A shop keeps 40 terabytes of order history as Parquet files in an Apache Iceberg table. Its warehouse queries that table in place. Later the team picks another engine in the same cloud that reads Iceberg, and moves none of the 40 terabytes. A warehouse's private format needs all 40 exported first. The team still rewrites its SQL.
- **A nightly load where nobody acts within the hour** — A finance report read each morning loads once a night. The load is one job, so a failed night is fixed by re-running it. You skip the change stream and its duplicate handling, because an answer from last night costs that reader nothing.

### Bad
<!--meta polarity=bad-->

- **Every viewer scans the raw table** — Each viewer sets other filters, so no result cache helps, and a bytes-scanned engine bills every refresh. In the example on this page that is 1,000 dollars a day for numbers that change hourly.
- **The warehouse private format holds the only copy** — A shop keeps 40 terabytes of order history only in the private format of its warehouse. To try another engine, it must first export all 40. The trial takes so much work that nobody runs it.
- **A one-minute lag for a weekly report** — The team builds a change stream and consumers that cope with seeing a change twice. The report is read once a week, so no one acts on the fresh data. You pay to run the stream for a freshness nobody uses.
- **Analytics queries run on the product database** — At nine each morning a report scans two years of orders. It runs on the database that takes new ones. The scan and the checkout share the same disks, so checkout is slow until the report ends. Ask your questions of a separate copy built for scanning instead.

## Use cases
<!--meta block=usecases-->

- **Reporting without loading the write database** — Your product database takes the writes, and analysts need to scan months of history. Land the events in cheap durable storage and query a separate copy, so the reports never slow the writes.
- **A dashboard many people refresh all day** — On a bytes-scanned engine every refresh is billed, unless a result cache answers it. A cache does not help when each viewer sets other filters. Write an hourly summary table, grouped by the columns viewers filter on, and accept data up to an hour old. Or price provisioned compute, which favours per-viewer refreshes.
- **A team that acts on a change within seconds** — Buy stream processing only here. Feed the processor from a change stream, and make consumers cope with seeing a change twice. On a partitioned log, pick a key that keeps one tenant's traffic off a single shard.
- **Keeping the way out open** — You expect to change query engine or provider later. Store the authoritative copy in open column files in object storage. A new engine that supports the format reads them with no export. A new provider still means copying every byte across.
- **One team, and nobody to run the plumbing** — Buy a bundled platform. At that size, fewer integrations and one security model are worth more than parts you can replace and customise.
- **Search and retrieval for a model over your documents** — You want a model to answer from your own documents. Rent a knowledge-base service that chunks, indexes and retrieves them, and prefer one that reads your lake over one that wants its own copy.

## What does not port
<!--meta block=portability-->

- **The pricing unit is not the same unit**: each warehouse charges for compute in its own way. BigQuery charges for the bytes a query processes by default, or for slots, its unit of compute, under capacity pricing. Amazon Redshift charges for each hour a node runs, or for the compute used if you choose serverless. Microsoft Fabric Warehouse draws on the capacity units you buy for all of Fabric. The cheapest provider can flip between a few large scheduled scans and many small interactive ones. A per-terabyte comparison alone tells you little about your bill.
- **SQL does not move unchanged**: every warehouse has its own dialect. Date handling, semi-structured access, some window functions and user-defined functions differ. To add a day, Amazon Redshift takes `DATEADD(day, 1, d)` and BigQuery takes `DATE_ADD(d, INTERVAL 1 DAY)`. Budget for rewriting and re-testing every non-trivial query, not for a search and replace.
- **The table format is the exit**: any engine that supports an open table format can read the columnar files under it, with no export. Data inside a warehouse's proprietary internal format is readable only through that warehouse. A new cloud still means copying every byte, usually with transfer charges. The format is the single decision that most determines whether you can leave, and it gets made early by whoever writes the first loading job.
- **Product names churn fast here**: analytics and AI services are often renamed, folded into umbrella platforms or retired. Treat the capability column of the table above as the durable part, and re-check product names against the provider's documentation.
- **Retention windows limit replay from the stream**: a streaming service holds events for a fixed window. That window differs between providers and between tiers. Amazon Kinesis Data Streams keeps one day by default and up to 365. Azure Event Hubs keeps up to 7 days on Standard and 90 on Premium. On Pub/Sub you must also turn retention on to replay messages that a consumer already acknowledged. Size the window against how long a bad deployment can plausibly go unnoticed, not by the default. To reprocess older events, land the raw events in the lake as well and re-run from those files.
- **Orchestration ports only as open-source code**: all three clouds sell managed Airflow, named in the managed Airflow row of the mapping table. A job graph moves between them once you rewrite the connectors. The target must run the same Airflow major version, because Airflow 3 removed Airflow 2 interfaces. A pipeline built in a provider's own visual designer usually does not move to another cloud, and re-authoring it costs what the original build cost.
- **Notebooks and ML artifacts are the least portable thing here**: each platform has its own SDK for training jobs, pipelines, model registries and endpoints. Examples are the SageMaker Python SDK and `azure-ai-ml`. The notebook that produced a model usually imports its platform's SDK. Keep training code in plain framework calls behind a thin adapter, or accept that the model layer is harder to move than the data.
- **Governance does not travel with the data**: column masks, row filters, classifications and lineage live in the catalog, not in the files. Copying a dataset to another cloud copies the bytes and none of the rules. Re-implementing them is a compliance project, so a lake migration takes far longer than the transfer.

## Patterns it implements
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Change Data Capture](../patterns/distributed/coordination/change-data-capture.md) — The change stream off the operational store is where most analytics pipelines start.
- [CQRS](../patterns/architecture/cqrs.md) — The scan-built analytics copy is a read side you design; the services rent its stages.

**Implements**

- [MapReduce](../patterns/distributed/coordination/mapreduce.md) — Managed Spark runs this on a cluster you size or on a serverless option; the query engines need no cluster.
- [Pipe-and-Filter](../patterns/architecture/pipe-filter.md) — Managed pipeline services are this pattern with the stages as a product.
- [Batching](../patterns/concurrency/batching.md) — Warehouse loads and stream windows batch on your behalf.
- [Big Data](../patterns/architecture/big-data.md) — The batch path and the streaming path are both sold here, which is what this architecture needs.
- [Object Storage](../patterns/distributed/routing/object-storage.md) — A data lake is object storage with a catalogue over it, so engines can query the files where they sit.
- [Embeddings](../patterns/ml/embeddings.md) — Managed search and vector services store and query embeddings for you.
- [Retrieval-Augmented Generation](../patterns/ml/rag.md) — Managed knowledge-base services chunk, index and retrieve your documents for a model.
- [Feature Engineering](../patterns/ml/feature-engineering.md) — Feature stores serve one set of computed features to both training and inference.
- [Evaluation](../patterns/ml/evaluation.md) — Evaluation services score model output against a test set and report the result.
- [AI Agent](../patterns/architecture/ai-agent.md) — Managed agent runtimes host the model, tool calls and session state for you.
- [Agent Memory](../patterns/ml/agent-memory.md) — Managed memory stores and recalls what an agent learned across sessions.
- [Agent Sandboxing](../patterns/security/agent-sandboxing.md) — An isolated session runs the code an agent writes, away from your hosts.
- [Model Context Protocol](../patterns/distributed/routing/mcp.md) — A managed gateway exposes your APIs as MCP tools, with authentication in front.
- [Inverted Index](../patterns/distributed/coordination/inverted-index.md) — Every managed search engine keeps an inverted index; you rent it with the service.
- [Agent2Agent](../patterns/distributed/coordination/a2a.md) — The managed agent runtimes host and call agents over the A2A protocol.
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — Hourly summary tables are precomputed results every viewer reads.
- [Scatter-Gather](../patterns/messaging/scatter-gather.md) — Query-in-place engines fan a scan across workers and merge the partials.
- [Sliding Window](../patterns/distributed/coordination/sliding-window.md) — Stream processors aggregate over sliding and hopping windows, so the last T of a stream needs no hand-built window
- [Trie](../patterns/distributed/coordination/trie.md) — The completion suggester of OpenSearch-based services is a minimised trie that the provider runs

<!-- relationships:end -->
