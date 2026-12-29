---
title: Build for the Needs of the Business
description: "The non-functional numbers are requirements, and the business owns them"
area: principles-systems
owner: Oleksandr Derechei
tags: [operations, availability, maintainability]
status: stable
aliases: [non-functional requirements, NFRs, service level objectives, availability target, RTO and RPO]
solves: [nobody can tell me how much downtime a year the product is actually allowed, we found out during the outage that losing an hour of orders was not acceptable, the requirement just says the system must be highly available, our uptime promise to customers is higher than what our own suppliers promise us, the monthly bill doubled and nobody had a number it was supposed to stay under]
asks: [How do I get a product owner to agree on recovery time and tolerable data loss before choosing a database?, What is the rule that every architecture choice must trace back to a target some stakeholder signed off?, "Who should decide how long our site can be broken, the programmers or the people who run the company?", "Stakeholders ask for four nines, which forces a second region; how do I present the price so they choose?"]
---

# Build for the Needs of the Business

The product's targets for downtime, recovery time, data loss and cost are business decisions with a business owner. A number that nobody wrote down is still set, by whoever wrote the code. The team finds out during the incident.

## What it says
<!--meta block=description-->

“Every design decision must be justified by a business requirement,” says Microsoft's Azure Application Architecture Guide (2017). This page is mostly about non-functional requirements: downtime a year, recovery time, tolerable data loss and cost. Each has a business owner. Engineering prices each choice, then builds to the number that the owner picks. [You Are Not Going To Need It (YAGNI)](./yagni.md) asks what to build, and [Keep It Simple (KISS)](./kiss.md) how simply. This principle asks which targets the system must meet.

## Explained
<!--meta block=explain-->

Write each non-functional number down as a requirement with a business owner's name beside it. If nobody asks the business, the numbers are still set, because an engineer assumes one while choosing a database. Everyone learns which one during the outage. Convert each uptime target to minutes or hours and read it back to whoever asked: 99.9% a year is about 8.8 hours of downtime. Before you pick a database, ask how long the service can be down and how much data you can lose. Skip the exercise for a throwaway prototype.

- **An ambitious target is paid for.** 99.99% uptime leaves 53 minutes of downtime a year, which makes recovery by hand risky. Show the price first.
- **A stakeholder's figure is only a request.** It becomes a requirement once they have seen the cost and still want it.
- **Numbers go stale as the business changes.** Recompute them when it re-plans, and lower a target as readily as you raise one.

**Example.** A product owner asks for 99.99% uptime on checkout. Engineering reads it back: 53 minutes of downtime a year, 4.4 minutes a month. Recovery by hand rarely fits in that, so failover and the rollback of a bad release must be automatic. The availabilities of checkout's dependencies in its one region multiply to about 99.95%, so the design also adds a second region. That doubles the infrastructure bill from 20,000 to 40,000 dollars a month. Seeing the price, the owner picks 99.9% for checkout, 8.8 hours a year, and 99% for recommendations. The owner also agrees that recommendations are turned off first under load.

## Why it helps
<!--meta block=rationale-->

A target lets a review judge an architecture. Nobody can design for “highly available” or test it. A target of 99.9% is a budget of about 8.8 hours of downtime a year. A design review can ask whether deploys, dependency failures and one bad night fit inside it. Every further nine divides that budget by ten. Each one usually takes automatic failover and more copies in more failure domains (parts that one fault takes down together). So the target can drive much of the cost.

Recovery is two separate numbers, and each one decides a different part of the design. How long you can take to come back decides whether standby capacity is already running and whether failover is automatic or manual. How much data you can lose decides the replication mode. Asynchronous [Replication](../patterns/distributed/coordination/replication.md) is cheap and fast, but failing over to the follower loses the writes it had not received. It fits only a data-loss target above zero. To lose nothing when one copy fails, acknowledge each write only after a second copy has it. That adds a round trip to every write. Replication also copies a bad delete, so you still need backups.

## Applying it
<!--meta block=applying-->

Get each number written down with an owner's name beside it:

- Define the measure first: what counts as a failed request, where it is measured, and what is excluded, such as planned maintenance. Then turn every “must be reliable” into a percentage over a stated window. Convert the percentage to minutes of full outage and read them back to whoever asked. An owner who is surprised by the minutes has not agreed to the target.
- Ask the two recovery questions before you choose a database. How long can we be down? That is the recovery time objective (RTO). How much data can we lose, measured in time? That is the recovery point objective (RPO). Those answers decide the backup schedule, the replication mode and the failover design, so asking them afterwards can mean a rebuild.
- Keep two different numbers: the service level agreement (SLA) that you promise and the service level objective (SLO) that you aim for. Google's Site Reliability Engineering book (2016) advises an internal goal tighter than the one you advertise. Then a small miss starts a review before it breaks the promise and costs a refund.
- Multiply your dependencies' availabilities before signing anything. A request that needs four components, each at 99.9% and failing independently, succeeds about 99.6% of the time. To promise more than your suppliers commit to, pay for extra copies in independent failure domains, or make the request work without that supplier. Copies that share a deploy pipeline, configuration or provider can all fail from one fault there. Against that fault, count them as one copy.
- State the cost ceiling as a number too. The monthly cost, or the cost per thousand requests, is a requirement with a budget owner. A design that meets every other number at four times the budget has failed a requirement.
- Decide in advance which behaviour can disappear to protect the number. Suppose checkout must hold its target and recommendations need not. Under overload, [Load Shedding](../patterns/distributed/resilience/load-shedding.md) then refuses recommendation requests to save checkout. The business makes that choice in a design review, so whoever is on call does not have to make it at 3am.
- Draw the system's boundaries around the business's own product lines: what it sells, who owns each line, how each is priced. A change to one line then tends to stay in one part of the system. In a system cut along technical layers, the same change can touch every layer. Give each line its own targets and a cost owner.
- If no owner will give a number, write down the figure you assumed, its price and who was asked. Mark it as an assumption.

A [System Design Interview](../themes/system-design-interview.md) also starts with the requirements, because nobody can judge a design without the numbers it must meet. Outside the interview, the numbers have a business owner whom you can ask.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Read the figure back in minutes and money** — A product owner asks for 99.99% uptime on checkout. You read it back as 53 minutes of downtime a year. One region cannot reach that here, and a second one doubles the bill from 20,000 to 40,000 dollars a month. Seeing the price, the owner picks 99.9%. The figure is now a requirement because its cost was seen first.
- **Ask the data-loss question before you pick the database** — Ask how long you can be down and how much data you can lose. The data-loss answer decides synchronous or asynchronous [replication](../patterns/distributed/coordination/replication.md). The downtime answer decides whether you need a running standby and automatic failover. If you ask afterwards, the database can already limit the answer.
- **Tier the targets and decide what to drop in advance** — Checkout gets 99.9% and recommendations get 99%. The owner agrees that recommendations are turned off first under load. [Load shedding](../patterns/distributed/resilience/load-shedding.md) then follows a business decision, so nobody has to invent the priority during an incident.
- **Promise customers less than you aim for** — Keep the internal goal at 99.9% and the customer promise at 99.5%. A month at 99.7% starts a review, not a refund. The gap gives you room to fix a bad month before it costs money.

### Bad
<!--meta polarity=bad-->

- **Leave the number unstated** — Nobody asks the business how much downtime it can bear. An engineer assumes a figure while choosing a database, and everyone learns which figure during the outage. The number was set anyway, by the person with the least context to set it.
- **Sign a stakeholder wish without its price** — The team accepts four nines because someone asked for it. Four nines (99.99%) leaves 53 minutes of downtime a year, too few for most recovery by hand. The team finds that out after committing. A request becomes a requirement only once its owner has seen the cost.
- **Freeze the targets at launch** — Targets set at launch are never recomputed. A service that once justified cross-region failover now earns a small share of revenue and still pays for it. A batch job that had all night now feeds a screen that someone watches. Recompute when the business re-plans, and lower a target as readily as you raise one.

## Use cases
<!--meta block=usecases-->

- **You are about to launch a service with no stated uptime target** — Ask the business owner for four figures. They are downtime a year, recovery time, tolerable data loss and the cost ceiling. Convert the uptime percentage to minutes and read it back. Without these figures, an engineer picks the numbers by accident.
- **You are choosing a database or a replication mode** — The data-loss target decides synchronous or asynchronous [replication](../patterns/distributed/coordination/replication.md). Get that figure from its owner before the choice locks it in.
- **You are sizing how much duplication to build** — How many nines the business will pay for decides how much [redundancy](redundancy.md) you need. Each further nine usually takes more copies in more failure domains. Against a bad release, copies that share a deploy pipeline count as one. Price them before anyone signs.
- **You are rating risks in a failure review** — In [failure mode analysis](failure-mode-analysis.md), compare the effect of each failure with the recovery objectives. Without them, you cannot say which recovery is too slow.
- **The business has re-planned** — Recompute every target against the new plan. Where a target is now higher than needed, you can cut cost. Where it is too low, raise it before an outage shows you.
- **You are recording why a technical choice was made** — Write the business figure beside the decision in your [architecture documentation](architecture-documentation.md). The business reason is usually the part that gets lost.

## Taken too far
<!--meta block=overreach-->

Sometimes ambition picks the target. Someone chooses four nines because it sounds serious, and nobody shows them the price set out in the [explanation](#explain). Recovery objectives copied from a template fail the same way. Someone writes “zero data loss” and never prices it. That leads to synchronous replication, and every write then takes longer.

“The business asked for it” must not end the discussion. Engineering still has to say what the request costs, what it rules out, and what the next cheapest option gives up. Passing the figure straight into a design skips that step. Stop when the owner has seen the price and chosen.

Settled numbers go stale. They were priced for one traffic pattern, one customer mix and one tolerance for a bad hour, and each of those can change. The service that once justified cross-region failover becomes 2% of revenue. A target higher than the business now needs wastes money, and customers do not complain about it. Look for it yourself each time the business re-plans.

## Sources and cases
<!--meta block=wild-->

- **[AWS Resilience Hub](https://docs.aws.amazon.com/resilience-hub/v2/APIReference/API_Achievability.html)** — 2021, next generation 2026; an assessment reports whether a service can achieve its uptime, recovery time and data-loss targets. {#wild-aws-resilience-hub}
- **[Nines are Not Enough](https://storage.googleapis.com/gweb-research2023-media/pubtools/5013.pdf)** — Jeffrey Mogul and John Wilkes, HotOS 2019; average uptime cannot tell many short outages from a few long ones. {#wild-nines-not-enough}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [You Aren't Gonna Need It (YAGNI)](./yagni.md) — Scope discipline decides what to build; this decides which numbers count as requirements
- [Keep It Simple (KISS)](./kiss.md) — The simplest design that meets the target — but the target has to be written down
- [Make Everything Redundant](./redundancy.md) — How many nines the business will pay for is what sizes the duplication
- [Analyse Failure Modes](./failure-mode-analysis.md) — The targets for recovery time and data loss show which failures have an effect the business cannot accept
- [Load Shedding](../patterns/distributed/resilience/load-shedding.md) — Which traffic is worth keeping under strain is a business call, made in advance
- [Design to Scale Out](./scale-out.md) — The growth the business plans for is a number, and it decides whether you need to scale out
- [Record Architecture Decisions](./architecture-documentation.md) — The reason behind a technical choice is usually a business one, and it is the part that gets lost
- [Replication](../patterns/distributed/coordination/replication.md) — The data-loss target decides sync or async replication, so ask it before choosing
- [System Design Interview](../themes/system-design-interview.md) — An interview starts by agreeing these numbers, before anyone draws the design

<!-- relationships:end -->
