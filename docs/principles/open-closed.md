---
title: Open/Closed Principle
description: "Open for extension, closed for modification — add behavior by adding code, not editing it"
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, extensibility, abstraction, polymorphism]
status: stable
aliases: [OCP, open closed principle, open/closed principle, open for extension closed for modification]
solves: [every new payment provider means editing the same giant switch statement, I can't add a feature without touching code that already works and is tested, one more report format and I'm back in the same file adding another if-branch, adding a case forces me to re-test the whole module, shipping a new variant means redeploying the core instead of just adding to it]
asks: [How do I let new variants plug in as separate classes so that tested code stays untouched?, Which SOLID rule says new features should arrive as new classes instead of changes to existing ones?, How can I add new things to my program without changing the parts that already work?, When is a third payment method enough reason to replace a conditional with an interface and a registry of implementations?]
---

# Open/Closed Principle

Software entities should be open for extension but closed for modification. Add new behaviour by writing new implementations of a stable abstraction, rather than reopening and re-testing code that already works.

## What it says
<!--meta block=description-->

Software entities should be open for extension but closed for modification. Bertrand Meyer coined it in Object-Oriented Software Construction (1988), with inheritance as the mechanism; Robert C. Martin's article "The Open-Closed Principle" (C++ Report, 1996) recast it as new implementations of an abstraction. A new variant arrives as new code behind a stable interface, so shipped logic stays unedited and only a thin registration point changes. It is the O in the five object-oriented design principles (SOLID).

## Explained
<!--meta block=explain-->

The open-closed principle says you add new behaviour by writing new code, not by editing code that already works. You lay a stable interface across the one axis that varies, and each variant becomes a new implementation behind it. Without that, every new case is another branch in a growing switch, and each edit can break shipped cases. Choose it over editing in place when you can name the axis, such as payment methods or export formats, and new variants keep arriving. Keep the hard-coded call while one variant exists, and a plain if or switch at two. Every seam (the interface you add) is a bet that this axis will vary, and a wrong bet costs extra indirection. So wait, and refactor to a seam once two real variants exist and a third is due. An abstraction shaped by real cases fits those cases; a guessed one often does not. The goal is that the next expected variant costs one new file and one registry entry, with no edit to the code that calls it.

**Example.** A shop's checkout function is an if/else ladder: card, then PayPal. Bank transfer, the third method, is due. The first attempt adds a branch and breaks PayPal refunds. Instead, the team extracts a PaymentMethod interface with pay() and refund() and gives each method its own class. A fourth method, Apple Pay, now costs one new class and one registry entry, and checkout is not edited. The price is three classes plus an interface. To see what card payment does, a reader follows the call through the interface to the class. The team did not do this while only card existed, because nobody had asked for a second method.

## Why it helps
<!--meta block=rationale-->

Each edit to code that already works and is tested can break it. The classic shape is a `switch` over a type that gains an arm for every variant. Each new arm edits the one function that every variant shares, so a mistake made for the newest case can break the old ones. Suppose you add a bank-transfer arm and set a shared variable wrongly. Card refunds can then fail in production, although nobody meant to change them.

Push the variation behind an abstraction and new cases arrive as new classes in new files. The choice of class moves to one registration point, such as a map or the startup code that creates the objects. Keep that point thin. The code that calls the interface is not edited for a new variant. Adding a class is usually lower risk than editing a shared function, provided the new class honours the interface contract.

## Applying it
<!--meta block=applying-->

Once two real variants exist and a third is due, lay a seam across the axis that varies:

- Program to an interface, then add capability by writing a new implementation — a new strategy, a new decorator — not a new branch.
- Replace a growing `switch` or `if`/`else` ladder over a type code with polymorphic dispatch: one class per case, behind one interface.
- Let the stable core depend on abstractions and inject the concrete piece from outside — plugins, handlers registered at startup, a [template method](../patterns/gof/behavioral/template-method.md)'s overridable steps.
- Close only the axis that actually varies. Which one that is comes from experience with the domain, not from guessing up front.
- Review cue: flag a diff that adds a case arm, else-if or flag parameter to a function that already has two or more branches. Flag a shipped file that the history shows edited for each new variant. That repeat is the axis to close. The registration point is exempt, because each new variant adds its entry there.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Payment methods behind one interface** — A checkout's if/else ladder reaches a third method. You extract a PaymentMethod interface with pay() and refund(), and move each branch into its own class. Apple Pay then costs one new class and one registry entry. Checkout gets no edit, so PayPal refunds stay out of the change, provided Apple Pay honours the interface contract. The price is three classes plus an interface where three branches stood.

  ```typescript
  interface PaymentMethod {
    pay(amount: number): Promise<void>;
    refund(amount: number): Promise<void>;
  }
  const methods = new Map<string, PaymentMethod>([
    ["card", new CardPayment()],
    ["paypal", new PayPalPayment()],
    ["bank", new BankTransfer()],
    ["applepay", new ApplePay()], // the only line added here
  ]);
  function checkout(kind: string, amount: number) {
    const method = methods.get(kind);
    if (!method) throw new Error(`unknown method: ${kind}`);
    return method.pay(amount);
  }
  ```

- **A hard-coded call while only card exists** — With one payment method, you call the card code directly and add no interface. A seam now bets on a variation nobody has asked for. You refactor once two real variants exist and a third is due. The abstraction then fits the cases it serves, because real cases shaped it.

- **A new reaction as a new listener** — An order service announces each placed order to its listeners. When you need a confirmation email, you write one listener and register it. The order service gets no edit, so its tested cases do not regress, provided the listener honours the listener contract. The seam pays while new reactions to an order keep arriving.

### Bad
<!--meta polarity=bad-->

- **Another branch for every new case** — Bank transfer arrives, and you add a branch to the checkout's if/else ladder. The edit touches the function that already handles card and PayPal. One such edit breaks PayPal refunds, a case that worked before you touched it. Every new variant repeats that risk, because the shipped cases live in the code you keep editing.
- **An interface with one implementation** — You add a PaymentMethod interface and a registry while card is the only method. That costs two extra files and an extra jump on every read, as each reader follows the call through the interface to the class. It does not make a new method cheaper until a second one is due. This is the speculative generality the principle produces when you guess at a variant.
- **A seam on the wrong axis** — You put a PaymentMethod interface over payments, but payments stay stable while the fee rules change weekly. The interface never gets a second implementation, and every fee change still edits shipped code. Check the commit history first: a seam pays where one kind of variant keeps being added.
- **A new subtype that breaks the contract** — You add a payment class whose refund() throws, because that method cannot refund. Checkout calls refund() through the interface and fails at runtime. Extending through new subtypes stays safe only when each one can stand in for the others. A class that breaks the contract forces checkout to test for it, which reopens the code the seam closed.

## Use cases
<!--meta block=usecases-->

- **Export formats that keep arriving** — A reporting feature gains CSV, then PDF, then another format. Put one exporter interface across the format axis. Each new format costs one new file and one registry entry, and the code that calls the exporter gets no edit.
- **A product that outside teams extend** — Several teams add features of their own and cannot edit your code. A stable extension API keeps your core closed while each extension arrives as new code. No extension edits the core, so its tested behaviour holds as long as each extension honours the API contract.
- **A rate limiter that gains algorithms** — A rate limiter ships with two algorithms, and a third is due. Put each algorithm behind one interface. The next one is a new class and one registry entry, and the working algorithms are not edited.
- **An elevator controller that gains behaviour** — An elevator's movement algorithm is tested and shipped, and new behaviours keep being requested. Once you can name the axis they vary on, add each as an extension beside the algorithm, not an edit inside it. Until then, leave the working logic as it is.
- **One change edits many classes** — Each new case forces small edits across many existing classes, because each one branches on the case. Move those branches behind one interface, with one class per case. A new case is then one new class and one registry entry, provided the class honours the interface contract.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a switch edited per variant, then a seam that new variants plug into"
// Before: every new payment method reopens this function.
function pay(kind: string, amount: number): Promise<void> {
  switch (kind) { // review smell: a switch (kind) that grows one arm per variant
    case "card": return chargeCard(amount);
    case "paypal": return chargePaypal(amount);
    // bank transfer, now due, means editing here and re-testing both arms above
    default: throw new Error(`unknown method: ${kind}`);
  }
}

// After: checkout depends on the interface; a new method is a new class.
interface PaymentMethod {
  pay(amount: number): Promise<void>;
  refund(amount: number): Promise<void>;
}
class Card implements PaymentMethod {
  pay(a: number) { return chargeCard(a); }
  refund(a: number) { return refundCard(a); }
}
class Paypal implements PaymentMethod {
  pay(a: number) { return chargePaypal(a); }
  refund(a: number) { return refundPaypal(a); }
}
// The one place that picks a class. Bank transfer = one new class + one entry here.
const methods = new Map<string, PaymentMethod>([["card", new Card()], ["paypal", new Paypal()]]);
const checkout = (kind: string, amount: number) => {
  const m = methods.get(kind);
  if (!m) throw new Error(`unknown method: ${kind}`);
  return m.pay(amount); // checkout is not edited when a method is added
};
```

## Taken too far
<!--meta block=overreach-->

A seam for variation that never arrives is flexibility that no one uses, such as a plugin framework for a thing that changed once. This is where the principle collides with [YAGNI](yagni.md) (you are not going to need it).

Do not build the extension point on speculation; the [Rule of Three](rule-of-three.md) gives the timing.

The review cue can flag the wrong code. A function that gains branches for unrelated reasons has no axis to close, so a seam there adds only indirection. A seam on the wrong axis does not help either: the code still changes along the other axis.

Closed covers only new variants on the axis that you chose. A bug fix, a changed rule or a new operation on the interface still edits shipped code.

## Sources and cases
<!--meta block=wild-->

- **[sonarjs/max-switch-cases](https://github.com/SonarSource/SonarJS/blob/master/packages/analysis/src/jsts/rules/S1479/rule.ts)** — eslint-plugin-sonarjs 4.2, 2026; by default, reports a switch with more than 30 non-empty cases, a sign of a ladder that kept growing. {#wild-sonarjs-max-switch-cases}
- **[Why Every Single Element of SOLID Is Wrong](https://speakerdeck.com/tastapod/why-every-element-of-solid-is-wrong)** — Dan North, PubConf London 2016; changed requirements make existing code wrong, so replace it. {#wild-solid-is-wrong}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Liskov Substitution Principle](./liskov-substitution.md) — Extending through new subtypes only stays safe when each is genuinely substitutable.
- [Dependency Inversion Principle](./dependency-inversion.md) — Both keep working code stable by putting an abstraction between it and what varies.
- [Strategy](../patterns/gof/behavioral/strategy.md) — Swap the algorithm by adding a new Strategy, not by editing the context.
- [Decorator](../patterns/gof/structural/decorator.md) — Add responsibilities by wrapping, leaving the wrapped class untouched.
- [Template Method](../patterns/gof/behavioral/template-method.md) — New behaviour arrives through a subclass hook; the algorithm skeleton stays closed.
- [Microkernel / Plugin](../patterns/architecture/microkernel.md) — A stable extension application programming interface (API) is the principle applied to a whole product
- [Chain of Responsibility](../patterns/gof/behavioral/chain-of-responsibility.md) — A new handler joins the chain without touching the existing ones
- [Observer](../patterns/gof/behavioral/observer.md) — Observer extends a subject by adding listeners, never by editing it.
- [You Aren't Gonna Need It (YAGNI)](./yagni.md) — A seam for an unneeded variant is the speculative generality this principle can produce.
- [Rule of Three](./rule-of-three.md) — The seam is what you extract once the repeats prove the axis.
- [Visitor](../patterns/gof/behavioral/visitor.md) — Adds operations without editing the classes visited.
- [Composition over Inheritance](./composition-over-inheritance.md) — Extend through composed objects, not deep inheritance.
- [Bridge](../patterns/gof/structural/bridge.md) — Bridge extends two axes without edits

**Specializes**

- [Design for Evolution](./design-for-evolution.md) — Open/closed is one way to follow this rule: put an interface on the one axis that varies

**Prevents**

- [Shotgun Surgery](../hazards/shotgun-surgery.md) — Adds behaviour by adding a new class, so existing classes stay untouched

**Demonstrated by**

- [Elevator](../designs/elevator.md) — A second rule for choosing the car is added without an edit to Elevator. An express car does add fields to Elevator
- [Connect Four](../designs/connect-four.md) — A computer opponent is a new class that picks a column, and no existing class is edited. Undo and board size do edit Game and Board
- [Logging Service](../designs/logging-service.md) — A new output target is a new Sink class; Logger and Destination are not edited
- [Rate Limiter](../designs/design-rate-limiter.md) — A new algorithm is one new class plus one case in the factory; the existing algorithms are not edited

<!-- relationships:end -->
