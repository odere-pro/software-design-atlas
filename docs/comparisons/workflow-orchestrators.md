---
title: Workflow orchestrators
description: "Durable execution engines, batch directed acyclic graph (DAG) schedulers and cloud state machines — which multi-step work each one is built to finish"
area: comparisons
owner: Oleksandr Derechei
tags: [coordination, asynchrony, cloud]
status: stable
aliases: [temporal, airflow, argo, prefect, step functions, durable functions, workflow engine, durable execution, task orchestration, dag scheduler, temporal vs airflow, azure logic apps, google cloud workflows]
solves: [our multi-step process dies halfway and nobody retries it, I cannot tell whether a cloud state machine or a code-based engine should run our multi-step process, cron jobs with dependencies are becoming spaghetti, a payment flow spans five services and has to finish or unwind, the retry and timeout code around our long job is bigger than the job]
asks: ["How do I choose between Temporal, Airflow and Step Functions for a process with many steps?", "Which products remember the step a long job reached and continue there after a crash, and how do they differ?", Which tool should I use to run a list of jobs in order and pick up again when one fails?, "Is Prefect or Argo enough for nightly batch backfills, or do order transactions with compensation need Durable Functions?"]
---

# Workflow orchestrators

Two different jobs answer to one name: keeping a multi-step application transaction alive across crashes, and running a scheduled graph of batch jobs. Each product here serves one of them first.

## What this compares
<!--meta block=description-->

Workflow engines come in three families. Durable execution engines (Temporal, Azure Durable Functions) resume a transaction after a crash. Batch schedulers (Airflow, Prefect, Argo) run linked tasks, often a directed acyclic graph (DAG), on a calendar and recover failed runs. Cloud state machines (Step Functions, Logic Apps, Cloud Workflows) coordinate service calls. Choose by the job first. Then weigh undo steps, operations and lock-in: a cloud's own engine needs the least work to run but is the hardest to move.
## Explained
<!--meta block=explain-->

A workflow orchestrator runs a sequence of steps and remembers where each run got to, so a crash between steps need not lose the run. For application transactions, choose a durable execution engine such as Temporal. It resumes the run on another worker and keeps the undo logic in reviewable code. For batch pipelines, where one step waits on several others and a failed day must be re-run, choose a scheduler such as Airflow. Inside one cloud, the cloud's own state machine is the least to operate. Before any of them, try the simple version: see choosing.

- **Self-hosting needs infrastructure.** Temporal needs a server cluster and a database. Temporal Cloud replaces both for a fee; you still run workers.
- **A cloud definition does not port.** Step Functions, Logic Apps and Cloud Workflows each use their own language; Durable Functions ties code to its API.
- **Replay needs deterministic code.** Side effects belong in activities, the steps that can run more than once, so make them safe to repeat.

**Example.** A shop handles 10,000 orders a day, and each runs three steps: charge, reserve stock, book a courier. One order in 500 loses its process after step 2, so 20 orders a day are charged with no delivery booked. A durable engine resumes each interrupted order at step 3, or runs the undo steps you wrote: release the stock and refund the card. The cost is a cluster to run, or a vendor bill.

## The contenders
<!--meta block=contenders-->

- **Temporal** — Durable execution: you write the workflow as ordinary code, and the engine replays it from an event history after a crash. Retries, timers and compensation are then code you can review. It can also start runs on a calendar and backfill missed ones. The Rust SDK became generally available in September 2026. The server is open source under the MIT (Massachusetts Institute of Technology) License, from Temporal Technologies. Self-host it on PostgreSQL or MySQL, or on Cassandra with a second store for search, or buy Temporal Cloud from the vendor.
- **Apache Airflow** — A batch DAG scheduler: pipelines are Python files, and the product owns the calendar, the dependencies and the backfill of dates. Start on Airflow 3, because Airflow 2 reached end of life in April 2026. Version 3 can also start a run on an asset update or an outside event. Since 3.3 a task can save a checkpoint for its retry. Apache-2.0, from the Apache Software Foundation. Rent it as Amazon Managed Workflows for Apache Airflow (MWAA), Google's Managed Service for Apache Airflow (formerly Cloud Composer) or Astronomer's Astro.
- **AWS Step Functions** — A state machine declared in JSON, with direct integrations into the rest of AWS, so many steps need no code. Standard workflows can last a year and are priced per state transition. Within 14 days of a failure, you can restart the run at the failed step. Express workflows stop at five minutes and do not save a run's progress between steps. For code in place of JSON, AWS sells Lambda durable functions, which replay as Temporal does, for up to a year. Their SDKs cover JavaScript, TypeScript, Python, Java, Go, Rust and C#. You pay for compute, operations and stored data, with no compute charge while a run waits. The table does not cover them. After a crash, a step that was cut off runs again. Set the retry strategy of each step yourself, because the default differs between the SDKs. You write the undo steps in your error-handling code, and that code is tied to Lambda.
- **Argo Workflows** — Kubernetes-native orchestration: every step is a container, every workflow is a custom resource, and the cluster is the runtime. Cron workflows add a calendar and a backfill. Apache-2.0 and a graduated CNCF (Cloud Native Computing Foundation) project. You add a controller, and a server for its web interface, to a cluster you already run.
- **Prefect** — Python-first dataflow with less machinery than Airflow, described here in version 3. Flows and tasks are decorated functions, and the schedule sits on the deployment. A retried run keeps its parameters. To backfill past dates, give the scheduling API a past start and end time. The flow must then read its scheduled start time, not the clock. Apache-2.0, from Prefect Technologies. Self-host the server or use Prefect Cloud, which bills by user and workspace, not by run.
- **Azure Durable Functions and Logic Apps** — Durable Functions orchestrate in code inside Azure Functions; Logic Apps start from a designer aimed at integration flows. The Durable Functions extension is MIT-licensed, over the Apache-2.0 Durable Task Framework. Durable Functions can also run in your own containers with SQL Server for state, but on Kubernetes only the community supports it. Microsoft's route there is the separate Durable Task SDKs, with state in Azure. Logic Apps is proprietary. Its Standard plan can also run on your own Kubernetes cluster, connected through Azure Arc.
- **Google Cloud Workflows** — Steps declared in YAML or JSON that call services in turn. The service keeps the run's position for up to a year and bills per step. Proprietary and managed.

## How they compare
<!--meta block=matrix-->

| Criterion | Temporal | Airflow | Argo Workflows | Prefect | Azure Durable Functions | Step Functions, Logic Apps, Cloud Workflows |
| --- | --- | --- | --- | --- | --- | --- |
| Job it serves first | Application transactions | Scheduled data pipelines | Container job graphs | Python data pipelines | Application transactions on Azure | Coordinating calls to services |
| A workflow is written as | Code in your language | A DAG file, normally in Python | A Kubernetes custom resource | Decorated Python functions | Orchestrator functions in code | A JSON or YAML definition; Step Functions and Logic Apps add a visual designer |
| A worker dies mid-step | Another worker replays the history. Finished activities stay done; the lost one is retried after its timeout, with no limit by default | Finished tasks stay done; the lost task fails, or starts again if retries are set. The default is 0 | The step fails unless its template sets a `retryStrategy`; to retry a deleted pod, set `retryPolicy` to `OnError` or `Always`. `argo retry` reruns only the failed steps | A killed run can stay in Running until a heartbeat check (a Prefect Cloud policy, or your automation) marks it Crashed; you then retry it, and finished tasks repeat unless shared storage holds their results | History is replayed, and a lost activity runs again. One that throws is retried only under a policy you set | The service keeps finished steps, except in Step Functions Express and stateless Logic Apps. A failed step ends the run unless you catch or retry it; most Logic Apps and Cloud Workflows connector calls retry by default |
| Language reach | Go, Java, TypeScript, Python, .NET, PHP, Ruby, Rust | Python; the Java, Go and TypeScript SDKs are experimental | Any language, inside a container | Python | C#, JavaScript, TypeScript, Python, PowerShell, Java | Any service the definition calls |
| License | MIT | Apache-2.0 | Apache-2.0, CNCF | Apache-2.0 | MIT extension over an Apache-2.0 framework | Proprietary |
| Someone else runs it | Temporal Cloud; you still run the workers | Amazon MWAA, Google's Managed Service for Apache Airflow, Astro, Microsoft Fabric (lists only Airflow 2.10.5, past end of life) | Alibaba Cloud, fully managed; Pipekit hosts only the control plane, over your cluster | Prefect Cloud | Azure Functions, with Durable Task Scheduler as the managed state backend | The provider, unless you self-host Logic Apps |
| Compensating a half-done run | Written as code beside the normal steps | You build it from failure callbacks and trigger rules | You build it in an exit handler, which runs on success or failure but not after `argo terminate` | Rollback hooks on the tasks of one transaction; a committed task no longer rolls back | try/catch in orchestrator code beside the normal steps | Catch and fallback states in Step Functions; try/except blocks in Cloud Workflows; actions that run after a failed scope in Logic Apps |
| Kubernetes coupling | None required | Optional executor | Required | Optional | None on Azure | None, unless you host Logic Apps yourself |
| Self-hosted ops burden | A server cluster, a database and your workers | Scheduler, DAG processor, API server and a metadata database, plus workers in most setups | A controller and a server on a cluster you have | One server with SQLite by default, and a process that runs the flows; several servers need PostgreSQL and Redis | None on Azure beyond a state backend; elsewhere, containers and SQL Server | None; self-hosted Logic Apps needs a cluster, SQL Server and a file share |
| Shape of the lock-in | Code uses the Temporal SDK, and moves from self-hosted to Temporal Cloud | Python DAGs move between managed forms, except MWAA Serverless, which takes YAML; check the version each one runs | Moves to any Kubernetes cluster, but the YAML is Argo's own | Code uses Prefect's own decorators; a setting points it at your server or Prefect Cloud | Code tied to the Durable Functions API | Each cloud has its own definition language, so a move is a rewrite |
| What you pay for | Your infrastructure; on Temporal Cloud, your workers plus actions (such as each activity start or retry), storage and a support plan | Your machines, or a managed service; Amazon MWAA (except its serverless form) and Google's service bill idle hours too | Cluster capacity; a managed form adds a fee | Your infrastructure, or users and workspaces on Prefect Cloud | Executions and memory time on the Flex Consumption plan, or always-on instances on Premium; plus the state backend | Per transition, step or action; Step Functions Express per request, duration and memory; Logic Apps Standard for reserved compute |

## Choosing between them
<!--meta block=choosing-->

Start with no engine. A queue, an idempotent consumer and a status column in your database are enough for many multi-step processes. Reach for an orchestrator when that consumer grows branching, timers and human approval steps, or a sweeper job for stuck rows.

For a multi-step application transaction, take Temporal, self-hosted or on Temporal Cloud. A reviewer can then read the undo path in code. When a server cluster is too much, the MIT-licensed `DBOS` library runs durable workflows on the Postgres you already have. It is a library inside your service, so it has no column here. With several servers, a dead server's workflows wait until it restarts with the same ID or you recover them. The proprietary `DBOS Conductor` automates that.

When the steps mostly call one cloud's own services, take that cloud's state machine. Give each step a catch, and a retry where it is safe to repeat. Connector calls in Logic Apps and Cloud Workflows retry by default. For a step that is not safe to repeat, turn that off in Logic Apps; in Cloud Workflows, use a plain HTTP call. For Temporal-style replay in code on Azure, take Durable Functions. On AWS, Lambda durable functions do that job, but the table covers AWS through Step Functions only. The Step Functions entry above describes them.

For scheduled data pipelines, Airflow is the common starting point, and its managed forms run the scheduler and its database for you. Set retries: the default is none. Take Prefect when Airflow is too much to operate, and switch on its crash detection. That marks a dead run; you retry it, and finished tasks run again unless you turned on result persistence, with storage the retry can read. Take Argo when everything you run is already a container on Kubernetes, since it adds only a controller and a server to the cluster.

Dagster is outside this comparison, because it plans around tables and models to keep fresh rather than tasks to run. If that suits your pipeline, compare its crash recovery, operations and price with the Airflow and Prefect columns first. It is Apache-2.0, and its run monitoring and run retries are off until you enable them. The managed Dagster+ always monitors runs, but its default retry count is 0. It charges a plan fee, a credit for each asset updated or step run, and any hosted compute. Prefect announced the purchase of Dagster Labs, the maker of Dagster, in July 2026, and both products continue.

A flow made mostly of human approvals suits a BPMN (Business Process Model and Notation) engine such as Camunda, which this page leaves out. Its self-managed version needs a paid license in production. Restate, Inngest and Conductor OSS (created at Netflix) are alternatives to Temporal. Kestra is an alternative to Airflow whose pipelines are written in YAML. This page compares none of the four.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **An order flow on a durable engine** — A shop runs charge, reserve stock and book a courier for 10,000 orders a day. About 20 lose their process after step 2. On a durable engine such as Temporal, each interrupted order resumes at step 3. If the courier step still fails at the retry limit you set, the engine runs the undo steps you wrote, as a [saga](../patterns/distributed/coordination/saga.md). They release the stock and refund the card.
- **A nightly pipeline on a scheduler** — A grocery chain loads the sales of 300 shops at 2 a.m. One step cleans the sales, another the stock counts, and the reorder report waits on both. Put it on Airflow, or on Prefect when Airflow is too much to operate. When the run for 3 March fails, you re-run that date alone.
- **A short flow inside one cloud** — Four steps on AWS read an uploaded invoice, check its total, store it and send an email. A wrong total goes to a person. Write them as a Step Functions Standard workflow: no cluster, no database.
- **Side effects kept in activities** — You keep the workflow code deterministic and put every charge, reservation and booking in an activity. Replay then skips every activity whose result was recorded. If a worker crashes before that, the activity runs again, so give the charge an idempotency key.

### Bad
<!--meta polarity=bad-->

- **One product for both jobs** — A team puts its checkout on the Airflow that runs its nightly pipeline. A worker dies after the charge, the task has no retries by default, and the order stays charged with no delivery. A durable engine resumes that order.
- **A card charge inside workflow code** — The workflow body calls the payment provider directly. On replay the engine re-runs that code, so the side effect fires again or the run diverges from its recorded history. Move the charge into an activity and make it safe to repeat.
- **A cloud state machine for work that will move** — A team plans to change provider, yet writes a flow in its cloud's language. The move becomes a full rewrite. Write the flow on an engine you can take with you, such as self-hosted Temporal.
- **An engine before the flow needs one** — A team runs a durable engine to resize a photo and save it. That needs no branching, timers or approvals, so a [queue](../capabilities/messaging.md) and a status column are enough.

## Use cases
<!--meta block=usecases-->

- **A transaction across several services** — Charge the card, reserve the stock, book the courier, then finish or undo the steps. A crash must not leave an order charged and not delivered, so the run's position has to survive. See [saga](../patterns/distributed/coordination/saga.md).
- **Undo steps after a half-way failure** — A run fails after two of three steps, and the first two must be reversed. The engine runs the [compensating steps](../patterns/distributed/resilience/compensating-transaction.md) you wrote.
- **A batch job on a calendar** — Steps start at a set time and wait on each other. A failed date must be re-run on its own, which is the job a [scheduler](../patterns/concurrency/scheduling.md) owns.
- **A queue that stopped being enough** — Branching, timers and approval steps now sit inside your queue consumer, and a sweeper job chases stuck rows. See [messaging](../capabilities/messaging.md).
- **A modest flow inside one cloud** — An uploaded invoice is read, checked, stored and confirmed by email, all in one provider. The cloud's own state machine fits.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Idempotency](../patterns/messaging/idempotency.md) — Activities and queue consumers run more than once, so each must be safe to repeat.
- [Compute](../capabilities/compute.md) — These engines drive steps that run on rented functions and containers.
- [Multi-Step Processes](../themes/multi-step-processes.md) — The engines compared here run this theme's multi-step flows and their undo steps

**Alternative to**

- [Sweeper](../patterns/distributed/coordination/sweeper.md) — A status column plus a sweeper is the option you build yourself before you need an engine.

**Specializes**

- [Messaging & Eventing](../capabilities/messaging.md) — Compares the engines to run when a queue and an idempotent consumer stop being enough

**Implements**

- [Saga](../patterns/distributed/coordination/saga.md) — Temporal and the cloud state machines run the saga for you — you write the compensating steps as code or a definition, not as retry code in your service
- [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) — The engines that make a long process durable, compared with each other.
- [Compensating Transaction](../patterns/distributed/resilience/compensating-transaction.md) — How each engine runs the undo steps when a run fails half-way.
- [Scheduling](../patterns/concurrency/scheduling.md) — Airflow and Prefect own the calendar and re-run a failed date.

<!-- relationships:end -->
