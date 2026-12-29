---
title: Twelve-Factor
description: What a platform requires of an application before it can run it for you
area: themes-operating
owner: Oleksandr Derechei
tags: [operations, maintainability, cloud]
status: stable
aliases: ["12-factor", twelve-factor app, the twelve factors, "12 factor app", "12factor", heroku twelve factors]
asks: ["How do I prepare my web app so a cloud platform can restart, move and scale it freely?", "What is that well-known checklist for cloud-ready apps, with settings in environment variables and logs to standard output?", What must I change in my app so a hosting service can stop and start it anytime?, "Which guidelines cover stateless processes, config in environment variables, fast startup, SIGTERM handling and one immutable build per release?"]
---

# Twelve-Factor

What your application owes the platform that runs it. Keep configuration outside the build and state out of the process. Expose a health signal something else can act on. Make a release immutable and replaceable. Then a platform can move, restart and duplicate your process without asking you.

## The question
<!--meta block=description-->

A platform can safely move, restart and replace a process only if it holds no in-memory session and shows when it is ready. One build can run in every environment only if config stays outside it. The Twelve-Factor App (Adam Wiggins, Heroku, 2011) lists twelve properties of such an application. This theme takes six: config from the environment, stateless processes, workers as separate process types, disposability, logs as a stream, immutable releases.

## Explained
<!--meta block=explain-->

Twelve-factor is a list of properties your application must hold so a platform can move, restart and replace it for you. Configuration comes from the environment, so one build runs in every environment. Processes keep no durable state in memory or on local disk, so any copy can be killed. Slow work runs in a separate worker process. Processes start fast and stop cleanly, and a health signal, which the original list lacks, tells the platform when a copy may take traffic. Logs go to a stream someone else collects. A release is immutable. Choose it for the parts of your system that should be interchangeable, and skip it for a database, where the state is the point.

- **Extra stores.** An external config store is a start-up dependency; a session store is on the request path. Keep each highly available.
- **Readiness over-checks.** A tested shared dependency's failure pulls the fleet out. Test it only if no request works without it. Liveness tests the process only.
- **No enforcement.** The list does not check that your application follows it. Kill copies routinely to find state kept inside them.
- **Ungraceful shutdown.** A copy killed mid-request drops it. On the stop signal, refuse new work, finish or requeue the rest within the platform's time limit.

**Example.** Four copies share 1,000 requests a second, and 10,000 users are signed in, 2,500 on each copy, with sessions held in memory. When the platform moves one copy, 2,500 users lose their session. Moving sessions to a shared store loses none. The cost is an extra store call per request (assume about 1 ms) and a store you now depend on. The same copy takes 20 s to start. With no readiness signal, it gets its 250 requests a second at once and, if each fails, loses 20 x 250 = 5,000 requests. With one, it receives traffic only when ready.

## The tradespace
<!--meta block=tradespace-->

The first axis is the cost of moving config and state out. The factor itself reads config from environment variables, which cost nothing at run time and stay fixed until a restart. Move shared values into an external config store, or secrets into a secret manager, and that store becomes a start-up dependency. An outage then blocks starts and restarts. For the config store, give each release a last-known-good file of its environment's settings. Keep secrets out of it, so a secret manager outage still blocks starts. Running copies keep their cached values, and see a change only when they re-read the store. That change skips the release process, so version and review it like code. State outside the process needs a session store or database call where a memory read was enough, unless a small session travels in a token. Data that must last always belongs outside the process. Moving sessions out is worth it only if you run several copies, or if deploys often replace them.

The second is the accuracy of the health signal, which is two checks. Liveness decides restart and stays shallow: it proves only that the process responds. A liveness check that tests a shared dependency restarts the whole fleet when that dependency is briefly unavailable. Readiness decides rotation and tests what a request needs. Testing too little keeps a broken instance in rotation. Testing a dependency that all copies share pulls the whole fleet out when it fails, so do it only if no request works without it.

```mermaid caption="How does the platform act on one copy's health? A failed liveness check restarts the copy, a failed readiness check only takes it out of rotation, and a stop signal drains it before exit."
stateDiagram-v2
    state "Out of rotation" as Out
    [*] --> Starting: copy scheduled
    Starting --> Serving: readiness passes
    Serving --> Out: readiness fails
    Out --> Serving: readiness passes
    Serving --> Starting: liveness fails, restart
    Out --> Starting: liveness fails, restart
    Serving --> Draining: stop signal
    Draining --> [*]: requests done, or killed at time limit
```

The third is discipline over time. These properties decay silently. Someone caches "just this one thing" in memory, or writes a file to local disk. With one copy, nothing fails until the platform replaces it. With several, a request can reach a copy that lacks the data.

The fourth is scope. The original list was written for software-as-a-service apps. Long-lived connections and large in-memory data fit it poorly, so keep those as separate stateful parts.

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [External Configuration Store](../patterns/distributed/coordination/external-configuration-store.md) {#tour-external-configuration-store}

Config comes from outside the build, so one build runs in every environment. Start with environment variables. Move a value to a store when several services share it, or when it must change without a release. The store is then a start-up dependency. For when it is down, give each release a last-known-good file of its environment's settings, without secrets.

**Runs as:** Azure App Configuration, HashiCorp Consul, etcd, Spring Cloud Config.

### [Stateless Service](../patterns/distributed/routing/stateless-service.md) {#tour-stateless-service}

Once no request depends on which instance served the last one, the platform can add, move and stop processes without losing a session. Requests in progress still need a clean shutdown.

**Runs as:** Spring Session, AWS Lambda, Kubernetes.

### [Health Endpoint](../patterns/distributed/resilience/health-endpoint.md) {#tour-health-endpoint}

A copy that has started is not always ready, and the platform needs a signal to tell the two apart. The endpoint does not cover shutdown: after the stop signal, the process itself must finish its requests before the platform kills it.

**Runs as:** Kubernetes, Application Insights, Spring Boot Actuator, Application Load Balancer, AWS Elastic Load Balancing.

### [Web-Queue-Worker](../patterns/architecture/web-queue-worker.md) {#tour-web-queue-worker}

Background work belongs in a process that can be scaled and restarted on its own. A slow job then no longer holds a web thread. A worker can be killed mid-job, so have the queue return each unfinished job (not every library's default), and make the job safe to run twice.

**Runs as:** Celery, Sidekiq, BullMQ, AWS Elastic Beanstalk worker environments.

### [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) {#tour-distributed-tracing}

A log file on local disk can disappear with its copy. Write logs to standard output and let the platform or a log router collect them. Logs alone rarely show one request's path across several processes. Tracing does, if each process passes the trace ID on and sends its spans to a backend.

**Runs as:** OpenTelemetry, AWS X-Ray, W3C Trace Context, Application Insights, Jaeger.

### [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md) {#tour-blue-green-deployment}

An immutable release can stand beside the current one. Switch traffic to it once it reports ready. You can switch back while the old copies still run and the shared data stays compatible with both releases. You pay for two full copies during the overlap.

**Runs as:** Argo Rollouts, AWS CodeDeploy, Amazon Elastic Container Service (ECS), Azure App Service, Cloud Run.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Signal | Reach for |
| --- | --- | --- |
| One artifact to run in every environment | A build per environment | Environment variables; for shared values, [External Configuration Store](../patterns/distributed/coordination/external-configuration-store.md) |
| Instances to be interchangeable | Killing one loses a user's session | [Stateless Service](../patterns/distributed/routing/stateless-service.md) |
| Something to know when an instance may take traffic | Requests fail while a copy starts | [Health Endpoint](../patterns/distributed/resilience/health-endpoint.md) |
| Slow work off the request path | Request latency tracks background load | [Web-Queue-Worker](../patterns/architecture/web-queue-worker.md) |
| To follow a request across disposable processes | Can't follow one request across processes | [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) |
| A release you can undo in one move | Rollback means a redeploy | [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md), while both releases can use the same data |
| To run a database | The state is the point | None of these; apply them only to interchangeable parts |

## Related areas
<!--meta block=siblings-->

- [Cloud Native](./cloud-native.md) — What the platform does in return: placement, restarts and scaling.
- [Continuous Delivery](./continuous-delivery.md) — How a tested release reaches production, and how often.
- [Health Modeling](./health-modeling.md) — How the signals of many services become one verdict per user flow.
- [Observability](./observability.md) — What to do with logs and traces once they are collected.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Cloud Native](./cloud-native.md) — The platform side: it takes over placement, restarts and scaling.
- [Health Modeling](./health-modeling.md) — It combines health signals from many services into one verdict per flow.
- [Containerization](../patterns/distributed/coordination/containerization.md) — An image is the immutable build; adding config makes it a release.
- [Continuous Delivery](./continuous-delivery.md) — Replaceable releases are what delivery pipelines move.
- [Observability](./observability.md) — Log streams and traces replace local files on disposable copies.
- [Application Platforms](../comparisons/application-platforms.md) — The platforms that expect apps to hold this contract.

<!-- relationships:end -->
