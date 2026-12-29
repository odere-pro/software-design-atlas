---
title: DTO
description: Flat object for carrying data across a boundary
area: enterprise
owner: Oleksandr Derechei
tags: [api-design, boundaries, decoupling]
status: stable
aliases: [data transfer object, DTO, transfer object, request model, response model, API model]
solves: [my API response accidentally leaked a password hash to the client, rendering one screen fires forty tiny requests to fetch each field, renaming an internal field silently broke every mobile client, serializing my entity blows up on a circular reference, the JSON I return drags the entire object graph along with it]
asks: [How do I return only selected fields to the client instead of exposing my database entity?, "What do you call a plain class with only fields and no behaviour, used to send information between processes?", "How do I send just the bits of information another program needs, all in one go?", Should our REST endpoints map ORM entities to separate payload classes so the wire contract stays decoupled from persistence?]
---

# DTO

Carries data across a process or network boundary as a flat bag of fields — no behavior, no domain rules baked in, just the shape the far side agreed to.

## What it is
<!--meta block=description-->

Passing domain objects across a boundary leaks internal fields, and over a network it can force a call per getter. A DTO (data transfer object) is a plain, flat object that only carries data across a network call, message or screen. It holds fields and no business rules, and its shape follows what the boundary needs, so one call carries everything the caller wants and nothing more.

## Explained
<!--meta block=explain-->

You build a DTO for the far side of a boundary, such as a network call, a message or a screen. Its shape comes from what the boundary needs, not from how your domain objects are built. One call returns one DTO holding everything the caller needs, so you avoid many small round trips. Callers see only the fields the contract promises, with no internal proxies, private fields or behaviour. Choose it over passing the domain object itself whenever the two sides should not share one internal type. When everything runs in one process, pass the domain object and skip the copy.

- **Repeated fields.** The DTO copies fields the domain object has, and the mapping is dull, so generate it or write one mapper per DTO.
- **Silent drift.** A new entity field is missing from the DTO, so fill every field in a mapper test and list deliberate omissions.
- **Creeping logic.** Logic in a DTO makes it a second domain model, so keep it a bag of values.

**Example.** An order screen needs a customer name, a total and 3 line items with a name and a price each. Fetched one getter at a time over an 80 ms round trip, that is 1 + 1 + 3 x 2 = 8 calls, about 640 ms. One OrderSummary DTO fetches it all in 1 call, 80 ms. The domain Order also holds a cost price, which the DTO leaves out, so clients never see it. Later the team adds a currency field to Order and forgets the DTO. A mapper test that fills every Order field, minus the cost price, now fails until the DTO carries currency. The cost is that second class and its mapper.

## How it works
<!--meta block=structure-->

~~~mermaid caption="Which fields cross the boundary, and in how many trips? The assembler copies only what the contract promises (2–3), so `passwordHash` never leaves the process, and the whole payload crosses in one trip (4) instead of a getter at a time."
flowchart LR
    subgraph Svc["Service process — the domain stays here"]
        DB[("Users table")]
        Dom["User aggregate:<br/>id, email, roles, passwordHash"]
        Asm["Assembler"]
        Dto["UserDto: id, email, roles"]
    end
    Client["Browser client"]:::ext
    Model["Client-side model"]:::ext
    DB -->|"1 load rows"| Dom
    Dom -->|"2 copy promised fields"| Asm
    Asm -->|"3 build"| Dto
    Dto -->|"4 serialize, one round trip"| Client
    Client -->|"5 deserialize"| Model
    classDef ext stroke-dasharray:4 4
~~~

## Variations
<!--meta block=variations-->

- **Request DTO / Response DTO pair** — Separate shapes for what a call accepts and what it returns, instead of one shared type. This keeps write-only fields out of the read shape and vice versa.
- **Assembler (or Mapper)** — A dedicated function or class that converts between domain object and DTO in one place, so mapping logic does not spread across controllers or leak into either shape.
- **Aggregate / coarse-grained DTO** — Bundles several related entities — an order plus its line items and customer — into one shape, answering a whole screen or call in a single round trip.
- **[Versioned](../distributed/routing/api-versioning.md) DTO** — The wire shape is versioned independently of the domain model (`UserDtoV2`), so an API keeps old clients working while the internal model moves on.
- **[Immutable](../functional/immutability.md) / record DTO** — Fields are readonly and set once at construction, a plain record with no setters, so a DTO cannot change after it crosses the boundary.
- **Projection DTO** — A read query selects only the needed columns straight into the DTO, skipping the domain object and its mapper for read-only screens.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Decouples the wire or API shape** from the internal domain model, so the model can change behind the mapper without touching clients.
- **Batches data into one coarse-grained call**, cutting chatty round trips when each call crosses a network.
- **Plain data with no behavior** serializes trivially and is easy to version, cache, and log.
- **Gives a boundary an explicit, reviewable contract** instead of leaking internal objects across it.

### Cons
<!--meta polarity=con-->

- **Duplicates fields already on the domain model**, and the mapping code is often repetitive boilerplate.
- **Two shapes to keep in sync**, so every model change risks a silent DTO mismatch.
- **Business rules that creep into a DTO** make it a second domain model, whose rules drift from the first; keep it to data and shape checks.
- **Used across a call with no real boundary**, it adds a class and a mapper for no gain.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Data crosses a real boundary** — process, network, service, or UI tier — and the two sides should not share one internal type.
- **You are crossing a boundary** drawn by a [Service Layer](./service-layer.md) and need an explicit shape for what goes in and out.
- **Return exactly what the caller needs** — one screen's data in a single call, not a partial or over-fetched domain graph.

### Avoid when
<!--meta polarity=avoid-->

- **Everything runs in one process** with one shared type — pass the domain object, as a DTO adds only a copy.
- **You need a small domain concept** with real equality and behavior, not just a shipping container — that is a [Value Object](../ddd/value-object.md).
- **The "DTO" would carry business rules** — discounts, limits and state checks belong on the domain side; a request DTO holds shape checks such as required fields at most.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Split request and response shapes for a create-user call** — The request DTO carries the password, and the response DTO carries the new id with no password. Write-only fields stay out of the read shape, so a response never echoes a secret back to the client.

  ```typescript
  // What the call accepts: the password goes in.
  interface CreateUserRequest {
    readonly email: string;
    readonly password: string;
  }

  // What the call returns: no password comes back.
  interface CreateUserResponse {
    readonly id: string;
    readonly email: string;
  }
  ```

- **One mapper per DTO, with a full-field test** — Put the conversion in one assembler. Its test fills every entity field by reading the entity's field list and lists deliberate omissions, such as a cost price. A field someone adds and forgets then fails the test before it ships. MapStruct ignores an entity field the DTO lacks unless unmappedSourcePolicy is set, so the test catches what the generator lets pass.

- **A V2 response shape beside V1** — New clients need a field under a new name, which changes the contract itself. A model rename alone needs no V2, because the V1 mapper absorbs it. You add UserDtoV2 with the new name and keep the V1 DTO, both mapped from the same model. Old clients keep parsing V1, and new clients read V2.

- **A read-only list screen that selects straight into the DTO** — The screen shows a few columns of a wide record and never writes. The query selects only those columns into a projection DTO and skips the domain object and its mapper. The read carries no unused columns.

### Bad
<!--meta polarity=bad-->

- **A DTO between two classes in one process** — You copy a domain object into a DTO only to hand it to another class in the same process. No network, serializer or outside client sits between them. You pay for a second class, a mapper and the sync risk, and buy nothing. Pass the domain object instead.
- **Discount and business rules on the DTO** — The DTO grows a discount method and its own business checks. It is now a second domain model, and the two copies of the rules drift apart. Keep the DTO a bag of values with shape checks at most, and put the rules on the domain side.
- **One shared DTO for five endpoints** — Every endpoint reuses one user DTO, and each fills a different subset of its fields. Callers cannot tell an empty field from one that was never loaded. Give each call its own shape, so each contract carries exactly the fields it promises.
- **Money and status as bare primitives past the boundary** — The DTO carries an amount as a plain number and a status as a free string. The code behind the boundary keeps using them that way. Nothing rejects a negative amount or an unknown status, so map those fields to checked domain values in the mapper.

## Use cases
<!--meta block=usecases-->

- **A screen that needs several entities over a slow network** — Each call costs a round trip. A coarse DTO bundles an order, its line items and the customer, so the screen loads in one call instead of one per field.
- **A service layer whose callers must not hold domain objects** — Your service layer draws the boundary. Request and response DTOs give it an explicit, reviewable contract, so controllers and clients get only the shapes the service returns, never its internal objects.
- **A public API with clients that upgrade on their own schedule** — Publish one DTO per API version. Old clients keep working while the domain model changes behind the mapper.
- **An event payload sent to other services** — Other services read the message long after you change your model. You version the DTO apart from the model, so a model change reaches consumers only when you change the DTO.
- **A web client and a mobile client with different screens** — Each client type gets a payload shaped for its screen, not for your domain. Neither client fetches fields only the other one shows.
- **An entity that holds fields clients must not see** — The domain object carries a cost price or internal ids. The DTO lists only what the contract promises, so those fields never cross the boundary.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an assembler mapping domain to DTO"
// Domain model — has behavior, holds internal-only fields
class User {
  constructor(
    public readonly id: string,
    private passwordHash: string,
    public email: string,
    public roles: string[],
  ) {}
  hasRole(role: string): boolean { return this.roles.includes(role); }
}

// DTO — flat, no behavior, only what the API contract promises
interface UserDTO {
  id: string;
  email: string;
  roles: string[];
}

// Assembler: the only place that knows both shapes
function toUserDTO(user: User): UserDTO {
  return { id: user.id, email: user.email, roles: user.roles };
}

// Service boundary returns the DTO, never the domain object
app.get("/users/:id", async (req, res) => {
  const user = await users.findById(req.params.id);
  if (!user) return res.status(404).end();
  res.json(toUserDTO(user)); // passwordHash never leaves the process
});
```

## In the wild
<!--meta block=wild-->

- **Protocol Buffers** — Google, open source since 2008; its compiler generates flat, behaviour-free message classes per language, versioned through numbered fields. {#wild-protobuf}
- **MapStruct** — Java annotation processor, 1.0 in 2015; generates the entity-to-DTO mapping code at compile time. {#wild-mapstruct}
- **Mapperly** — C# source generator, 4.x current; writes DTO mapping methods at build time, with no runtime reflection. {#wild-mapperly}
- **NestJS** — Node.js framework, current; request DTO classes carry class-validator decorators that its ValidationPipe checks at the edge. {#wild-nestjs}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Granularity** — One DTO per endpoint or one shared per entity. Per-endpoint shapes stay small and multiply; shared ones grow fields only some callers use.
- **Mapping approach** — Hand-written mappers or generated ones, such as MapStruct in Java or Mapperly in C#. Generated mappers cut boilerplate; hand-written ones make each field decision visible.
- **Field evolution rule** — Add optional DTO fields, never repurpose one in place, and remove one only after no consumer reads it. This lets old and new clients coexist.
- **Where validation runs** — Shape checks (required fields, formats, lengths) on the request DTO at the edge, such as Zod in TypeScript; business rules on the domain type behind it. Edge checks reject malformed input early; domain rules protect every entry point.

### Signals to watch
<!--meta polarity=signal-->

- **Mapper test failures after a field is added** — They catch a field that exists on one side and is missing from the other.
- **Payload size on list endpoints** — Bytes per list response at a high percentile, since a fat DTO multiplies across every row. Baseline it per endpoint and alert on growth after a release.
- **Fields no consumer reads** — Dead fields in a DTO, which can leak data nobody meant to expose.
- **Consumer contract-test failures** — Breaks that show a DTO change reached a caller.

### Failure modes under load
<!--meta polarity=failure-->

- **Entity serialized as the DTO** — The persistence object goes straight to the wire. You see internal fields exposed, lazy loads fired during serialization, or clients able to set fields they should not.
- **Mapper drift** — A field is added to the entity and left out of the mapper, so it is null or absent on the wire with no error. Mapper tests catch it.
- **DTO proliferation** — A copy per layer and a mapper per pair. You see more mapping code than logic.
- **One fat DTO for every caller** — Every endpoint returns the widest shape, so each response carries fields the caller never reads.

### Readiness checklist
<!--meta polarity=check-->

- No entity or domain type appears in a public API signature
- Each mapper has a full-field test that lists deliberate omissions
- New fields are additive and optional
- DTOs carry data and shape checks only, never business rules
- List-endpoint payload size has a measured budget, not just a check

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [API Design](../../themes/api-design.md) — The explicit payload contract that crosses the boundary {#fluency-api-design}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Service Layer](./service-layer.md) — Services accept and return data transfer objects (DTOs) at the boundary
- [Backend-for-Frontend](../distributed/routing/bff.md) — Each client type gets a payload shaped for its screen, not the domain
- [API Versioning](../distributed/routing/api-versioning.md) — One transfer object per published version keeps the domain model out of the wire contract
- [REPR](../architecture/repr.md) — A per-operation request and response pair is where these earn their keep
- [Interface Segregation Principle](../../principles/interface-segregation.md) — A data transfer object (DTO) is segregation applied to data: each caller sees only the fields its role uses
- [Immutability](../functional/immutability.md) — A record DTO with readonly fields set once at construction cannot drift after it is built
- [Encapsulation](../../principles/encapsulation.md) — Encapsulation says which types should not be DTOs: those with rules to protect.
- [Make Illegal States Unrepresentable](../../principles/make-illegal-states-unrepresentable.md) — Parse the DTO into a strict type at the boundary, so code past it never meets an impossible state
- [Aggregate](../ddd/aggregate.md) — Built from an aggregate by copying only promised fields

**Often confused with**

- [Value Object](../ddd/value-object.md) — A transfer shape with no behavior vs. a domain value
- [Data Mapper](./data-mapper.md) — This mapper copies to a DTO, it does not touch the database

**Prevents**

- [Extraneous Fetching](../../hazards/extraneous-fetching.md) — An explicit payload shape stops a read from carrying every column the record happens to have
- [Partial Object](../../hazards/partial-object.md) — Giving each context its own carrier is what keeps one type from serving five contracts badly

**Exposed to**

- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — Can fall into anemic domain model when field-only data transfer object (DTO) classes are easily reused as the domain model, and the rules then live elsewhere
- [Shotgun Surgery](../../hazards/shotgun-surgery.md) — Can fall into shotgun surgery when each transfer shape copies the same fields, so one change touches every copy
- [Primitive Obsession](../../hazards/primitive-obsession.md) — Can fall into primitive obsession when flat primitive fields carry money, ids and statuses with no validation

<!-- relationships:end -->
