---
title: Law of Demeter
description: "A method should talk only to its immediate collaborators, never reach through them"
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, encapsulation, decoupling, boundaries]
status: stable
aliases: [Principle of Least Knowledge, LoD, Train wreck, One dot rule]
solves: [a small change to one class rippled through everything that reached into it, my code is full of long chains like a.getB().getC().doThing(), renaming an internal field broke callers three objects away, testing one method means stubbing a whole chain of nested objects, my mocks return mocks that return mocks just to satisfy one call]
asks: [How do I stop my classes from digging through one object to get at another object inside it?, What is the guideline that says an object should only speak to its friends and not to strangers?, Is it bad to ask one thing for another thing and then ask that for a third thing?, Reports navigate order to customer to address through getters; should I add a delegating method on the order?]
---

# Law of Demeter

Only talk to your immediate neighbours. A method may use the objects it is handed, holds or makes. It should not reach through one of them to another object. When you write `a.getB().getC()`, you depend on the shape of everything in that chain.

## What it says
<!--meta block=description-->

A method should call methods only on its own object, its fields, its parameters, globals, and objects that it, or a method it calls, creates. Never call methods on what another object holds and hands back. Ian Holland formulated the law in 1987. Lieberherr, Holland and Riel published it in 1988 in Object-Oriented Programming: An Objective Sense of Style. A getter chain, or “train wreck”, such as order.getCustomer().getAddress().getCity() breaks it. The law does not count dots: stream pipelines are legal.

## Explained
<!--meta block=explain-->

The Law of Demeter limits which objects a method calls. A method works with what it holds, receives or makes, and does not go through one object to reach another. A chain such as order.getCustomer().getAddress().getCity() ties the caller to how three classes are nested. Renaming or moving any link then breaks code far away. The fix is to ask the near object for the answer and let it do the rest: order.shippingCity(). A partner rule, “Tell, Do Not Ask”, applies even to one object: tell it what to do, do not ask for its data. Call account.withdraw(amount) in place of reading the balance, comparing it and writing it back. Use the law when the objects you reach through hold rules or structure that may change.

- **Followed to the letter, it fills classes with pass-through methods.** When you see a second dot, ask which object should do the work.
- **Every forwarding method is code to maintain.** Add one only when callers repeatedly want that far-off value.

**Example.** Say a report calls order.getCustomer().getAddress().getCity() in 14 places. The company then splits Address into BillingAddress and ShippingAddress and removes getAddress(). All 14 lines stop compiling. The team adds order.shippingCity() on Order, which asks the customer and keeps the nesting private. The next such change touches one method, not 14 call sites. The cost is at least one forwarding method per question callers ask. So the team adds one only for questions asked from 3 or more places, a cutoff it chose. A list.stream().filter(...).map(...) in the same report stays a chain.

## Why it helps
<!--meta block=rationale-->

A chain of calls is a chain of assumptions. The chain `order.getCustomer().getAddress().getCity()` hard-codes that an order has a customer, a customer has an address, and an address exposes a city. Rename any link, make one nullable, or wrap one in a [value object](../patterns/ddd/value-object.md), and every train wreck through it can break at once. That code needed only the city.

Keeping to your immediate collaborators limits how far a change spreads. Each object hides its neighbours behind its own interface, so a structural change stops at the first boundary instead of propagating outward. This holds as long as the forwarding method's signature and result type stay the same. Tests also show the cost of a chain. In a test with fakes, a method that calls only what it holds needs one fake for each collaborator. The chain needs three nested fakes.

## Applying it
<!--meta block=applying-->

Put the behavior in the object that holds the data:

- When several callers repeat a getter chain, go to the object where the chain starts. Add a method there that answers their question. Call `order.shippingCity()`, not a walk through customer and address.
- Follow “Tell, Do Not Ask”, too. Replace “get the balance, compare it, then set it” with `account.withdraw(amount)` and let the object enforce its own rules.
- In review, flag a call on an object that another object's getter returned, and ask which object should own the answer. Builders, stream pipelines and plain data are fine.
- Pick a cutoff for a chain that only reads, such as 3 call sites with the same question. Below it, leave the chain. A chain whose last call changes something gets no cutoff. Ask the object that owns the rule to make the change, even for one caller.
- When many methods need the same distant value, get it once with a method such as `order.shippingCity()` and pass it to them as a parameter.
- Review test: look for a unit test that stubs an object to return another stub, or a call site with null checks on each hop. Either one suggests that the code is reaching through.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Ask the order for the city** — A report needs the shipping city in 14 places. Call order.shippingCity() and let Order ask its customer, so the nesting stays private. When Address splits into billing and shipping addresses, you change one method instead of 14 call sites, as long as shippingCity() keeps its result type.
- **Tell the account to withdraw** — Call account.withdraw(amount) instead of reading the balance, comparing it and writing it back. The rule about whether the withdrawal is allowed then lives in Account. A change to that rule touches one class, not every caller that did the arithmetic.
- **Change an item through the root** — An [aggregate](../patterns/ddd/aggregate.md) is a group of objects that outside code changes only through one of them, the root. To change an item in an order, call the root, order.changeQuantity(itemId, 3), and do not fetch the item to edit it. The root can then enforce its rules on every change.
- **Hand back a small answer** — Have order.shippingCity() return a [value object](../patterns/ddd/value-object.md) such as a city, not the Address behind it. The caller gets exactly the answer it asked for and has no object to walk further into.

### Bad
<!--meta polarity=bad-->

- **A forwarding method for every field** — Repeating every customer and address field on Order can add dozens of pass-through methods. Each one is code to maintain, however few callers use it. Add a forwarding method only when callers repeatedly ask for that far-off value.
- **Splitting a stream pipeline** — Counting dots in list.stream().filter(...).map(...) and breaking it into separate steps misreads the rule. Each call returns the next stage of the intended interface and exposes no hidden structure. The rewrite adds lines and removes no coupling. The same holds for a fluent builder.
- **Hiding the chain in local variables** — Writing customer = order.getCustomer(), then address = customer.getAddress(), then address.getCity() removes the dots but keeps the coupling. The caller still calls methods on objects that other calls returned. A change to Address that breaks the one-line chain breaks this code too.

## Use cases
<!--meta block=usecases-->

- **A nested model that is still changing** — Several callers repeat a getter chain, and the classes behind it may change. Put one method on the near object instead. A rename or a split then breaks that method, not code far away.
- **The same chain in many places** — When several call sites walk the same chain, add one method on the object they start from. The next change to the classes behind it is then made in one place.
- **Reviewing a long getter chain** — A second dot is a reason to ask which object should do the work, not proof of a defect. The answer can be a new method on the near object. Leave a chain that only reads when few callers repeat it, or when it is a builder, a stream pipeline or plain data.
- **Read, decide, write back** — A caller reads another object's state, makes a decision and writes the result back. Move that decision into the object. The rule then lives in one class instead of in every caller.
- **Callers walking into a subsystem** — Put a [facade](../patterns/gof/structural/facade.md) in front of the subsystem so callers talk to one object. They stop depending on how the classes behind it are wired together.
- **Records that point at other domain objects** — Store ids in a record instead of references, as the [parking lot](../designs/parking-lot.md) design does. Code that holds the record cannot walk to other objects through it; reaching one takes an explicit lookup by id.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a report walks order to customer to address to city, then asks Order for shippingCity()"
// Before: 14 places in the report repeat this chain, so each knows how the classes nest.
const city = order.getCustomer().getAddress().getCity();   // knows three classes' shapes
// a test with fakes needs three nested ones: Order, Customer, Address

// After: Order answers, so the report needs neither getCustomer() nor getAddress().
// order.ts
shippingCity(): string { return this.customer.shippingCity(); }
// customer.ts
shippingCity(): string { return this.address.getCity(); }
// report.ts
const city = order.shippingCity();
```

## Taken too far
<!--meta block=overreach-->

Followed to the letter, the Law of Demeter adds forwarding methods to every object on the path, so that callers stay one dot away. A forwarder per field puts every far-off value back on the near object's public surface. Callers still depend on each one, now through an extra hop.

And not every dot is a train wreck. A fluent builder, a stream pipeline, or navigation through a plain data structure chains by design. The pipeline `list.stream().filter(…).map(…)` reaches into no hidden structure; each call returns the next stage. Before you replace a chain that only reads, ask two questions. First, does it go through one object to reach another whose rules or structure may change? A public getter does not make that object safe to depend on. Second, do several callers repeat it? If either answer is no, leave the chain alone.

## Sources and cases
<!--meta block=wild-->

- **[LawOfDemeter rule](https://pmd.github.io/pmd/pmd_rules_java_design.html#lawofdemeter)** — Java rule in a source code analyser (PMD) since 5.0, 2012; reports calls that reach too far. Its docs warn of false positives. {#wild-pmd-law-of-demeter}
- **[Martin Fowler on mocks and stubs](https://martinfowler.com/articles/mocksArentStubs.html)** — 2007; objects bloated with forwarding methods are a problem too; he calls it the Suggestion of Demeter. {#wild-mocks-arent-stubs}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Encapsulation](./encapsulation.md) — Reaching through an object for its collaborators is only possible where state is exposed
- [Facade](../patterns/gof/structural/facade.md) — With a facade, callers call one object and do not depend on the classes inside the subsystem
- [Aggregate](../patterns/ddd/aggregate.md) — An aggregate is a group of objects with one root. Outside code calls the root and never the objects inside the group.
- [High Cohesion, Low Coupling](./high-cohesion-low-coupling.md) — Limiting what a caller may reach is one way to keep coupling low
- [Value Object](../patterns/ddd/value-object.md) — A value object gives callers a small immutable answer, such as a city or an amount of money, not the nested object behind it.

**Demonstrated by**

- [Parking Lot](../designs/parking-lot.md) — A parking ticket stores the id of its spot, not the spot object, so code that holds the ticket cannot call other objects through it

<!-- relationships:end -->
