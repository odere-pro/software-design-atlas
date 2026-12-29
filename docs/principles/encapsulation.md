---
title: Encapsulation
description: Keep state private so its invariants have exactly one owner
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, encapsulation, abstraction, state-management]
status: stable
aliases: [information hiding, data hiding, private state, private fields, encapsulate field]
solves: [the same validation rule is checked in four callers and missing in the fifth, any code can put this object into a state that should be impossible, changing how one field is stored broke twenty call sites, our objects are bags of getters and setters and the rules live somewhere else, I handed out the internal list and something mutated it from outside]
asks: [How do I stop other classes from changing an order's fields directly and breaking its total?, What is the object-oriented idea of hiding a class's data behind methods that can refuse a bad change?, Why should I not make all the variables in my class public?, "Should an entity expose cancel() and addItem() with defensive copies instead of public setters, and what about JSON serialization?"]
---

# Encapsulation

The object that holds a piece of state is the only thing allowed to change it, and it enforces the rules about it. Callers ask it to act and do not change its fields themselves.

## What it says
<!--meta block=description-->

Hide state behind operations. An object keeps its data private and publishes operations, so every change passes through code that can refuse it. Information hiding is the wider rule: each module hides a design decision likely to change. David Parnas published it in "On the Criteria To Be Used in Decomposing Systems into Modules" (1972). A checked constructor and read-only collections are part of the boundary. They keep each invariant, a rule that must always hold, with one owner.

## Explained
<!--meta block=explain-->

When only the object itself can change its fields, a rule that spans several fields has one owner. Callers no longer each have to check it, and none can forget it. Choose encapsulation over public fields when an object has rules to protect or its storage is likely to change. Expose operations named for domain actions, and have the constructor refuse to build an invalid object. Hand out copies or read-only views of collections. A list given out by reference lets any caller add an item that the owner rejects. Do not apply it to a data-transfer object (DTO), whose whole job is to carry fields across a boundary.

- **Extra code alone does not protect state.** A getter and an unchecked setter for every field protect nothing. Name operations after domain actions like cancel().
- **Guarding mutable state takes effort.** Every mutator must enforce the rule. Immutability removes this cost.

**Example.** An Order has a public list of items and a public total. One screen adds an item without updating the total, another sets a negative quantity, and an invoice shows 80 dollars for a 100-dollar basket. The team makes the fields private and builds an Order only with at least one item. It exposes addItem(sku, qty) and cancel(). addItem rejects a quantity of 0 or less and recomputes the total. The items() method returns a copy of each item. The cost is that the JSON serializer cannot read the private fields. The team adds a plain OrderDto with public fields for the API response, and code that fills it from the Order.

## Why it helps
<!--meta block=rationale-->

A rule kept outside the object that holds the data has to be repeated by every caller that changes the data. Four callers check it and the fifth forgets. Put the rule in the object, keep the fields private, and callers no longer have to remember it. A bug in the rule can then be only in the owner's code.

The second payoff of private state is freedom to change. When callers depend only on operations, the owner decides how to store the data. A field can become a computed value, or a list can become a map. No caller has to change while the operations behave the same. A public field is part of the contract, so even a small internal change means checking all the code that reads it.

## Applying it
<!--meta block=applying-->

Put the rule in the object that holds the state, then remove every other way to change that state:

- Name operations after what the domain does — `cancel()`, `applyDiscount()` — rather than exposing a setter per field.
- Validate in the constructor, so that callers never receive a half-built object.
- Return read-only views of collections, and add or remove through operations that can enforce the rule. A view shows the owner's later changes, so return a copy when the caller needs a fixed list. Neither one protects mutable elements: copy those too, or make them immutable.
- Ask objects to act instead of reading their state to act on it. When a caller reads several fields of one object to decide what happens to that object, move the decision into the object.
- Where a whole cluster of objects shares one rule, give the cluster a single entry point, which is what an [aggregate](../patterns/ddd/aggregate.md) is.
- Make the type immutable where you can. When neither the object nor its parts can change, the constructor check is the only guard the invariant needs.
- In review of a type with rules to protect, flag a public mutable field and a setter that assigns with no check. Flag a getter that returns the internal mutable collection, and a caller that makes the object's decisions from its fields.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Order publishes addItem, not setters** — Make the item list and the total private. Publish addItem(sku, qty), cancel() and a read-only total. addItem rejects a quantity of 0 or less and recomputes the total in the same call. The rule that the total matches the items now has one owner, so no screen can update one without the other.

  ```typescript
  declare function priceOf(sku: string): number;  // throws for an unknown sku

  class Order {
    #items: { sku: string; qty: number; price: number }[] = [];
    #total = 0;
    constructor(sku: string, qty: number) { this.addItem(sku, qty); }
    addItem(sku: string, qty: number) {
      if (qty <= 0) throw new Error("quantity must be positive");
      this.#items.push({ sku, qty, price: priceOf(sku) });
      this.#total = this.#items.reduce((sum, i) => sum + i.qty * i.price, 0);
    }
    items(): readonly { sku: string; qty: number; price: number }[] { return this.#items.map(i => ({ ...i })); }
    cancel() { /* check the rule, then change state */ }
    get total() { return this.#total; }
  }
  ```

- **The constructor refuses an empty Order** — Build an Order only with at least one item, and throw otherwise. Every instance starts valid, so no caller has to check it after creating one. The rule holds afterwards only if every mutator also keeps it. A [value object](../patterns/ddd/value-object.md) avoids that by being immutable, so its constructor check is the only guard it needs.

- **items() returns a copy, not the list** — Hand callers a copy of the list whose items are copied too, or make the items immutable. A caller can still read and display every item. A shallow copy still shares each item, so a caller could change its qty. When callers can change neither the internal list nor its items, every change passes through addItem and the total matches the items.

- **A module hides how it stores its data** — Publish the operations callers need and keep the storage layout behind them. When you later change the layout and the operations behave the same, no caller has to change its code. Callers can still come to depend on what they observe, such as the speed of an operation. Hiding the layout removes only the dependencies on the layout itself.

### Bad
<!--meta polarity=bad-->

- **A getter and a setter for every field** — Private fields that each have an unchecked public setter leave the state as reachable as before. Any caller can still set a negative quantity or a total that disagrees with the items. Replace the setters with operations named for domain actions, like cancel(), that check the rule before they change anything.
- **A private list returned by reference** — The field is private, but items() returns the list itself. A caller pushes an item with quantity 0, which addItem would have rejected, and the total no longer matches. Any caller that holds the internal list can break the rule. Return a copy whose items are copied too.
- **A second mutator that skips the check** — addItem rejects a quantity of 0 or less, but a later changeQuantity(sku, qty) forgets the same check. Every mutator must enforce the rule, so each new one is a new place to get it wrong. Where you can, make the type and its parts immutable: after a checked constructor, no later change can break the rule.
- **Private fields on the API response type** — This data-transfer object only carries fields to the client, so it has no rule to protect. Private fields gain nothing, and a JSON serializer that reads only public fields leaves them out of the response. Keep a plain [DTO](../patterns/enterprise/dto.md) with public fields for the response, and keep the rules on the domain object.

## Use cases
<!--meta block=usecases-->

- **A rule spans several fields** — An order's total must match its items. Encapsulate the type so that each operation keeps both in step, and the rule has one owner instead of a copy in every caller.
- **Many callers change the same object** — Each screen that writes to an object is a chance to skip a check. Route every change through an operation that can refuse it, so a bug in the rule lives in one place.
- **A storage decision you expect to change** — Publish the module's interface and hide the storage behind it. While the operations behave the same, the storage can change and no caller has to.
- **A small value with a validity rule** — Check a quantity or an amount in the constructor. Make the type immutable, as a [value object](../patterns/ddd/value-object.md) is. No invalid instance can then exist for a caller to receive.
- **A cluster of objects that share rules** — An order and its lines share rules. Give the cluster one entry point, as an [aggregate](../patterns/ddd/aggregate.md) does. When callers can change a line only through the order, no change skips the order's checks.
- **Code paths that fill different fields** — Different code can fill different fields of one type. Callers then cannot tell which fields are filled. Make construction part of the boundary so every instance is complete, which prevents a [partial object](../hazards/partial-object.md).

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a caller pushes an item and leaves the total stale, then the Order owns both"
type Item = Readonly<{ sku: string; qty: number; price: number }>;

// Before: fields are public, so any caller can break the rule.
class OpenOrder { items: Item[] = []; total = 0; }
const loose = new OpenOrder();
loose.items.push({ sku: "A1", qty: 2, price: 500 });  // total is now wrong

// After: one owner for the rule; total is computed, so it always matches the items.
class Order {
  #items: Item[] = [];
  constructor(first: Item) { this.addItem(first); }  // no empty Order
  addItem(item: Item) {
    if (item.qty <= 0) throw new Error(`qty must be positive, got ${item.qty}`);
    this.#items.push(Object.freeze({ ...item }));  // our own frozen copy
  }
  items(): readonly Item[] { return [...this.#items]; }  // new array, frozen items
  total(): number { return this.#items.reduce((s, i) => s + i.qty * i.price, 0); }
}
```

## Taken too far
<!--meta block=overreach-->

A common failure is the form without the principle: a getter and a setter generated for every private field. The state is as reachable and as unguarded as a public field, and the type has more code.
The other overreach is applying it where it does not belong. A [data-transfer object](../patterns/enterprise/dto.md) only carries fields across a boundary, and private state makes that job harder. Encapsulate a type if a wrong change to one object can break a rule of the domain. Encapsulate it too if you expect to change how it stores its data. If neither is true, leave its fields public.

Private state has two real costs. Serialization and mapping tools have to read and fill the fields. A strictly private design must give them a way: a constructor or accessors that the tool can use, or a separate class for storage. Hidden state can also hide a cost: a caller cannot see that a simple-looking operation runs a query. The [leaky abstraction](../hazards/leaky-abstraction.md) hazard describes the same problem. Weigh both costs before you make a type's state private.

## Sources and cases
<!--meta block=wild-->

- **[SpotBugs EI_EXPOSE_REP](https://spotbugs.readthedocs.io/en/latest/bugDescriptions.html)** — version 4.10.5, 2026; flags a Java method that returns a reference to a mutable object held in a field. {#wild-spotbugs-ei-expose-rep}
- **[Revisiting Data-Oriented Design](https://accu.org/journals/overload/30/167/teodorescu)** — Lucian Radu Teodorescu, 2022; argues that hiding data in classes works against a design that starts from the data. {#wild-teodorescu-data-oriented-design}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Aggregate](../patterns/ddd/aggregate.md) — An aggregate is this principle at cluster scope: one entry point owns the whole cluster's rules
- [Value Object](../patterns/ddd/value-object.md) — A check in the constructor is this principle applied to a small immutable type
- [Law of Demeter](./law-of-demeter.md) — Asking an object to act rather than reaching through it follows directly from hiding its state
- [Command-Query Separation](./command-query-separation.md) — Queries return state without changing it; commands are the only place where the object must check a change
- [Hyrum's Law](./hyrums-law.md) — Hiding internals leaves less for callers to depend on
- [Make Illegal States Unrepresentable](./make-illegal-states-unrepresentable.md) — Checked construction starts each instance valid; private fields let the object check every later change
- [DTO](../patterns/enterprise/dto.md) — A data-transfer object (DTO) only carries fields across a boundary, so leave its fields public and encapsulate the types that have rules
- [High Cohesion, Low Coupling](./high-cohesion-low-coupling.md) — A module with one job can often offer a smaller interface, so its internals are easier to hide.
- [Immutability](../patterns/functional/immutability.md) — An immutable type needs only its constructor check to keep its rule
- [Visitor](../patterns/gof/behavioral/visitor.md) — A visitor adds operations from outside, so each element must expose the data that the visitor reads. Expose it for reading only

**Enables**

- [Memento](../patterns/gof/behavioral/memento.md) — Memento saves and restores an object's state without making its private fields public

**Prevents**

- [Partial Object](../hazards/partial-object.md) — When every code path builds the object through a constructor that checks the required fields, none can build an incomplete one
- [Anemic Domain Model](../hazards/anemic-domain-model.md) — Public setters let rules move into services; private state behind named methods keeps them on the object
- [Primitive Obsession](../hazards/primitive-obsession.md) — Bare primitives leave a value's rules with no owner

<!-- relationships:end -->
