---
title: Anemic Domain Model
description: Data objects with no real behavior of their own
area: hazards
owner: Oleksandr Derechei
tags: [anti-pattern, encapsulation, code-smell]
status: stable
aliases: [anemic model, anemic domain, anaemic domain model, anemic entity, getter-setter classes, data bag classes]
solves: [my domain classes are nothing but getters and setters, the same validation rule is copy-pasted across three service classes, any caller can set a total to a negative number and nothing refuses it, business rules live in services while the entities are just data bags]
asks: [How do I move checks out of my service layer and into the business objects they protect?, What is the name for business classes that only hold fields while other code makes all the decisions?, Is it bad if my objects only store values and all the work happens somewhere else?, Our entities expose public setters and every invariant sits in the service layer; is that an object-oriented design smell?]
---

# Anemic Domain Model

Data objects with no real behavior of their own. Every field has a getter and a setter, but the rules about those fields live in other classes.

## What it is
<!--meta block=description-->

An anemic domain model is a set of classes named after business concepts, such as Order, that hold fields but enforce no rules. The rules live in services that change the fields. You recognize it by long runs of getters and setters, or a total that any caller can set negative. The defining trait is that the object has rules but does not enforce them. A transfer object or a record with no rules is not this hazard.

## Explained
<!--meta block=explain-->

Each rule that goes into a service makes the next one likely to go there too, so the object stays a set of fields. Services then copy the same check, and the copies drift apart. Choose a rich model, where the object enforces its own rules, when several callers share rules that change often, such as pricing. Choose it also where a wrong value has already got through. Keep a plain script for a bulk import that holds no shared rule.

- **Mapping friction.** A rich object can be harder to map to a table. Plan time for that, and add a mapper when the shapes differ.
- **Rules across objects.** A rule that spans two objects goes on the object that owns both, or in a named service when none does.

**Example.** Four services set an order's discount: checkout, admin, refunds and a nightly import. Each copies the rule "discount at most 30%". Marketing cuts the cap to 25%, and the team edits three services but misses the import. The import loads 200 orders a night, averaging 100 euros. Each order can carry 5 percentage points too much discount, so the company loses up to 1,000 euros a night until someone notices. The fix is one method, `Order.applyDiscount(percent)`, that refuses anything over 25. You move the four callers onto it, then delete `setDiscount`. The next cap change is one edit.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does each new rule land in a service? The entity has no method to extend, so the service looks like the easy place again."
flowchart TB
    A["New business rule needed"] -->|"a service looks easier to test"| B["Rule added to a service method"]
    B -->|"no method lands on the entity"| C["Entity keeps only getters and setters"]
    C -->|"the next rule finds no method to extend"| D["Services become the usual home for rules"]
    D -->|"another rule appears"| A
```

- Layered-architecture conventions often split "data" and "logic" into separate tiers, so entities hold state and services hold behavior by default.
- ORMs (object-relational mappers) and code generators scaffold entities as one-field-one-column classes. That reinforces the idea that an entity is a row wrapper, not a model.
- Some frameworks need a constructor with no arguments and public setters, which leaves the state open to every caller.
- Teams often believe that logic is easier to test in a service, so they put new rules there. In fact, a rule on a plain object needs no database or mock to test.
- The same class gets reused as an API payload, a persistence record and a domain object. Its behavior is then stripped out to keep it a neutral shape that is easy to serialize.
- No one decides where a rule belongs, so each new rule goes where the last one went.
- The model is built from the database schema rather than from the business. The classes are then tables with getters, and no one planned a place for behavior. An [Active Record](../patterns/enterprise/active-record.md) class that holds only columns has the same shape.

## Why it hurts
<!--meta block=cost-->

- Business rules are duplicated across the services that touch the entity. There is no single method to call, so each caller writes the check slightly differently. Changing a rule means finding every copy.
- Rules that must always hold (invariants) are not guaranteed. Any code holding a reference can set a field to a value that the business forbids, because nothing on the object refuses it.
- Domain knowledge moves into long service methods instead of named domain operations. The shared terms that the team agreed on (the ubiquitous language) then stop matching the code.
- Behavior tests end up exercising the [service layer](../patterns/enterprise/service-layer.md), not the entity. The entity has no tested contract, so a new field can arrive without its rule, and no test fails.
- The model still costs what a domain model costs: the object graph, and the mapping layer that keeps it in step with the database. The rules that justify that cost sit in services. The team pays for a domain model and gets a [transaction script](../patterns/enterprise/transaction-script.md).

## How to avoid it
<!--meta block=mitigation-->

To fix an anemic domain model, first check that the rules need it. Enrich the model where shared rules change often, or where a forbidden value got through. Leave scripts and stable create-read-update-delete (CRUD) code alone, because data-only classes are enough there.

Then move one rule at a time. Start with the rule you have already had to fix twice. If there is none, take the rule with the most copies. Find every place that check is written: search each setter's callers, the rule's literal value, and the SQL that writes the column. SQL that changes one row skips the object, so replace it with a call to the method that you add next. An update of many rows can stay in SQL, because a call for each row is slow. Pass the limit into that SQL from the object, such as `Order.MAX_DISCOUNT`, so a new cap is still one edit.

Give the [entity](../patterns/ddd/entity.md) the rule is about a named method that does it, and move those callers onto that method. That is [encapsulation](../principles/encapsulation.md): callers ask the object to act, and it refuses a bad value. Each caller must handle the refusal: an import reports the refused order and continues. One method then replaces the copies, and the rest of the class can wait.

Keep this order for each rule: add the method, move the callers, then delete the setter it replaced. If the setter stays, the next change can bypass the rule. Some object-relational mappers (ORMs) need that setter by default. Hibernate and Entity Framework Core can write private fields instead, so map the field and delete the setter. The method stops only new bad values. When the setter is gone, query the table for rows that break the rule, and repair them or record why they stay.

A generated class, or a tool that cannot write private fields, needs a [data mapper](../patterns/enterprise/data-mapper.md) first. The mapper stands between the table and the model, so the model needs no public setter. Let the mapper build the object through a separate factory that does not check today's cap. Otherwise an order stored at 28% cannot load after the cap drops to 25%. Only the mapper may call that factory, so hide it from the services with package visibility or a check in the build. In other cases, add a mapper last, and only when the model needs a shape that the table does not have. Give the API its own payload class, so the domain object does not lose its methods to stay easy to serialize.

Decide where a rule that spans two objects lives before the first service takes it. If one object owns both, as an order owns its lines, the rule belongs on that owner, the [aggregate](../patterns/ddd/aggregate.md) root. Outside code then changes the lines only through the order. If neither owns the other, as with two accounts in a transfer, give the rule a named [domain service](../patterns/ddd/domain-service.md). Review each addition to such a service, so that a rule about one object does not go there. Move the tests with the behavior too: a rule on a plain object is tested without a database.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One method owns the discount cap** — Give the order a method that refuses a discount over the cap. Checkout, admin, refunds and the nightly import all call it, so the next cap change is one edit instead of four. The import reports a refused order and continues with the next one.

  ```typescript
  class Order {
    private discountPercent = 0;
    static readonly MAX_DISCOUNT = 25;

    applyDiscount(percent: number): void {
      if (!(percent >= 0 && percent <= Order.MAX_DISCOUNT)) { // also refuses NaN
        throw new Error("discount out of range");
      }
      this.discountPercent = percent;
    }

    get discount(): number { return this.discountPercent; }
  }
  ```

- **Move one rule at a time** — Start with the rule you have already fixed twice. Move it into a named method on the object it is about. Send every caller through that method, then delete the setter it replaced. One method then replaces the copies, and the rest of the class can wait.

- **Leave a bulk import with no shared rule as a script** — It gains little from a rich model. Keep it as a plain procedure over plain records. You save the mapping work and spend it where shared rules keep changing, such as pricing. The nightly import above is different, because it applies the discount cap.

- **Name the service that owns a cross-object rule** — A funds transfer changes two accounts, and neither owns the other. Put its rule in a named service. When one object owns both parts, such as an order and its lines, put the rule on that object.

### Bad
<!--meta polarity=bad-->

- **Four services each copy the discount check** — Checkout, admin, refunds and the nightly import each check "discount at most 30%". Marketing cuts the cap to 25% and the team misses the import. It loads 200 orders a night, averaging 100 euros. Each can carry 5 percentage points too much discount: up to 1,000 euros a night until someone notices.
- **One generated class per table, a setter per column** — A code generator gives every table a class with a setter for each column. New rules then follow the last one into a service. Any caller can set a total negative, because nothing on the object refuses it.
- **A data transfer object doubles as the domain model** — Field-only transfer classes are already there, so a team reuses them as the model. The rules then live in whatever service touches the data. Each service writes the same check a little differently, and the copies drift apart.
- **Calling every plain procedure anemic** — A team rewrites a simple bulk import as rich objects because it looks like the hazard. The import holds no shared rule, so the rewrite gains nothing. It adds mapping work between object and table, which you now maintain.

## Use cases
<!--meta block=usecases-->

- **A review finds only getters and setters** — A business class has long runs of getters and setters, and no method expresses a rule. Check where its rules live before you add the next one. If it has no rules, leave it alone.
- **One rule change means edits in several services** — A pricing or discount change touches every service that copies the check. Each missed copy leaves the old rule live in that path.
- **A bug shows a state the business forbids** — A total turns negative or an order carries a discount past the cap. If the object lets any holder set that field, nothing on it refuses the value, so find the setter and replace it with a method.
- **A code generator makes one class per table** — Generated classes carry a setter per column and no behavior. Plan where rules go before the first service starts to change the fields.
- **A service layer holds every rule** — The domain classes hold only fields, and even a rule about a single object lives in a service. Move the shared one-object rules onto their objects, one at a time. Keep a rule that spans two objects in a named service only when no one object owns both.

## In production
<!--meta block=wild-->

- **[Martin Fowler, AnemicDomainModel](https://martinfowler.com/bliki/AnemicDomainModel.html)** — 2003; the essay that describes the hazard: all the costs of a domain model, none of its benefits. {#wild-fowler-bliki-2003}
- **[Eric Evans, Domain-Driven Design](https://www.oreilly.com/library/view/domain-driven-design-tackling/0321125215/)** — 2003; keeps business rules in domain objects and the application layer thin; Fowler's essay quotes it. {#wild-evans-ddd-2003}
- **[Microsoft, microservices architecture guide](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/microservice-domain-model)** — updated 2026; its eShopOnContainers sample keeps ordering rules in the entities, while the simple catalog service stays CRUD. {#wild-microsoft-ddd-guide}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Primitive Obsession](./primitive-obsession.md) — A bare primitive holds no rule of its own, so one more rule moves out to the services
- [Enterprise Application Patterns](../themes/enterprise-application-patterns.md) — The tour that says when to move a rule from a script onto a domain object

**Often confused with**

- [Transaction Script](../patterns/enterprise/transaction-script.md) — Same procedures over data-only classes, but chosen on purpose because the logic is simple

**Mitigated by**

- [Aggregate](../patterns/ddd/aggregate.md) — The root holds the rules that span its cluster, so services do not have to
- [Data Mapper](../patterns/enterprise/data-mapper.md) — Separates the object from its table, so the class needs no public setter per column
- [Encapsulation](../principles/encapsulation.md) — Private state behind named methods leaves callers no setter that bypasses a rule
- [Entity](../patterns/ddd/entity.md) — Holds the rules about one object as methods, so services do not each keep a copy

**Threatens**

- [Domain Service](../patterns/ddd/domain-service.md) — Services that absorb all behaviour are the usual route to an anemic model
- [Active Record](../patterns/enterprise/active-record.md) — An active record that holds only columns and save methods leaves its rules to services
- [Service Layer](../patterns/enterprise/service-layer.md) — A service layer that holds all the rules turns the domain classes into bags of fields
- [DTO](../patterns/enterprise/dto.md) — Field-only data transfer object (DTO) classes are easily reused as the domain model, and the rules then live elsewhere
- [Entity](../patterns/ddd/entity.md) — An entity reduced to fields and accessors is the anemic form
- [Layered / N-Tier](../patterns/architecture/layered.md) — Grows in layered stacks that pool rules in service classes

<!-- relationships:end -->
