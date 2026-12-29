---
title: Continuous Delivery
description: "Shipping each service on its own schedule, safely and often"
area: themes-operating
owner: Oleksandr Derechei
tags: [operations, lifecycle, maintainability]
status: stable
aliases: [CI/CD, continuous deployment, release engineering, deployment pipeline, progressive delivery, release strategy, zero-downtime deployment]
asks: ["How do I choose between rolling, blue-green and canary when each team releases its own service?", "What is the practice of keeping software always ready to release, so any team can ship any day?", How can we put out new versions of our app many times a day without breaking it?, "Which rollout strategy fits a breaking API change, limited spare capacity and a target of low change fail rate?"]
---

# Continuous Delivery

Getting a change from a merge to production on one team's schedule, often enough that releasing is ordinary and rolling back is rehearsed.

## The question
<!--meta block=description-->

Can the team that owns one service ship it this afternoon without asking anyone? Continuous delivery (Humble and Farley, 2010) keeps whatever passes the tests deployable. Continuous deployment removes the last human approval. Release more often only while regressions are rare and recovery is fast. DevOps Research and Assessment (DORA) measures them as change fail rate and, since 2023, failed deployment recovery time. The levers include rolling update, blue-green and canary releases, API versioning, and stateless services under orchestration.

## Explained
<!--meta block=explain-->

To ship a change safely you pick a release strategy, and the constraint picks it for you. If the change breaks a contract that callers use, every strategy breaks the callers that have not moved yet. Serve both shapes ([API versioning](../patterns/distributed/routing/api-versioning.md)) until the last caller has moved. Once no caller breaks, the choice is speed against exposure. A [rolling update](../patterns/distributed/routing/rolling-deployment.md) replaces a few copies at a time, in a batch size you set. It needs little or no spare capacity, but any request can hit either version. [Blue-green](../patterns/distributed/routing/blue-green-deployment.md) stands up a second complete set and switches once, which gives a clean rollback while both versions read compatible data. A [canary](../patterns/distributed/routing/canary-release.md) sends a weighted slice of live requests to the new version, which catches failures that appear only under real traffic. Choose a canary when you need real traffic to judge the release, and can route by percentage and compare metrics. Otherwise, choose blue-green when you need one clean switch or a fast rollback, and can pay double capacity briefly. If neither fits, use a rolling update.

- **Spare capacity.** Blue-green costs double capacity while both sets exist, so keep the overlap short.
- **Routing needs.** A canary needs percentage routing and a new-versus-old comparison of error rate and latency over the same window. Build both first.
- **Scattered know-how.** When every team deploys alone, knowledge of shipping scatters, so share pipeline templates under one accountable owner.
- **Manual approval slows every team.** Encode approvals as rules that run without a person, such as required checks and refusing unsigned images.

**Example.** A service runs on 10 copies and takes 2,000 requests a second. A release has a bug that fails 20% of requests. Splitting by copy count, the smallest slice is one copy, 10% of traffic: 200 requests a second reach the bug and 40 fail every second. Weighted routing at 2% sends 40 requests a second and 8 fail. If the dashboard flags the 20% error rate within a minute and failures spread evenly across requests, that is 480 failed requests instead of 2,400. Releasing to all 10 copies at once fails 400 every second. The price is a router that supports weights and a dashboard comparing the new version's errors to the old one's.

## The trade-space
<!--meta block=tradespace-->

Pipeline ownership is the first tension, **autonomy against coherence**. Let every team build its own pipeline and each one fits its stack. But knowledge of how to deploy the whole system scatters until nobody can answer a question about it. Centralize it and you get one standard and one queue, the queue you split the system to escape. The usual settlement is shared templates rather than a shared pipeline. A team adopts common build, test, scan and deploy steps and can override them, so standardization is a default instead of a gate. Templates leave one problem: teams use different languages, and one build machine rarely holds every compiler. Build each service inside a container that carries its own compiler and dependencies. The build system then only runs containers, so a team adopts a language without asking anyone to install anything.

Release strategy is the second tension, **speed against exposure**. A rolling update needs little spare capacity, can dip below full strength, and leaves both versions serving, so any request can hit either. Blue-green removes that mixed window for new requests by standing up two complete sets and switching once, and charges double capacity while both exist. Its rollback is clean only while both versions read the same data. Under every strategy, add new columns first, and drop the old ones only after the last old copy is gone. A canary needs routing that splits traffic by weight, because replica counts alone make the smallest slice one replica's share. Widen only while error rate and latency stay within the old version's normal variation; abort otherwise.

Test environments are the third tension, **fidelity against cost**. Teams release at their own pace and their services depend on each other, so the only real integration test is the whole system. Few can afford one copy of that per team. Two things buy most of that confidence cheaply. Preview environments live for one change and are destroyed after it merges. Contract tests pin what each side of an interface promises, so a broken promise fails in a build instead of in production.

Governance sits under all three. Every team must be **able** to deploy, which is not the same as every person having permission to. A release manager approving each deploy removes the speed you split the system to gain. The alternative is automated policy: environment gates, required checks, and cluster-side rules that refuse an artifact the pipeline did not build and sign. Signing proves the image is the one you built; it says nothing about what is inside it. A record and a gate answer that. A bill of materials (SBOM) generated at build time records the dependencies the image shipped. The next disclosed vulnerability is then a query rather than an investigation. A scan that blocks the pipeline stops a known-bad dependency reaching a registry. Block on severe findings that already have a fix, and report the rest: a warning nobody has to clear is a report, not a gate. Allow a recorded exception, or one finding can hold back an urgent release.

Repository layout cuts across all of it. A single repository makes shared code, cross-service refactoring and one standard easy, and lets a change to shared code touch everything at once. Separate repositories give each team clear ownership and enforce decoupling by making sharing awkward, at the price of discoverability and duplicated tooling. Where one repository holds several services, scope the build triggers by path, or every commit rebuilds and redeploys services that did not change. Deploy direction is the last choice: the pipeline pushes the change or the cluster pulls it, and the difference is where the credential lives. A pushing pipeline authenticates to the cluster and applies the change itself, so every pipeline that deploys holds cluster access. A pulling cluster runs an agent, such as Argo CD or Flux, that reads desired state from version control and converges on it. The pipeline, or an image-update agent, commits the new image reference to the config repository. A build job then holds at most write access to that repository, never cluster credentials; see [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md). Pull leaves a history of each intended release in the repository. Pull has two prices: the change runs only when the cluster next reconciles, and the pipeline does not see the result directly. Both models assume you have chosen where the services run. Test that platform with two questions. Can one service get capacity without the others? If not, you pay to scale them all. Can one be released without the others? If not, the platform rules out independent deployment.

```mermaid caption="Which release strategy fits this change? A change that breaks callers breaks them under every strategy, so serve both shapes first. Then check whether a canary fits, then blue-green; a rolling update is what remains."
flowchart TB
    Q{"Will existing callers still work after the change?"}
    Q -->|"No"| Side["Serve both shapes until the last caller moves"]
    Side -->|"Ship the build that serves both"| Learn
    Q -->|"Yes"| Learn{"Do you need real traffic to judge it?"}
    Learn -->|"Yes"| Route{"Can you split traffic by weight and compare metrics?"}
    Route -->|"Yes"| Can["Canary: a weighted slice first, then widen"]
    Route -->|"No, not yet"| Cap{"Do you need one clean switch or a fast rollback, and can you pay double capacity briefly?"}
    Learn -->|"No"| Cap
    Cap -->|"Yes"| BG["Blue-green: validate the new set, switch once"]
    Cap -->|"No"| Roll["Rolling update: a few instances at a time"]
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Stateless Service](../patterns/distributed/routing/stateless-service.md) {#tour-stateless-service}

Every strategy on this page assumes an instance can be taken away without anyone noticing. That holds only when the instance carries nothing a user needs — no session in memory, no half-finished work on local disk. Move that state to a store both versions can read. Then drain each old instance before it stops: send it no new traffic and let it finish its open requests, or they fail.

**Runs as:** Spring Session, AWS Lambda, Kubernetes.

### [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md) {#tour-container-orchestration}

Once a declaration, not a runbook, describes the fleet, a release is an edit to it. A rollback is the opposite edit, while the old version can still read the data. The control loop that replaces a dead instance also raises the new version and retires the old. A rolling update needs no second mechanism. A rollout can still stall or dip below full strength, so set a capacity floor and a deadline, and alert when the deadline passes. Old and new versions serve together until the rollout ends, so both must work with the same data and callers.

**Runs as:** Kubernetes, Amazon EKS, Amazon Elastic Container Service (ECS), Nomad, Docker Swarm mode.

### [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) {#tour-health-endpoint}

An automated rollout needs a truthful answer to "is this new instance actually serving?" before it retires an old one. A check on the instance's own process and configuration stalls a release that cannot start, while the previous version stays up. Add a shared dependency only if no request works without it, because its outage can mark every instance unready, old version included. A release that starts and then fails some requests passes this check, so leave that to a canary.

**Runs as:** Kubernetes, Application Insights, Spring Boot Actuator, Application Load Balancer, AWS Elastic Load Balancing.

### [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md) {#tour-blue-green-deployment}

Stand the new version up complete, exercise it while it takes no live traffic, then switch new traffic across at once. Open connections stay on the old set until they end. While both sets read compatible data, recovery is moving the traffic back, a fast and clean rollback. You pay double capacity, briefly.

**Runs as:** Argo Rollouts, AWS CodeDeploy, Amazon Elastic Container Service (ECS), Azure App Service, Cloud Run.

### [Canary Release](../patterns/distributed/routing/canary-release.md) {#tour-canary-release}

Some failures appear only under real traffic, real data and real client versions, and no staging environment will show them to you. Send a small share of requests to the new version and compare error rate and latency with the old. Widen only while the comparison holds over enough requests to trust. Weights split requests, not users, so add session affinity if one user must stay on one version. The price is routing that can split traffic by weight rather than by instance count.

**Runs as:** Argo Rollouts, CodeDeploy, Flagger, App Service, Istio.

### [API Versioning](../patterns/distributed/routing/api-versioning.md) {#tour-api-versioning}

Independent deployment fails the first time a service breaks a contract its callers depend on, because two teams must then ship on the same day. Publish the new shape beside the old one, and retire the old only when the last caller has moved. One coordinated release becomes several ordinary ones.

**Runs as:** Kubernetes API, Stripe API, Azure Resource Manager, GitHub representational state transfer (REST) API.

### [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) {#tour-strangler-fig}

If everything still ships together today, the way out is not a rewrite that switches everything over at once. Put a facade in front and decide which side owns each slice's data. Move the slice with the fewest dependencies first, with its own pipeline. Each slice that ships alone means fewer teams releasing together.

**Runs as:** Microsoft YARP (Yet Another Reverse Proxy), Amazon API Gateway, Envoy, Azure API Management, Shopify storefront renderer.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Strategy | Reach for |
| --- | --- | --- |
| An instance you can remove mid-release without losing a user's work | Keep nothing in the instance, and drain it before it stops | [Stateless Service](../patterns/distributed/routing/stateless-service.md) |
| To roll a version across a fleet, and back, without a runbook | Edit the declared state | [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md) |
| A rollout that stops itself when the new version cannot serve | Gate every step on readiness | [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) |
| To test the complete new version before any user reaches it | Two complete sets, one switch | [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md) |
| To learn from real traffic before committing everyone to it | A weighted slice first, then widen | [Canary Release](../patterns/distributed/routing/canary-release.md) |
| To change a contract that callers still depend on | Both shapes served at once | [API Versioning](../patterns/distributed/routing/api-versioning.md) |
| To reach independent deployment from a system that has none | One slice at a time, behind a facade | [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) |
| To choose a platform that will not block independent deployment | Check that one service can be released, and given capacity, without the others | [Compute](../capabilities/compute.md) |

## Related areas
<!--meta block=siblings-->

- [Microservices Design](./microservices-design.md) — Where to draw the boundaries between services. If two services must change together, no pipeline can release them independently.
- [Observability](./observability.md) — A canary is a comparison, so it is only as good as the signals compared; a release you cannot watch is a release you cannot roll back in time.
- [Resilience](./resilience.md) — A release strategy limits how many requests a bad version reaches; keeping its failure from cascading into other services is covered there.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Operating a Live System](./operating-a-live-system.md) — Routine operations reuse this delivery path.
- [Twelve-Factor](./twelve-factor.md) — Pipelines need releases that are immutable and replaceable.
- [Compute](../capabilities/compute.md) — Pick a platform that lets one service release alone

**Enables**

- [Continuous Validation](./continuous-validation.md) — Proves the artifact it ships is safe once real traffic meets it

<!-- relationships:end -->
