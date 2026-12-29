---
title: Compute
description: "Virtual machines (VMs), containers and functions — how much of the machine you keep, and what each cloud calls it"
area: capabilities
owner: Oleksandr Derechei
tags: [operations, resource-management, isolation, cloud]
status: stable
aliases: [cloud compute, instances, serverless, virtual machines, VM vs container vs function, EC2 equivalent]
solves: [I know the AWS compute service but not what it is called on Azure or Google Cloud, we are paying for servers that sit idle overnight and at the weekend, "I cannot tell whether this should be a container, a function or just a virtual machine", our function is killed at its time limit halfway through a long job, we moved to another cloud by picking the same-sized instance and everything got slower]
asks: ["How do I choose between renting a whole server, running a Docker image, or paying per request in the cloud?", "What are the matching names for Lambda, Fargate and EC2 across the three big cloud providers?", What kind of cloud machine should I rent to run my small program without wasting money?, "At what monthly request volume does pay-per-invocation hosting cost more than always-on nodes, given cold starts and core quotas?"]
---

# Compute

What each shape of rented compute costs you in control, what every cloud calls it, and where the choice reaches into the code.

## What the cloud gives you here
<!--meta block=description-->

Every cloud rents the same spectrum of compute, from a virtual machine you patch yourself to a function that runs only when a request arrives. You choose how much of the machine you patch and run yourself. This page gives the name that each cloud uses for each level.

## Explained
<!--meta block=explain-->

Compute is machine time you rent at three main levels: whole machines, containers, or single functions. Each level up takes work off you, and a function usually bills only for its requests and the time it runs. A function can be torn down between any two requests, so it must be a [stateless service](../patterns/distributed/routing/stateless-service.md). Choose by how busy the work is and how much of the machine you must control, not by what sounds modern. Work that runs most of the day is usually cheapest on instances you keep. With per-request pricing, each request costs more than on a busy instance, and idle time costs nothing. Whatever you pick, one limit often comes first: the regional quota on cores and accelerators. A small raise often passes in minutes. A large raise, or one for accelerators, can wait on a review or be refused.

- **Cold start.** The first request after an idle spell waits while a copy boots; shrink the package, or pay for pre-warmed copies where sold.
- **Execution ceiling.** A job that runs past the function's time limit is killed; split it into steps run by a durable workflow engine.
- **Per-request pricing.** It can cost more than instances you keep. Move a busy service to them, and leave bursty work on functions.
- **Regional quota.** A large raise can wait on a review or be refused, so ask in the quarter before you need it.

**Example.** Take illustrative prices: an always-on small instance costs 30 dollars a month, and a function costs 0.00002 dollars per request, run time included. A webhook receiver gets 50,000 requests a month, so the function costs 1 dollar against 30, and it wins. The function's drawback is a cold start: the first request after an idle spell waits an extra second while a copy boots. The break-even with one instance is 30 divided by 0.00002, which is 1.5 million requests a month. A busy API at 5 million requests a month costs 100 dollars as a function. Two instances, one of them a spare, cost 60, and a load balancer costs 20. That is 80, so you move it to instances.

## The capabilities
<!--meta block=capabilities-->

- **Virtual machine** — An operating system running on hardware you share with other customers, rented by the second and yours to patch. It assumes the least about your code, so software you did not write usually starts here.
- **Instance family and size** — The provider's catalogue of machines, grouped into families and sized within each one. Most families are tuned for one bottleneck, such as memory, compute or storage. A general-purpose family balances them. Pick the family from the resource your workload runs out of. A balanced machine bought for its memory makes you pay for cores you do not use.
- **[Autoscaling](../patterns/distributed/routing/autoscaling.md) group** — A machine template, a target count and a control loop that adds or removes identical instances to hit it. It turns a fixed fleet into capacity that follows load, and it only works while any one instance can vanish mid-request without a user noticing.
- **Interruptible capacity** — Spare capacity at a steep discount, which the provider may reclaim on short notice when a full-price customer wants it back. Use it for batch work, build runners and anything a retry repairs. Do not use it for the only copy of a long-lived process.
- **Container image registry** — A private store for the images your builds produce, with access control and vulnerability scanning attached. The cloud's container runtimes pull from it, so set it up before you deploy an image of your own.
- **Serverless container runtime** — A service that runs your image and charges for the time it runs. You manage no cluster and no nodes. It is a short path from a container to production. Many of these services scale to zero, which makes the first request after an idle spell the slow one. Others bill each running copy until you stop it, so check before you count on free idle time.
- **Managed [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md)** — A scheduler to which you declare a desired state. The provider runs its control plane. The worker nodes stay yours, unless you choose a mode in which the provider runs them too. Reach for it when many services need one scheduling, networking and rollout model. The cost is a team that owns the platform, so use it for more than one service.
- **Serverless function** — A single handler the provider runs on an event and bills per invocation and for the time it runs. It has no durable local disk, no promise of life between requests and, on many plans, a hard execution ceiling. That suits short work that connects other services, and it suits long jobs badly.
- **[Managed application platform](../comparisons/application-platforms.md)** — It takes a repository or an artifact, then builds it, runs it and gives it a load balancer and a URL. It is a short route from code to a running address. You give up control in exchange, and you notice it when its defaults no longer fit.
- **Accelerator compute** — Instances with GPUs or vendor-designed AI chips attached, billed for the time they run like any other machine. Training and high-volume inference justify it. Regional availability and quota often limit you before the hourly rate does.
- **Single-tenant hardware** — A physical server dedicated to you, with no other customer's workloads on it. You buy it for a licence counted per physical core, or for a rule that forbids shared hardware. You pay for the whole machine whether or not you fill it.
- **Batch and high-performance computing (HPC) scheduling** — A queue of jobs, and a service that provisions machines to drain it and shuts them down afterwards. Many also track the dependencies between jobs. Reach for it when you have thousands of jobs, so that you do not write the scheduler yourself.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Virtual machine | Amazon EC2 | Azure Virtual Machines | Compute Engine | KVM, OpenStack |
| Instance sizing vocabulary | instance type | VM size | machine type | OpenStack flavors |
| Autoscaling group of identical VMs | EC2 Auto Scaling group | Virtual Machine Scale Sets | Managed instance groups | OpenStack Heat autoscaling groups |
| Interruptible discounted capacity | EC2 Spot Instances | Azure Spot Virtual Machines | Spot VMs | no direct open-source equivalent |
| Custom machine image | Amazon Machine Image (AMI) | VM image in Azure Compute Gallery | Compute Engine custom image | HashiCorp Packer (BUSL) |
| Dedicated single-tenant hardware | EC2 Dedicated Hosts | Azure Dedicated Host | Sole-tenant nodes | no direct open-source equivalent |
| GPU-attached compute | EC2 P and G instance families | N-series VMs | Compute Engine GPUs, accelerator-optimized machine types | no direct open-source equivalent |
| Container image registry | Amazon ECR | Azure Container Registry | Artifact Registry | Harbor |
| Serverless container runtime | AWS Fargate, with a URL through ECS Express Mode (never scales to zero); to scale to zero, a Lambda function from an image with the Lambda runtime API | Azure Container Apps | Cloud Run | Knative |
| Managed Kubernetes | Amazon EKS (Amazon ECS orchestrates containers without Kubernetes) | Azure Kubernetes Service | Google Kubernetes Engine | Kubernetes (you operate it), k3s |
| Kubernetes pods without managing nodes | EKS with Fargate, EKS Auto Mode | AKS Automatic; virtual nodes only add burst capacity to a cluster with node pools | GKE Autopilot | Virtual Kubelet |
| Serverless function | AWS Lambda | Azure Functions | Cloud Run functions | Knative, OpenFaaS (Community Edition: no commercial use after a 60-day trial) |
| Managed application platform | AWS Elastic Beanstalk | Azure App Service | Cloud Run, deployed from source; App Engine, but Google recommends Cloud Run to new users | Dokku |
| Blue/green deployment with instant rollback | AWS CodeDeploy blue/green deployments | Azure App Service deployment slots | Cloud Run revision traffic splitting | Argo Rollouts, Flagger |
| Progressive canary rollout | Amazon ECS canary deployments, CodeDeploy canary configurations (Lambda and ECS, not EC2) | App Service slot traffic percentage | Cloud Run gradual traffic migration | Argo Rollouts, Flagger |
| Batch and HPC job scheduling | AWS Batch | Azure Batch | Batch (dependent jobs in Preview) | Slurm |
| Stateful workflow orchestration | AWS Step Functions, Lambda durable functions | Azure Durable Functions, Logic Apps | Workflows | [Temporal](../comparisons/workflow-orchestrators.md), Airflow |
| Cloud-managed on-premises hardware | AWS Outposts | Azure Local | Google Distributed Cloud | no direct open-source equivalent |
| Rolling update of a fleet | EC2 Auto Scaling instance refresh | Virtual Machine Scale Sets rolling upgrades | Managed instance group rolling updates | Kubernetes Deployment rolling update |
| Container image build | AWS CodeBuild | Azure Container Registry Tasks | Cloud Build | Docker BuildKit, Cloud Native Buildpacks |
| Virtual actors with per-instance state | no first-party equivalent | Azure Durable Functions entities | no first-party equivalent | Microsoft Orleans, Dapr actors, Apache Pekko Cluster Sharding |
| Runtime configuration and feature flags | AWS AppConfig, Systems Manager Parameter Store | Azure App Configuration | Parameter Manager, Firebase Remote Config | etcd, Consul (BUSL), OpenFeature with flagd |
| Scheduled job trigger | Amazon EventBridge Scheduler | Azure Functions timer trigger, Logic Apps Recurrence trigger | Cloud Scheduler | Kubernetes CronJob |
| Vendor-designed AI chips | EC2 Trn and Inf instances (Trainium, Inferentia) | no VM size with a Microsoft-designed AI chip | Cloud TPU | no direct open-source equivalent |
| Pre-warmed copies against cold starts | Lambda provisioned concurrency | Azure Functions always ready instances, Container Apps minimum replicas | Cloud Run minimum instances | Knative minimum scale |

## Choosing between them
<!--meta block=choosing-->

Start at the level that takes the most work off you, and take a lower one only when something forces you. A managed platform or a serverless container runtime asks for an artifact and returns a running URL. A virtual machine asks for an operating system and a patch schedule. A fleet of them also needs a [Load Balancer](../patterns/distributed/routing/load-balancer.md) in front and a [Health Endpoint](../patterns/distributed/resilience/health-endpoint.md) for that balancer to probe. Starting at the top applies the principle [Prefer Managed Services](../principles/managed-services.md) to the machine itself. The level you pick is an operations decision more than a technical one.

| If you need… | Choose | Because |
| --- | --- | --- |
| To run software you are not allowed to change | Virtual machines | Same operating system, same disks, same install script — nothing about the application has to change |
| To run one HTTP service you own and can rebuild | Serverless container runtime | You hand over an image, and there is no cluster to patch. Azure Container Apps and Cloud Run can also scale to zero; AWS Fargate bills each task until it stops |
| Ten services under one networking and rollout model | Managed Kubernetes, or Amazon ECS if you stay on AWS | One scheduling API covers all of them, at the price of a team that owns the platform. ECS uses an AWS API that no other cloud runs |
| Code that connects services on an event and ends in seconds | Serverless function | Billed per invocation, costs nothing between events, and needs no process kept alive |
| A first deployment with few infrastructure decisions | Managed application platform | Push the repository, get a URL, and defer most platform choices until you have traffic |
| Work that is cheap to restart and expensive to run | Interruptible capacity | The discount is large. The provider can take the machine back at short notice, so the work needs an automatic retry |
| Thousands of jobs with dependencies between them | Batch scheduling service | The service has the queueing, retries and provisioning built in, so you do not write them. Set a retry count, because by default a failed job is not retried. On Google Cloud, dependent jobs are in Preview |
| Model training or high-volume inference | Accelerator compute | Tuning a CPU-only fleet rarely closes the gap on this kind of parallel arithmetic |

Per-request billing wins while a service sits idle most of the time, because you pay nothing between calls. Examples are an internal tool, a webhook receiver or a short nightly job. Once the service is busy through the working day, a comparably sized instance left running usually costs less. Re-run the comparison when traffic or prices change. In the worked example, growth from 50,000 to 5 million requests a month changes the answer. One instance breaks even at 1.5 million, and two with a load balancer at 4 million.

Check two constraints before price. The first is quota. If a region's quota is too small for your plan, ask for a larger one in the same region. If the raise is refused or too slow, run a second copy of the whole stack in another region, a [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md). Check that region's quota first. On Google Cloud, check the quota for all regions too: a second region does not raise it. The second constraint is the deploy you want to perform. [Canary Release](../patterns/distributed/routing/canary-release.md) and [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md) need interchangeable, disposable instances, which [Design to Scale Out](../principles/scale-out.md) asks for. Every level above the virtual machine makes instances disposable, but only code that holds no state makes them interchangeable. Pick the compute shape that makes that deploy cheap. To add that deploy later to a fleet that holds session state, you must rewrite the code.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A low-traffic webhook receiver runs as a function** — The receiver gets 50,000 requests a month. At an illustrative 0.00002 dollars per request it costs 1 dollar, against 30 for an always-on instance. You pay only for the requests that arrive. The cost you accept is a cold start: the first request after an idle spell waits about a second while a copy boots.
- **A busy API moves to instances you keep** — At 5 million requests a month the function costs 100 dollars. Two instances you keep cost 60, and a load balancer costs 20. One instance matches the function's price at 1.5 million requests. Two with a load balancer match it at 4 million, so 5 million is past the break-even.
- **A long job split into steps under a workflow engine** — A nightly report takes 50 minutes. AWS Lambda stops an ordinary function at 30. The report runs as ten steps of five minutes, each recorded by a [durable workflow engine](../patterns/distributed/coordination/workflow-orchestration.md). When step seven crashes, the job resumes there, so it repeats five minutes and not thirty-five.
- **A quota raise filed a quarter ahead** — A launch in March needs 64 GPUs in one region, and the quota is 8. You file the raise in December. The review takes three weeks and grants 32. Two months remain to plan a second region.

### Bad
<!--meta polarity=bad-->

- **A function that keeps state in memory between requests** — A function counts failed sign-ins in a local variable and blocks an account after five. The platform runs ten copies and removes idle ones. Each copy has its own count, so an attacker gets far more than five tries. Keep the function a [stateless service](../patterns/distributed/routing/stateless-service.md) and put state in a store.
- **A long batch job run inside one function call** — A nightly export grows from 20 minutes to 40. AWS Lambda stops an ordinary function at 30. The platform kills it each night with a quarter of the work left, and the next run starts from zero. Split it into steps under a workflow engine instead.
- **A busy service left on per-request pricing because it sounds modern** — An API at 5 million requests a month stays on functions. At the prices above it costs 100 dollars a month, against 80 for two instances and a load balancer. You pay more every month to avoid idle time you never have. Choose the level by how busy the work is.
- **A launch that waits on the quota until launch week** — The team needs 64 GPUs with a quota of 8. It asks in launch week. The review takes three weeks, and the rollout stalls. File the raise the quarter before. If it is refused, put a second [deployment stamp](../patterns/distributed/routing/deployment-stamp.md) in another region.

## Use cases
<!--meta block=usecases-->

- **Bursty work that sits idle most of the day** — A webhook receiver or an event handler with long quiet spells fits a function. You pay per request instead of for idle hours. If the cold start after a quiet spell hurts, shrink the package or pay for pre-warmed copies.
- **A steady service that runs most of the day** — A busy API fits instances you keep. Divide the monthly cost of the instances and any load balancer by the per-request price to get the break-even; past it, the instances are cheaper. Re-run the sum when traffic or prices change.
- **Software you are not allowed to change** — Pick a virtual machine when the application must keep its operating system, disks and install script. You take on the patch schedule. With more than one copy you also need a load balancer, which can probe a port if the software has no health endpoint.
- **One HTTP service you own and can rebuild** — Give a serverless container runtime the image and get back a running URL. You have no cluster to patch. Azure Container Apps and Cloud Run can scale to zero between requests. AWS Fargate bills each task until it stops. Building that image stays your job.
- **Capacity planning ahead of a launch** — Check the regional quota on cores and accelerators before you size the launch. A large raise can wait on a review or be refused, so request it in the quarter before.

## What does not port
<!--meta block=portability-->

- **Instance sizes never map by name**: two clouds can both sell you four vCPUs and sixteen gigabytes. The processor, the memory bandwidth and the attached storage can still differ. For example, a vCPU is a whole core on an AWS m7g.xlarge. It is one of a core's two threads on an Azure D4s v5 and on most Google Cloud machine types. Benchmark your workload again on candidate sizes. If you port a size by its name, the system can run slower with nothing in the bill to explain it.
- **Local disk does not survive the machine**: do not trust storage attached to the host after a stop or a move to other hardware. The rules differ. On a stop, AWS erases an instance store, Azure can lose the temporary disk, and Google Cloud discards a local disk by default. During maintenance, an Azure temporary disk can be lost too, while a local disk on Google Cloud survives a live migration. Use it for scratch space, and keep the copy that matters on durable storage.
- **Scale-to-zero is paid for in latency**: a runtime that keeps nothing warm must start a container, a language runtime and your process. Only then does it serve the first request. The control that keeps copies warm also changes: provisioned concurrency on AWS Lambda, always ready instances on Azure Functions, minimum instances on Cloud Run. Measure the cold path with your own artifact and budget for it in the p99, not the average.
- **The execution ceiling on a function differs by provider, plan and trigger**: each has a default that you can raise, often only to a maximum. AWS Lambda stops an ordinary function after 3 seconds by default and after 30 minutes at most. For a Web Function, its type for HTTP, the two limits are 30 seconds and 15 minutes a request. A Google Cloud function that you deploy with the gcloud tool gets 60 seconds by default. Its maximum is 60 minutes for HTTP and 9 for events. Azure Functions stops a run after 5 minutes by default, and after 10 at most, on the older Consumption plan. Most other Azure plans default to 30 minutes and set no maximum, but a platform update can still end a long run. On each Azure plan, an HTTP call must respond within 230 seconds. Check the default and the maximum for your plan and trigger, and split long work into steps behind a durable workflow engine.
- **Regional quota is often the limit you meet first**: a quota granted in one region buys you nothing in another. The layers differ too. Google Cloud also counts your GPUs against one quota for all regions. Azure counts vCPUs per machine family as well as per region. AWS counts them per region for a family or a group of families. Ask for the increase a quarter ahead and confirm it in the region you will run in.
- **Managed Kubernetes ports at the manifest level and not below it**: the API objects move across clouds. The load-balancer controller, ingress, storage classes, identity integration and node autoscaler underneath them do not. For example, EKS uses the AWS Load Balancer Controller, and Google Kubernetes Engine uses its own Ingress controller. Azure Kubernetes Service has an application routing add-on. Microsoft supported its NGINX version only through November 2026 and moves users to the Gateway API. Budget to rebuild the platform layer, not to copy YAML.
- **Spot reclamation warnings are short and not guaranteed**: AWS gives two minutes, or no lead time if the instance hibernates. Azure gives up to 30 seconds. Google Cloud gives up to 30 seconds to shut down, plus an optional notice of 120 seconds. Each one is best effort. Write the shutdown handler for the shortest notice among your targets, and test it under load. Never count on a clean exit.
- **Machine images do not cross clouds unchanged**: an image is tied to one provider's virtualization, guest agent and metadata service. All three clouds can export and import disk files, with limits: Google Cloud does not let you export Windows Server images. An imported disk still needs the new provider's drivers and agent, and a full test. Keep the build reproducible from source, so that you can build a new image for each cloud instead.

## Patterns it implements
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) — When a quota raise is refused or too slow, a second copy of the stack runs in another region.
- [Workflow orchestrators](../comparisons/workflow-orchestrators.md) — A durable engine finishes jobs longer than a function's execution ceiling.
- [Prefer Managed Services](../principles/managed-services.md) — At a higher compute level, the provider does more of the operations work for you.
- [Storage](./storage.md) — Machines get block, local or shared disks from storage.
- [Continuous Delivery](../themes/continuous-delivery.md) — Independent release is one test when choosing a runtime

**Generalizes**

- [Application Platforms](../comparisons/application-platforms.md) — The application-platform product decision, argued in full

**Requires**

- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — Elastic compute can only add and remove instances if no instance holds the only copy of anything.
- [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) — The platform decides what to restart and what to route to by polling this.
- [Containerization](../patterns/distributed/coordination/containerization.md) — Managed container runtimes take an image and run it — producing that image stays your job.
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — A fleet of virtual machines needs a balancer in front of it.
- [Design to Scale Out](../principles/scale-out.md) — Canary and blue-green deploys need instances that can be added and dropped freely.

**Implements**

- [Autoscaling](../patterns/distributed/routing/autoscaling.md) — Scale sets, autoscaling groups and managed instance groups are this pattern as a platform feature.
- [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md) — Deployment slots and managed rollouts do the swap for you.
- [Canary Release](../patterns/distributed/routing/canary-release.md) — Weighted traffic splitting across revisions is built into the managed runtimes.
- [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md) — Managed Kubernetes is this control loop run by the provider: you declare the desired state, the service reconciles it.
- [Big Compute](../patterns/architecture/big-compute.md) — Batch and high-performance computing (HPC) schedulers acquire the cores, run the job and release them, which is this pattern.
- [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) — Step Functions and Durable Functions persist each step, so a crash resumes instead of restarting.
- [Rolling Deployment](../patterns/distributed/routing/rolling-deployment.md) — Instance refresh, scale set rolling upgrades and managed instance group updates replace a fleet in batches for you.
- [Actor Model](../patterns/concurrency/actor-model.md) — Durable entities and the open-source actor runtimes give each actor its own state and a single-threaded mailbox.
- [External Configuration Store](../patterns/distributed/coordination/external-configuration-store.md) — A managed configuration store holds settings outside the deployment, so changing one is an API call rather than a redeploy.
- [Feature Flag](../patterns/distributed/routing/feature-flag.md) — Managed flag services evaluate and roll out flags for you, with targeting and gradual percentages built in.
- [Compensating Transaction](../patterns/distributed/resilience/compensating-transaction.md) — A workflow engine records each step, so it can run the undo steps in reverse when a later one fails.
- [Saga](../patterns/distributed/coordination/saga.md) — Workflow engines run a saga as a durable sequence of steps, each with its compensation.
- [Asynchronous Request-Reply](../patterns/distributed/routing/async-request-reply.md) — Durable Functions answers 202 with a status URL; Step Functions and Workflows return an execution you poll.
- [Compute Resource Consolidation](../patterns/distributed/routing/compute-resource-consolidation.md) — Kubernetes runs many small workloads on shared nodes.
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — A scheduled trigger runs the sweep on a fixed cadence.
- [Scheduling](../patterns/concurrency/scheduling.md) — A managed scheduler starts jobs on a cron or rate schedule.
- [Quarantine](../patterns/security/quarantine.md) — The container image registry is where quarantine keeps its untrusted and trusted stores.

<!-- relationships:end -->
