---
title: Cloud Native
description: What the platform provides once your workload is packaged the way it expects
area: themes-operating
owner: Oleksandr Derechei
tags: [operations, resource-management, cloud]
status: stable
aliases: [cloud-native architecture, platform-native, kubernetes architecture, container platform, containers and orchestration]
asks: [How do I decide whether to move our services into container images or leave them on fixed servers?, "What is the style called where you ship an image and the platform decides placement, restarts and number of copies?", What do I gain if I pack my app in a box and let the cloud run it for me?, "Which pieces of orchestrator, autoscaler, sidecar and mesh does a small team need, and which stay portable between providers?"]
---

# Cloud Native

The platform side of the bargain: package a workload as an immutable image and declare what it needs. An orchestrator then places, restarts and scales it, and a service mesh can encrypt traffic between services. You write little of that code but must understand its behaviour.

## The question
<!--meta block=description-->

Cloud native here means one bargain: you package the workload as a container image and let a platform choose where it runs. An orchestrator such as Kubernetes takes over placement, restart and scaling. A service mesh can add retries and encryption. The bargain pays off when instances are interchangeable and load moves, and much less for a few long-lived services on fixed capacity. [Twelve-Factor](twelve-factor.md) covers what the application must do in return.

## Explained
<!--meta block=explain-->

Going cloud native means you package your service as a standard image ([containerization](../patterns/distributed/coordination/containerization.md)). You then let a platform ([container orchestration](../patterns/distributed/coordination/container-orchestration.md)) decide where it runs, when it restarts and how many copies exist ([autoscaling](../patterns/distributed/routing/autoscaling.md)). In return you steer those decisions only through settings. Adopt it where copies of your service are interchangeable, load moves during the day, and one artifact must run in several environments. Skip it for three long-lived services on fixed capacity, whose processes already run well. There you mainly add a scheduler (the part that places processes on machines) to run.

- **Settings as code.** A strict health check turns a slow start into a restart loop, so review and roll back platform settings like code.
- **A platform to run.** A managed orchestrator can leave you upgrades, nodes or add-ons; a fully managed application platform takes those over, with less control.
- **Lock-in below the image.** Cloud permission rules, load-balancer settings and managed add-ons are tied to one provider, so know what you must rewrite.
- **Invisible decisions.** Log every restart and scale change with its reason, or the cause of an outage is hard to find.

**Example.** A service needs 20 s to warm its cache after each start. Its Kubernetes liveness probe runs every 5 s from second 5, and 3 failures restart the copy. The probes fail at 5, 10 and 15 s, so Kubernetes stops the copy 5 s before it is ready. This loop looks like an application outage. A startup probe holds the liveness probe off until the copy first answers. Allow it more than 20 s, such as 12 tries every 5 s. A 30 s initial delay on the liveness probe also works, but a copy that is ready sooner stays unchecked until then. Kubernetes keeps restart events for one hour by default, so export them.

## The tradespace
<!--meta block=tradespace-->

Control against operations. The scheduler decides where a process runs, the autoscaler how many there are, the mesh how a call is retried. Each can replace code you must otherwise write, if the workload fits the platform's model. Each also adds new ways to fail. Mesh retries stacked on application retries multiply load on a failing dependency.

The size of the platform. A scheduler, a registry, a mesh control plane and their telemetry must be run, upgraded and debugged. Below a certain scale they cost more than the workload, so a small service often belongs on a fully managed application platform. Weigh the people who run the platform against the people who build the product.

Where the failure lives. An autoscaler can watch the wrong signal, such as CPU while a queue grows. CPU can stay flat while work waits, so new copies come late or not at all. Even with the right signal, capacity comes late, because new copies must start and warm up. Scaling down too soon makes the count oscillate; a scale-down stabilisation window, which waits until load stays low, damps it.

Portability. The image and the process model (how a process starts, stops and takes its settings) travel. Open-source operators (controllers that run a product, such as a database) need Kubernetes, but not one provider. Mesh policy moves if you run the same mesh there. Cloud permission rules, load-balancer settings and managed add-ons do not move. Leaving costs more with each such layer you adopt. State is not disposable: a block-storage volume often ties its copy to one zone. The copy can then move only within that zone, and a node drain needs a plan for the data. [Data Platform](./data-platform.md) covers the stores that hold it.

```mermaid caption="Which layers move with you when you change provider?"
flowchart TB
    subgraph Portable["Moves to any container platform"]
        direction LR
        Img["Container image"] ~~~ Proc["Process model"]
    end
    subgraph Kube["Moves if the new provider runs Kubernetes"]
        direction LR
        Ops["Open-source operators"] ~~~ Mesh["Mesh policy, if the same mesh runs there"]
    end
    subgraph Bound["Rewritten on a move"]
        direction LR
        Id["Cloud permission rules"] ~~~ LB["Load-balancer settings, managed add-ons"]
    end
    Portable -->|"harder to move"| Kube
    Kube -->|"harder to move"| Bound
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Containerization](../patterns/distributed/coordination/containerization.md) {#tour-containerization}

The rest of this page assumes one immutable image, run unchanged in every environment. What differs between environments stays outside it, as configuration. The price: you must patch what the base image contains, and a large image slows the start of new copies.

**Runs as:** Docker, Open Container Initiative image spec, BuildKit, Distroless base images, Trivy.

### [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md) {#tour-container-orchestration}

You declare the desired state and a control loop works to make reality match it: placement, restart, rollout, capacity. The loop also enforces a wrong setting, so a badly tuned probe can cause an outage.

**Runs as:** Kubernetes, Amazon EKS, Amazon Elastic Container Service (ECS), Nomad, Docker Swarm mode.

### [Autoscaling](../patterns/distributed/routing/autoscaling.md) {#tour-autoscaling}

This pays off when load moves and copies are interchangeable. For a queue worker, scale on queue depth or lag per copy; for a request service, on requests per copy or CPU. Set the target from a load test of one copy. A node autoscaler such as Karpenter adds the machines that more copies need.

**Runs as:** Amazon EC2 Auto Scaling, Kubernetes Horizontal Pod Autoscaler, Virtual Machine Scale Sets, Kubernetes Event-driven Autoscaling (KEDA), Karpenter.

### [Sidecar](../patterns/distributed/routing/sidecar.md) {#tour-sidecar}

A second process beside each copy takes over shared concerns, such as log shipping, that otherwise need a library in every language you run. Each copy pays for it in CPU and memory. Measure one sidecar under realistic load and multiply by the copy count.

**Runs as:** Kubernetes, Istio, Linkerd, Fluent Bit, Dapr.

### [Service Mesh](../patterns/distributed/routing/service-mesh.md) {#tour-service-mesh}

The sidecar idea applied to all service traffic: retries, timeouts, mutual authentication and traffic shifting become configuration. The price is a control plane to run and proxies on the path of each call. Sidecarless modes share one proxy per node, and Istio's needs a second proxy for retries and traffic shifting. A mesh is worth that price across many services in several languages, not for a handful.

**Runs as:** Istio, Linkerd, Consul, Cilium.

### [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) {#tour-deployment-stamp}

When one deployment reaches a limit, you add a complete copy of the platform and its workloads, per region, zone or tenant group. A fault inside one copy usually stays there. Whatever the copies share, such as the router in front, can still fail them all.

**Runs as:** Azure Storage, Roblox cellular infrastructure, Slack cellular architecture, Azure Front Door.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Signal | Reach for |
| --- | --- | --- |
| The same code and libraries in every environment | "It works on staging" | [Containerization](../patterns/distributed/coordination/containerization.md) |
| Something to place, restart and roll out for you | Deploys take a checklist and a person | [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md) |
| Interchangeable copies to follow demand rather than a forecast | Provisioned for the peak, idle at the trough | [Autoscaling](../patterns/distributed/routing/autoscaling.md) |
| One cross-cutting concern beside a workload you cannot change | Legacy or polyglot service, one concern | [Sidecar](../patterns/distributed/routing/sidecar.md) |
| Retries, timeouts and mutual Transport Layer Security (TLS) across many services at once | The same concern coded in four languages across dozens of services | [Service Mesh](../patterns/distributed/routing/service-mesh.md) |
| To grow by region, zone or tenant group rather than by instance | One deployment cannot grow further | [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) |
| Only to run three services on fixed capacity | Running the platform costs more than the workload, and no team can own it | No orchestrator of your own: keep the services as they are if they run well, else a fully managed [application platform](../comparisons/application-platforms.md) |

## Related areas
<!--meta block=siblings-->

- [Twelve-Factor](./twelve-factor.md) — The other half of the same bargain: what the platform requires of the application in return.
- [Workload Composition](./workload-composition.md) — What the pieces are and how they are bundled, before the platform is asked to run them.
- [Scale Units and Stamps](./scale-units-and-stamps.md) — How to size, test and add the full copies from the last tour step.
- [Operating a Live System](./operating-a-live-system.md) — What still changes between releases: keys, quotas, demand.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Twelve-Factor](./twelve-factor.md) — The platform's half of the bargain; twelve-factor is what the application owes it.
- [Data Platform](./data-platform.md) — State is the part the platform cannot make disposable; data-platform covers the stores that hold it.
- [Application Platforms](../comparisons/application-platforms.md) — Small services with no team to run an orchestrator belong on a fully managed application platform.
- [Observability Platform](../capabilities/observability-platform.md) — Platform kills and scale changes are only debuggable through logs and telemetry that record their reasons.

<!-- relationships:end -->
