---
title: Context Map
description: One diagram of every bounded context and the relationship between each pair
area: ddd
owner: Oleksandr Derechei
tags: [domain-modeling, boundaries]
status: stable
aliases: [context mapping, DDD context map, bounded context map, upstream downstream relationships]
solves: [two teams changed a shared model and broke each other without warning, we cannot tell which team has to adapt when another team changes its data, a legacy system bleeds its odd model into everything that calls it, teams argue about who owns an integration because nobody wrote down who depends on whom]
asks: ["How do I draw how our teams' domain models depend on each other, and who must follow whose changes?", "What do you call the picture that labels links between teams' models as partnership, conformist, shared kernel or customer-supplier?", Is there a simple drawing that shows which group has to follow which other group's rules?, "Before paying for an anticorruption layer, how do we document which subdomain integrations are conformist and which are customer-supplier?"]
---

# Context Map

A context map is the drawn, kept-current picture of every bounded context in a system and the named relationship between each pair of them. Who depends on whom, and who must adapt, becomes a decision the teams can see.

## What it is
<!--meta block=description-->

Teams on a large system use the same words for different things and depend on each other's models without saying so. An integration then breaks the day one side changes. A context map names every bounded context and draws the relationship between each pair: who is upstream, who adapts, and who translates. It turns hidden team dependencies into decisions you can see, discuss and change.

## Explained
<!--meta block=explain-->

A context map is one diagram that lists every [bounded context](./bounded-context.md) and labels the line between each pair that integrates. A label such as conformist says which side is upstream, which is downstream, and how downstream reacts. Partnership, shared kernel and separate ways name no upstream. Draw the map from how the teams really work today, not from how you wish they did. Without the map, each integration is an accident: a team finds out it was downstream of another only when that team changes a field. With it, you decide where to pay for an [anticorruption layer](./acl.md), where to demand a contract, and where to accept the other model. Choose it over a plain architecture diagram when the question is who has to adapt, since a box-and-arrow diagram shows traffic and not power.

- **It goes stale.** Teams and contracts change faster than diagrams; give one named owner a quarterly review and date the map.
- **It records what is, not what you want.** Draw the relationships that exist, including conformist ones you dislike, then plan to change them.
- **Labels hide mismatches.** Both teams may say partnership while one behaves as supplier; ask each side to name its own role.

**Example.** A shop has Sales, Billing and a 15-year-old enterprise resource planning (ERP) system. The first map shows Billing conforming to the ERP's customer record, which has 42 fields and three meanings of status. Every ERP release in the last year broke Billing, four times in all. The team marks that line conformist, then buys a two-week anticorruption layer that maps the ERP record to a 9-field Billing customer. The next ERP release changes 6 fields and touches one mapper. The map also shows Sales and Billing as customer-supplier, so Sales now reviews Billing's invoice requests in planning. The cost: a mapper to maintain, Sales' planning time, and one more diagram to review each quarter.

## How it works
<!--meta block=structure-->

You draw one box per [bounded context](./bounded-context.md) and one line per pair that has to exchange anything. Add a dashed line for a pair you decided not to integrate. Label each line with the relationship, and mark which end is upstream. Partnership and shared kernel have no upstream end, because both sides change together. Separate ways has none, because nothing flows. Upstream drives the interface; how far downstream can steer it depends on the label. The labels come from Eric Evans' Domain-Driven Design (2003), and his Domain-Driven Design Reference (2015) added partnership and big ball of mud. The anticorruption layer sits on the downstream side, open host service and published language on the upstream side.

```mermaid caption="How does a team find out who has to adapt when an interface changes? Each line carries a relationship; an arrow runs from upstream to downstream, and separate ways, with no upstream, is an undirected dashed line."
flowchart LR
    Sales["Sales"]
    Billing["Billing"]
    Shipping["Shipping"]
    Legacy["Legacy ERP"]:::ext
    Reporting["Reporting"]
    Sales -->|"1 customer-supplier"| Billing
    Sales -->|"2 open host service + published language"| Shipping
    Legacy -->|"3 anticorruption layer"| Billing
    Legacy -->|"4 conformist"| Reporting
    Shipping -.-|"5 separate ways"| Reporting
    classDef ext stroke-dasharray:4 4
```

Read each line as a sentence, such as "Billing is downstream of Sales, and Sales plans for Billing's needs". The map describes teams and the power between them, not code, so it changes when the organisation does.

## Variations
<!--meta block=variations-->

- **Partnership** — Two contexts succeed or fail together, so their teams plan and release in step and share the cost of any interface change. Use it when neither side can ship without the other.
- **Shared kernel** — Two contexts own a small slice of model and code in common, changed only by agreement and tested by both. It saves duplication and couples the two teams' release schedules.
- **Customer-supplier** — Upstream treats downstream as a customer: it takes the downstream team's needs into its plan and negotiates the contract. Downstream has a voice, and upstream accepts the duty.
- **Conformist** — Downstream adopts the upstream model as it is, because upstream will not change for it. It is the cheapest to build, gives your model no protection, and every upstream change lands in it.
- **[Anticorruption layer](./acl.md)** — Downstream translates the upstream model into its own at the border. The translation keeps a poor or shifting upstream model out of your own, at the price of a mapper you maintain.
- **Open host service** — Upstream publishes one well-defined protocol for everyone who integrates, instead of a custom bridge for each consumer.
- **Published language** — A documented, shared exchange format, such as a schema or a standard, that both sides translate to and from. It usually travels with an open host service.
- **Separate ways** — The two contexts do not integrate at all. Where the link would cost more than duplicating a little functionality, you cut it.
- **[Big ball of mud](../../hazards/big-ball-of-mud.md)** — A legacy context with no clear model. Draw it as one box and translate at its border rather than conform.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Makes team dependencies visible.** A surprise break between two services becomes a labelled line someone owns.
- **Forces an honest choice per boundary.** Naming a relationship makes the team decide who adapts, instead of drifting into one.
- **Shows where to invest in protection.** Every conformist line to a model you dislike is a candidate for an anticorruption layer.
- **Gives newcomers the system's real shape.** A context map shows it in one page, which no code listing does.

### Cons
<!--meta polarity=con-->

- **Goes stale.** A map nobody updates misleads the readers who trust it.
- **Records the power between teams.** A team can dispute an unflattering label such as conformist, so agreeing on the real map takes time and meetings.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several teams own several models** and their integrations keep breaking in surprising places.
- **You are splitting a monolith** and need to decide which seams get translation and which get a shared contract.
- **A legacy system sits beside a new one** and you must say who adapts to whom.
- **You are planning a reorganisation** and want to see which team boundaries cut across tight coupling.

### Avoid when
<!--meta polarity=avoid-->

- **One team owns one model.** There are no boundaries to map, and the diagram is decoration.
- **You have not named the bounded contexts yet.** Draw those first, because a map of unclear boxes encodes the confusion.
- **Nobody will own the review.** Skip the map rather than let it rot.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Mark the conformist line, then buy a translator** — Four ERP releases in one year broke Billing, which conforms to a 42-field ERP customer record. Label that line conformist, then spend two weeks on an anticorruption layer that maps it to a 9-field Billing customer. The next release changes 6 fields and touches one mapper, not all of Billing.
- **Ask each team to name its own role** — Two teams both call their line a partnership. Ask each side separately who adapts when the interface changes. If one side always takes the change as it comes, the line is conformist, so relabel it. The downstream team can then negotiate a place in the upstream plan, or build an anticorruption layer.
- **Label every seam before you split a monolith** — Draw the contexts you plan to extract. Decide each line before the first service ships. Mark a seam with an unstable model on one side as an anticorruption layer. Mark a seam with many consumers as an open host service with a published language. Each team then knows its integration duty on day one.
- **Cut a link that costs more than it saves** — Two contexts integrate only to share a small lookup. Yet every change to the lookup needs a meeting of both teams. Mark the line as separate ways and duplicate the lookup in each context. You pay for a little duplicated code, and both teams release on their own schedule again.

### Bad
<!--meta polarity=bad-->

- **Drawing the relationships you wish you had** — The map shows a partnership because that is the goal. In fact, one team conforms to the other. Readers trust the diagram, so nobody plans protection for the conformist side. The next upstream change breaks it exactly as it did before the map existed.
- **Publishing a map that nobody owns** — The map is drawn once in a workshop and never dated or reviewed. Because readers trust it, a stale map misleads more than no map. Name one owner, date the map and review it each quarter, or skip it.
- **Mapping boxes that are not yet bounded contexts** — The team draws a map over one shared model whose boundaries nobody has named. Every line then connects two parts of the same unclear model. The diagram records no decision, so name the contexts first and map them second.
- **Passing off a traffic diagram as a context map** — A box-and-arrow diagram shows which service calls which. It does not say who is upstream or who adapts. Who pays when an interface changes stays unanswered, and the next break is still a surprise. Label each line with its relationship, and mark the upstream end where the relationship has one.

## Use cases
<!--meta block=usecases-->

- **Integrations break in surprising places** — Several teams own several models, and a change in one keeps breaking another nobody thought was connected. Map every pair that integrates and give each line an owner.
- **A legacy system sits beside a new one** — You must say who adapts to whom. Otherwise the new system copies the old model by default. The map makes that a decision: conform, translate, or cut the link.
- **Splitting a monolith into services** — You need to decide which seams get translation and which get a shared contract. The map puts each choice on one page, where both teams can see and argue it before code ships.
- **Planning a team reorganisation** — Draw the map against the proposed teams. A team boundary that cuts across tight coupling shows up as a line that needs both teams in every release. You can then move that boundary before the reorganisation starts.
- **Deciding where to spend on protection** — You have budget for one translation layer and several conformist lines. Fund the line whose upstream releases broke you most often first.
- **Onboarding engineers to a large system** — A newcomer reads the code one service at a time and never sees who depends on whom. The map shows it on one page.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a context map as data: ask who must react when one context breaks its interface"
type Relationship =
  | "partnership" | "shared-kernel" | "customer-supplier" | "conformist"
  | "anticorruption-layer" | "open-host-service" | "published-language" | "separate-ways";
type Peer = "partnership" | "shared-kernel" | "separate-ways";   // lines with no upstream

type Edge =
  | { upstream: string; downstream: string; kind: Exclude<Relationship, Peer> }
  | { sides: [string, string]; kind: Peer };

const map: Edge[] = [
  { upstream: "Sales",  downstream: "Billing",   kind: "customer-supplier" },
  { upstream: "Sales",  downstream: "Shipping",  kind: "open-host-service" },
  { upstream: "Legacy", downstream: "Billing",   kind: "anticorruption-layer" },
  { upstream: "Legacy", downstream: "Reporting", kind: "conformist" },
  { sides: ["Shipping", "Reporting"], kind: "separate-ways" },   // a decided non-link
];

// Who must react when `context` makes a breaking change to the interface it exposes?
// An anticorruption layer absorbs it in the mapper; any other downstream adapts its own code.
// A model change behind an unchanged interface reaches no downstream.
function mustReact(context: string): { who: string; translated: boolean }[] {
  return map.flatMap(e => {
    if ("upstream" in e)
      return e.upstream === context
        ? [{ who: e.downstream, translated: e.kind === "anticorruption-layer" }] : [];
    if (e.kind === "separate-ways" || !e.sides.includes(context)) return [];
    return [{ who: e.sides.find(s => s !== context)!, translated: false }];  // peers change together
  });
}

mustReact("Legacy");
// [{ who: "Billing", translated: true }, { who: "Reporting", translated: false }]
```

## In the wild
<!--meta block=wild-->

- **Context Mapper** — open source since 2018, v6.12 in 2024; keeps the map as code (CML) and generates its diagram {#wild-context-mapper}
- **Lakeside Mutual** — sample insurance system; Context Mapper's map of it shows an open host service with one conformist and one anticorruption layer downstream {#wild-lakeside-mutual}
- **Domain-Driven Design (DDD) Crew Context Mapping** — open starter kit since 2020; a cheat sheet and Miro board of the relationship labels {#wild-ddd-crew-context-mapping}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Service Boundaries](../../themes/service-boundaries.md) — Record how each pair of bounded contexts relates on a single map. {#fluency-service-boundaries}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Anti-Corruption Layer](./acl.md) — An anticorruption layer (ACL) is the relationship drawn on a line where the downstream context translates the upstream model
- [API Gateway](../distributed/routing/api-gateway.md) — An application programming interface (API) gateway can expose the open host service that the map shows on a line
- [Aggregate](./aggregate.md) — Each context on the map holds its own aggregates and exposes only some of them
- [Bounded Context](./bounded-context.md) — Each box on the map is one of these.
- [Conway's Law](../../principles/conways-law.md) — The map records which team boundaries the system's structure follows, and where they cut across tight coupling.
- [Canonical Data Model](../messaging/canonical-data-model.md) — A published language is a shared format; the map says which side owns it
- [Entity](./entity.md) — Each context decides which concepts are entities

<!-- relationships:end -->
