---
title: Application Platforms
description: "Heroku, Render, Fly.io, the cloud's own platforms and self-hosted PaaS — how much of the operating work you pay someone else to do"
area: comparisons
owner: Oleksandr Derechei
tags: [operations, resource-management, cloud]
status: stable
aliases: [Heroku, Render, Fly.io, PaaS, platform as a service, Heroku alternative, Railway, Cloud Run, App Service, Elastic Beanstalk, Dokku, managed hosting]
solves: [we have no one to operate servers and need this deployed by Friday, our platform bill has outgrown what the same thing would cost as containers, we want to leave our hosting platform without rewriting how we deploy, which managed platform will not trap us when we outgrow it, we need a private network and the platform we picked cannot reach one]
asks: ["How do I choose between Heroku, Render, Fly.io and Cloud Run for putting my web app online?", "Which services turn my source code or container into a running website with HTTPS, and how do they differ?", Where can I put my small web app online without looking after any machines myself?, "Cloud Run, Azure Container Apps or Fly.io: which fits bursty traffic needing scale-to-zero, private networking and a cheap exit?"]
---

# Application Platforms

These products take your code and give back a running, routable service with TLS. They differ mainly in how much of the operating work you pay someone else to do, and what it costs you to leave.

## The decision
<!--meta block=description-->

Every product here turns your code or an image into a running service. It routes traffic, terminates Transport Layer Security (TLS) and holds configuration and secrets. The products differ in scaling, compliance, private networking and the cost of leaving. Decide first who operates the platform, because a platform's value is engineer-hours you do not spend. Before you adopt one, ask how much of your setup you can keep if you leave.
## Explained
<!--meta block=explain-->

An application platform takes your source code and gives back a running service on the internet, with the build, routing, TLS and secrets handled. The products differ first in who does the operating, you or a vendor. Among those a vendor operates, your existing cloud, the cost of leaving and the features you need decide. Default to your existing cloud's own platform when you have one, because your data, identity and private network are already there. For new work with an unknown future, pick a container-native platform, which runs a standard container image and so lets you leave cheaply. A platform with its own build system and add-on marketplace, such as Heroku, is quick to start on and hardest to leave. Choose it only when that marketplace matters more than an easy exit. If traffic is bursty with real idle time, filter first for scale-to-zero, where you pay for no computing while no request arrives. Google Cloud Run, Azure Container Apps and Fly.io do that by default.

- **Exit cost grows with platform-specific features.** Moving a standard image takes about a sprint; leaving a platform's build system and add-ons means rebuilding those parts.
- **A platform can lack what you need.** Try another before Kubernetes: Fly.io takes non-HTTP traffic; Cloud Run has file shares and graphics processors (GPUs).
- **Self-hosting to save money moves the work.** The platform was doing it, so self-host only once you can operate it.

**Example.** Illustrative numbers. A platform costs 400 dollars a month more than the equivalent raw servers. Running the same setup yourself takes 8 hours a month of an engineer's time, valued at 80 dollars an hour, or 640 dollars. The platform wins, and the break-even is 400 divided by 80, or 5 hours a month. If you later cut that work to 3 hours, or 240 dollars, running it yourself wins. This sum leaves out the cost of moving off the platform later.

## The contenders
<!--meta block=contenders-->

- **Heroku** — Salesforce's proprietary platform, which defined the category and its vocabulary: dynos, buildpacks, add-ons and the twelve-factor discipline. New apps run by default on Cedar, the older of its two platform generations. Fir, the newer one, runs only in Private Spaces, its paid isolated networks, and cannot yet autoscale or link privately to your own network. Push a repository for a buildpack to build, or, on Cedar only, a container image. Databases and most else come from marketplace add-ons, many run by third parties, so leaving means replacing each one. Heroku Postgres is ordinary PostgreSQL and exports with `pg_dump`. Heroku still takes new customers who pay by card, and still gets new features. Salesforce signs new Enterprise contracts only in limited cases.
- **The cloud's own platforms** — Proprietary, billed by usage or for the underlying resources. On AWS, use Elastic Container Service (ECS) Express Mode for an image and Elastic Beanstalk for source code. App Runner closed to new customers in 2026. On Azure, use App Service for a website or API, and Container Apps for many small services or scale-to-zero. On Google Cloud, use Cloud Run: Google recommends it over App Engine to new users. Prefer one because your data, identity and private network are already there, not for the platform itself.
- **Container-native platforms** — Render, Railway, Fly.io, DigitalOcean App Platform and similar are proprietary services, each sold by the company it is named for. They run a repository or an image as a container, and add managed databases and private networking. Bring your own Dockerfile and the same image runs anywhere else, which is what makes the exit cheap. Vercel and Netlify are a frontend-first variant, built around static sites and functions rather than long-running containers, so the table does not describe them. Vercel can also run a Dockerfile as a function, in beta. Northflank, also proprietary, can run inside your own cloud account; this page does not compare it.
- **Self-hosted PaaS** — Software that gives you a platform on your own machines. Look at Dokku (MIT) and CapRover (Apache-2.0), community projects with one main developer each. Kamal is MIT, from 37signals. Coolify is Apache-2.0, from coolLabs, with a paid hosted dashboard. Knative is Apache-2.0, from the Cloud Native Computing Foundation (CNCF), and needs a Kubernetes cluster you already run. With these you pay the server bill and the operating cost, and no vendor can raise a platform price. Red Hat OpenShift and Broadcom's Tanzu Platform, built on Cloud Foundry, are the enterprise versions, sold by subscription, so their vendors can raise the price. Self-hosting is worth it when you already run infrastructure, and a poor trade when you do not.
- **[Orchestration](../patterns/distributed/coordination/container-orchestration.md) you run yourself** — Not a platform. It is here to show the work that a platform saves you. You take a Kubernetes cluster and add the ingress, certificates, pipeline and observability that a platform hands you. Kubernetes is Apache-2.0, from the CNCF. Amazon EKS, Google Kubernetes Engine and Azure Kubernetes Service run the control plane for you, and their automatic modes run the nodes too. The rest stays yours, which is the correct trade once you have a team whose job this is.

## How they compare
<!--meta block=matrix-->

| Criterion | Heroku | Cloud's own platform | Container-native | Self-hosted PaaS | Orchestration you run |
| --- | --- | --- | --- | --- | --- |
| What you hand it | a repository, or on Cedar an image | a repository or an image; ECS Express Mode takes only an image | a repository or an image | a repository or an image | an image plus its manifests |
| Deployable unit | a buildpack slug, or a standard (OCI) image | image, or a runtime bundle | a standard container image | a standard container image | a standard container image |
| Cost of leaving | high — you replace each add-on, even with a standard image | moderate — an image runs elsewhere, but you replace the provider's database, private network and sign-in | low for the app, whose image runs anywhere; you move the database yourself | low for the app; you move a database you run on it, and the platform's operating work stays with you | low for the app, whose image runs on any cluster; you edit manifests that name the provider's storage or load balancer, and move a rented database |
| Who operates it | the vendor | the provider | the vendor | you | you; a managed cluster takes the control plane, and the tooling stays yours |
| Reaches your existing private network | only from a paid Private Space on Cedar; not yet on Fir | yes, natively | Fly.io by WireGuard, Render to AWS by PrivateLink on a Pro plan; Railway needs a Tailscale bridge; DigitalOcean reaches only its own cloud | yes, it is your network | yes, it is your network |
| Scale to zero | no; only the flat-fee Eco dynos sleep | Cloud Run and Container Apps by default, App Engine standard too; App Service, Elastic Beanstalk and ECS Express Mode keep an instance running | Fly.io by default, Railway when you switch it on; Render only on its free tier; DigitalOcean only in a private preview | yes on Knative; the others keep your container running by default | for web requests, with an add-on such as Knative |
| Where databases come from | the add-on marketplace | the provider's managed databases | the platform's own managed offerings; on Railway you switch on failover yourself | you run them, or rent them elsewhere | you run them, or rent them elsewhere |
| Compliance and residency control | HIPAA and PCI DSS cover only on Shield Private Spaces; Heroku's own pages disagree on whether these need an Enterprise contract, so ask first; the vendor's regions | the provider's own certificates and controls, in its regions | HIPAA cover from Render (Scale plan), Railway (yearly spend commitment) and Fly.io, but not for DigitalOcean App Platform. Fly.io has no PCI DSS attestation; ask the others about theirs. The vendor's regions | any location; you build and prove the controls | any location; you build and prove the controls, except for a control plane that a provider runs |
| What the premium buys | the most operating removed, and a marketplace of add-ons | integration with what you already run | operating removed, with an app image you can move | none with the open-source tools, where you spend your own time; OpenShift and Tanzu Platform charge a subscription | no platform premium, but EKS, GKE and the paid AKS tiers charge from 0.10 dollars an hour for each cluster; you also pay a team to run it |
| Adds instances under load | yes on Cedar, with Performance, Private or Shield dynos; not yet on Fir | yes, within limits you set; App Service from its Standard tier | Render from its Pro plan, and DigitalOcean; Fly.io's proxy starts only machines you created, and an autoscaler app that you run can create more; on Railway you set the number of replicas | yes on Knative, OpenShift and Tanzu Platform, once you set the rules, and on Dokku with Kubernetes. On the others you set the number of instances or servers | yes, once you set up an autoscaler |

## Choosing
<!--meta block=choosing-->

Choosing an application platform starts with your own cloud's. If your workload already lives on one cloud, that cloud's platform is the default, on one bill; leave it only for a reason below.

With no cloud to stay on, choose a container-native platform when you want the operating done for you and an easy exit. The unit of deployment is a standard image, so the app is portable; a database that you keep there is a separate move. That suits a new product with an unknown future.

Choose Heroku instead when you run an ordinary web application and want databases, logging and email from one marketplace, on one bill. For speed to first deploy alone, Render and Railway also build from a repository, and they cost less to leave. The exit is expensive: you replace the build and each add-on. Do not count on a feature that is missing today, such as autoscaling on Fir.

Choose self-hosted when you already operate infrastructure and the platform's extra price has become a large part of your bill. Choose it too when residency and compliance rule out the alternatives. Do not adopt it to save money before you can operate it.

Two conditions override everything above. The first is a need your platform does not support, so check the other platforms on this page before you run Kubernetes. For files that persist, Container Apps and Cloud Run mount a network share for several instances, but Cloud Run does not lock files. Fly.io, Railway and Render attach a disk that serves one instance, with no live copy on another. Fly.io, Railway and Azure Container Apps accept non-HTTP traffic. Cloud Run and Container Apps run sidecars and GPUs. Run Kubernetes when none covers the whole need.

The second is bursty, request-driven traffic with real idle periods, where scale-to-zero usually outweighs the other criteria. Measure the idle share from your request logs, and if it is real, filter by the scale-to-zero row first. The price is a slower first request while an instance starts. ECS Express Mode and Elastic Beanstalk do not scale to zero, so on AWS look at Lambda functions instead.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Stay on your cloud's own platform** — Your PostgreSQL runs on Cloud SQL in Google Cloud. Deploy the service on Cloud Run, connected to the same private network. It reaches the database at its private address and signs in with its own service account, with no bridge to a second vendor.
- **Ship a standard container image when the future is unknown** — A new booking service gets 200 requests a day and has an unknown future. Package it in a [standard container image](../patterns/distributed/coordination/containerization.md) and run it on Render or Fly.io. If the platform stops fitting, you carry the same image elsewhere in about a sprint.
- **Price the platform in engineer-hours** — Illustrative numbers. An invoicing service costs 300 dollars a month on a platform and 60 on raw servers. Running the servers takes 5 hours a month at 80 dollars an hour, or 400 dollars. Keep the platform: the break-even is 3 hours a month.
- **Self-host when you already run the servers** — In 2023, 37signals moved seven apps from AWS to its own hardware, using Kamal. It added no staff and expects to save over 10 million dollars over five years, about 4 million of it from moving file storage too. The saving holds because the team already knew how to operate them.

### Bad
<!--meta polarity=bad-->

- **Adopt the platform's build system and add-ons by default** — You build a customer portal on Heroku's buildpacks. Add-ons supply its database, search and email. Leaving later means a new build and three replacements. Build from a Dockerfile instead, and only the add-ons need replacing.
- **Self-host to cut the bill before you can operate it** — You move an order API off the platform to save 400 dollars a month. Build, routing, TLS and secrets now fall to your team at 80 dollars an hour, so past 5 hours a month the saving is gone. Self-host only when that work measures under 5 hours.
- **Force a workload the platform cannot support** — A photo service keeps its uploads on local disk, and you run it on Heroku. A dyno loses its files at each restart, so you copy them out and back. Keep the uploads in an [object store](object-stores.md) instead, such as Amazon S3, and the service can stay. A disk on Render or Fly.io serves only one instance.
- **Keep session state in the process** — A shop keeps each basket in the memory of its process. The platform replaces instances when it scales or deploys, so shoppers lose their baskets. Make it a [stateless service](../patterns/distributed/routing/stateless-service.md) and store baskets in a database.

## Use cases
<!--meta block=usecases-->

- **A team with no one to run servers** — No engineer owns builds, routing, TLS and secrets. A platform turns that work into configuration, so your hours go to the product instead.
- **A stateless web service on hand-patched servers** — The service already keeps nothing in the process. A platform takes over build, routing and TLS, and replaces instances freely without losing anything.
- **Bursty traffic with real idle time** — Requests arrive in bursts and the service sits idle between them. Start with Cloud Run, Azure Container Apps or Fly.io, which stop charging for compute until a request arrives.
- **A prototype where the first deploy is what counts** — You need a conventional web app live fast, and the code is disposable. Heroku, Render and Railway each build it from the repository. Accept that leaving Heroku's add-ons later takes a rebuild, not a redeploy.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Twelve-Factor](../themes/twelve-factor.md) — Platforms assume the app holds the twelve-factor properties.
- [Cloud Native](../themes/cloud-native.md) — Cloud Native explains what such a platform takes over, and what a managed orchestrator still leaves you.

**Alternative to**

- [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md) — A platform does the orchestration that you would otherwise run yourself

**Specializes**

- [Compute](../capabilities/compute.md) — The managed-platform product decision inside the compute capability

**Requires**

- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — The platform replaces instances freely, so anything held in a process is lost

**Implements**

- [Autoscaling](../patterns/distributed/routing/autoscaling.md) — Most managed platforms add instances by themselves within limits you set, so you configure this pattern and do not build it
- [Containerization](../patterns/distributed/coordination/containerization.md) — Container-native and self-hosted platforms run a standard container image, so the image is the unit you can carry to another platform.

<!-- relationships:end -->
