---
title: Prefer Managed Services
description: Run only what your users pay you for; rent the rest
area: principles-systems
owner: Oleksandr Derechei
tags: [operations, maintainability, resource-management]
status: stable
aliases: [buy vs build, build vs buy, managed vs self-hosted, rent vs run, use SaaS instead of self-hosting]
solves: [two engineers spend most of every week keeping the database alive, we have never actually tested whether our backups restore, the on-call rotation is mostly for infrastructure nobody wanted to own, we built our own queue and now only one person understands it, our small team patches and babysits servers instead of building the product customers pay for]
asks: [How do I decide whether to host Postgres ourselves or pay a cloud vendor to operate it for us?, What is the rule that says to outsource commodity infrastructure and only operate what sets your company apart?, Is it better to pay someone else to look after our database or do it on our own?, "At what scale does self-operating Kafka get cheaper than the hosted offering once salaries, egress fees and lock-in are counted?"]
---

# Prefer Managed Services

Let a provider run your commodity capabilities: a database, a queue, a cache or an identity system. Running them is the provider’s full-time job. Engineering attention is the scarcest thing you have. Spending it on infrastructure that no customer pays you for is a decision, even when nobody made it deliberately.

## What it says
<!--meta block=description-->

Where a capability is a commodity, rent it rather than run it. A database, broker, cache, object store or identity system is a standing commitment to patching, upgrades, restored backups, failover and on-call. Your users pay for none of it. Hand it to a provider and spend attention on what only you can build. Geoffrey Moore calls this “core” and the rest “context” (Living on the Fault Line, 2000). The AWS Well-Architected Framework gives similar cloud advice: use managed services.

## Explained
<!--meta block=explain-->

Rent a commodity capability, such as a database, a message broker, a cache or an object store, instead of running it. Decide per capability. Build it yourself only for one of three reasons. It sets you apart, no offering meets a requirement you can state exactly, or renting costs more than running it at your scale. The exit cost is data migration, egress fees (the charge to move data out) and behaviour differences. Estimate it at adoption, and re-run the arithmetic, salaries included, whenever scale grows tenfold.

- **Lock-in.** Services are cheap to enter and often costly to leave, so sketch the exit and the growth curve of the bill when you adopt.
- **Borrowed outages.** A provider's limits and outages become yours, so decide which capabilities deserve a second path: another provider, or a fallback you run.
- **Thin know-how.** A team that never ran the thing often cannot debug it, so keep enough understanding to reason about it.

**Example.** A 6-person team needs Postgres. Running it means patching, backups, a standby server and on-call: a fifth of an engineer's time. A managed instance costs 400 dollars a month with backups and zone failover. It passes their test: writes stay in the European Union. They rent it behind a repository interface. Two years later traffic has grown tenfold and the monthly bill is 4,000 dollars. They price the build. A fifth of an assumed 180,000-dollar yearly salary, with employer taxes and benefits, is 3,000 a month. Two servers add 1,500 and incident hours 500, or 5,000 before migration. Renting costs less, so they keep it. Failover covers an instance or zone, so in a provider-wide outage they can only wait.

## Why it helps
<!--meta block=rationale-->

The work you avoid is the work that never appears in a plan. Plans rarely estimate the afternoon lost to a bad minor-version upgrade. They leave out the sprint spent proving that backups restore. They leave out a year of on-call nights, shared by the only four people who understand the broker. That is what running a commodity yourself costs, and it is paid in hours taken from the product.

The second thing you buy is protection on the day a server or a zone fails. A managed store can copy data across zones, take point-in-time backups and, once replicas are configured, fail over without a human. A small team usually reaches that durability only after several incidents teach it what to build. You get that protection only in the tier you configure and pay for, so check what the default gives you. Renting costs a line item you can see and argue about. Building adds the cost of those incidents, which no bill shows.

## Applying it
<!--meta block=applying-->

Decide it capability by capability, never once for the whole system:

- Write down what your users actually pay you for, and defend that list. Everything on it deserves your best engineers. Everything off it is a candidate for a provider to run, and whoever wants to keep it in-house must show why.
- Start with the storage tiers, which usually carry the most operating work and the least that sets you apart. A managed relational database, a hosted [Object Storage](../patterns/distributed/routing/object-storage.md) service and a [Distributed Cache](../patterns/caching/distributed-cache.md) you never patch remove a frequent source of unplanned weekend work.
- Rent what connects your services next: a hosted broker behind a [Message Queue](../patterns/messaging/message-queue.md), or a managed [API Gateway](../patterns/distributed/routing/api-gateway.md) in front of them. Each replaces a system that is cheap to set up and expensive to keep healthy under real traffic.
- State the requirement before you shop, as something an offering passes or fails. A test is “writes acknowledged inside a named jurisdiction”. The worry “will it be flexible enough?” is not a test. A team that acts on it builds a system that it still maintains in five years.
- Make your code portable at one point, not throughout. Reach the service through an interface your own code owns, so a replacement changes one adapter. Data migration and egress remain the exit cost. Do not limit yourself to the features that every provider shares, because that discards the reason you rented the service.
- Keep your own processes free of state, so that they need no migration when the rented service changes. A [Stateless Service](../patterns/distributed/routing/stateless-service.md) holds no session and no local durable state. You can then resize instances, migrate a store or go through a provider failover.
- Price the build as a method, not a guess. Use monthly figures: add hardware, the fraction of an engineer’s time multiplied by loaded salary, and incident hours multiplied by your cost per hour. Count on-call time in that fraction. Loaded salary is pay plus employer taxes and benefits. Add the one-off cost to build and migrate, divided by the months you expect to run it. Take each input from your own payroll and incident log. An estimate that lists only infrastructure omits staff and incident cost, so it is too low.
- Re-run the arithmetic whenever scale moves by an order of magnitude, and whenever the monthly bill reaches your estimate of the build. Set a budget alert at adoption with that estimate as its trigger, so nobody has to watch the bill. A rental that was the obvious choice at a tenth of today’s traffic can be the wrong one now.

Access, network and configuration stay yours when you rent. Renting applies [Keep It Simple](./kiss.md) and [You Are Not Going to Need It](./yagni.md) to infrastructure. Run a capability yourself only when it sets you apart, no offering meets a stated requirement, or the priced build costs less than the bill. That price includes the build and migration work.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Write the requirement as a test an offering passes or fails** — You can test every offering against "writes stay inside the European Union". Each one passes or fails, and you rent one that passes. A worry such as "will it be flexible enough?" never passes or fails, so it stalls the choice or becomes a reason to build.
- **Spend the freed attention on what only you can build** — You rent the database, the broker, the cache and the identity system. None sets your product apart, and each passes your stated requirements. The hours that patching and upgrades took now go to the feature your users pay for. Access, network and configuration mistakes stay yours.

### Bad
<!--meta polarity=bad-->

- **Building your own broker in case the managed one does not fit** — The team names no requirement the managed broker fails, only a worry. It builds its own and now owns patching, upgrades, restored backups, failover and an on-call rotation for good. None of that work reaches a user.
- **Treating the provider failover as your whole availability plan** — Zone failover covers a failed instance or zone, not a provider-wide outage. When the provider is down for 90 minutes, you can only wait. Price that downtime against building and running a second path, and accept the wait only where the second path costs more.
- **Calling the provider’s client library from every module** — Your code owns no interface to the service. Every module depends on the provider, so leaving becomes a rewrite of every module.
- **Pricing the build against hardware alone** — Hardware next to the monthly bill makes running it yourself look cheaper. The comparison leaves out engineer time, on-call work and incident hours, so it understates the build. The team builds, then pays in on-call time nobody budgeted.

## Use cases
<!--meta block=usecases-->

- **A small team needs a relational database** — Running it means patching, backups a person has restored, a standby server and an on-call rotation. A managed instance hands most of that to the provider, so those hours go to the product. Access, network and configuration mistakes stay yours.
- **A new service needs a cache tier or a message broker** — Running either one means patching, sizing and failover. Renting it leaves you its settings and the code that uses it. Rent both unless no offering meets a stated requirement or the priced build costs less.
- **You must store files durably at large scale** — Durability at scale is work you must otherwise build and then staff. Rented object storage moves that work to the provider. The durability you get is the tier you configure and pay for, so check what the default gives you. At large, steady volume, compare the bill with a priced build.
- **Users must sign in and be authorized** — Identity is a commodity that does not set your product apart. A home-grown system adds security risk and gives your users nothing extra. Rent it unless no offering meets a stated requirement or the priced build costs less.
- **Your APIs need routing, authentication and rate limits** — An API gateway is a standard product for these, and it rarely sets you apart. Rent the gateway and keep your code behind it, unless a limit, such as payload size, fails your requirement or the priced build costs less.
- **You want compute instances you can replace at will** — Push state into managed stores and each instance holds nothing it cannot lose. Replacing or adding one then needs no data migration.

## Taken too far
<!--meta block=overreach-->

Managed services are cheap to enter and often expensive to leave. The bill can also grow faster than you expect. A bill that is trivial for a small workload can exceed the cost of running it yourself once the workload is large and steady. Nobody sees that point unless a person or a budget alert watches for it. Dropbox reached that point with Amazon S3. By October 2015 its own storage system, Magic Pocket, served 90% of its user data. Estimate the exit and sketch the growth curve at the moment you adopt, while you still have the option not to.

A provider’s limits become your limits. A cap on payload size, a maximum retention or a query timeout you cannot raise is harmless until a requirement exceeds it. Then it is an architecture problem, not a configuration one. Some decisions are also not yours to make. A data-residency rule, an air-gapped deployment or a certification a customer demands can rule an offering out, whatever its engineering merits.

The provider’s outages become your outages as well. You cannot roll back somebody else’s deployment, and the honest thing to tell your own users during that hour is that you are waiting. A second path removes that wait: another provider, or a fallback you run. Build one when the yearly outage cost that it avoids is higher than its yearly cost, with the build spread over its life. Otherwise accept being down with the provider. To estimate the outage cost, multiply the yearly outage hours in the provider’s incident history by your cost per hour down. The availability in a service level agreement sets when you get credits, so it is not a forecast. Changes also arrive on the provider’s schedule: forced upgrades at a version’s end of life, deprecations and price changes.

The subtlest cost is the understanding you never acquire. Debugging needs a model of how the thing behaves. A team that has never run one often lacks that model when the managed version fails in a way the console does not explain. It cannot say how the database plans a query, or what the broker does when one consumer stalls. Keep enough depth to reason about what you depend on, and treat the provider’s documentation as required reading. When “we use the managed one” stops being a decision, it is a [Golden Hammer](../hazards/golden-hammer.md), the one tool you reach for whatever the problem.

## Sources and cases
<!--meta block=wild-->

- **[AWS Well-Architected Tool](https://aws.amazon.com/about-aws/whats-new/2018/11/introducing-aws-well-architected-tool)** — 2018; reviews a workload against framework best practices, which now include SUS05-BP03 Use managed services. {#wild-well-architected-tool}
- **[Wang and Casado on cloud cost](https://a16z.com/the-cost-of-cloud-a-trillion-dollar-paradox/)** — 2021; experts' estimate: large self-run workloads cost a third to half as much as in the cloud. {#wild-cost-of-cloud}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Identity providers](../comparisons/identity-providers.md) — Compares identity products that you rent with ones that you run yourself
- [Object stores](../comparisons/object-stores.md) — Picks which blob store to rent or run
- [Object Storage](../patterns/distributed/routing/object-storage.md) — Durability at scale is work you would otherwise build and then staff
- [Distributed Cache](../patterns/caching/distributed-cache.md) — Running a cache tier means patching, sizing and failover; renting one leaves you its settings and the code that uses it
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — A gateway for routing, authentication and rate limits rarely sets you apart, so rent it unless a limit fails a stated requirement or the priced build costs less
- [Message Queue](../patterns/messaging/message-queue.md) — A broker you build needs patching, failover and on-call for as long as you use it; rent one unless no offering meets a stated requirement or the priced build costs less
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — Push state into managed stores and the compute becomes disposable
- [Keep It Simple (KISS)](./kiss.md) — The simplest system is the one with fewer parts you personally operate
- [You Aren't Gonna Need It (YAGNI)](./yagni.md) — Run a platform yourself only for a reason you can state today: it sets you apart, no offering fits, or renting costs more
- [Design for Operations](./design-for-operations.md) — Renting a service moves the operational burden; it does not delete it
- [Identity Is the Perimeter](./identity-as-perimeter.md) — Identity is a strong case for renting: a flaw in a home-grown sign-in exposes everything behind it
- [Repository](../patterns/enterprise/repository.md) — The interface your own code owns is a repository; swapping the rented store changes one adapter, but the data must still move
- [Key-value & cache stores](../comparisons/key-value-stores.md) — Managed caches are a worked case: rent a cache that runs an open-source engine, so you can move it without a rewrite
- [Load balancers, proxies & gateways](../comparisons/load-balancers-and-gateways.md) — Edge balancing is a worked case: the cloud balancer scales, patches and fails over without you
- [Compute](../capabilities/compute.md) — Compute is a worked case: you patch less of the machine with a managed container than with a virtual machine, and less again with a function

<!-- relationships:end -->
