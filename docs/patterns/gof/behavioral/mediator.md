---
title: Mediator
description: Centralizes how a set of objects interact
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, maintainability]
status: stable
aliases: [director, hub, broker, dispatcher]
solves: [every component holds a reference to every other component, I cannot reuse this widget anywhere because it is wired directly to five siblings, the rule for when the submit button turns on is copy-pasted across three classes, changing how two objects coordinate means editing six files, adding one more component to this screen means touching all the existing ones]
asks: [How do I stop form fields from calling each other directly and put their interaction rules in one class?, "Which design pattern works like a control tower, where planes talk to the tower and never to one another?", The buttons and boxes on my page all change each other; how do I keep that from becoming a mess?, "How do I replace many-to-many references between UI widgets with one coordinator, without creating a god object?"]
---

# Mediator

Replaces a tangle of objects calling each other directly with a single coordinator that owns how they interact — colleagues talk to the mediator, never to one another.

## What it is
<!--meta block=description-->

Objects that call each other directly form a many-to-many web, so one interaction rule is smeared across several classes and no object can be reused alone. A mediator is one hub that all the objects talk to: each tells the hub what happened, and the hub decides who reacts. The interaction logic then lives in one place.

## Explained
<!--meta block=explain-->

A mediator is one object that all the others, its colleagues, talk to instead of talking to each other. When something happens, an object tells the mediator, and the mediator decides who else reacts, so the rules for how they interact live in one place. Choose it over direct calls when those interaction rules are the hard part and are spread across many classes. Between two objects that talk one way, direct calls are simpler. The mediator must own real logic, because one that only forwards calls adds a hop and hides who triggered what.

- **God object.** Every new rule lands in the mediator, so it grows huge and hard to test. Use one mediator per feature or screen.
- **Rules in the wrong place.** A rule about a single object belongs in that object, so move it back out of the mediator.
- **Single point of failure.** A queued or networked hub caps throughput and stops everyone when it fails, so give it an error path.

**Example.** A signup form has 6 widgets. If each may call the other 5 directly, that is 30 references in the worst case. With a mediator it is 6 references from the widgets to the hub and 6 back, 12 in all. The hub holds one rule: submit is enabled only when terms is checked and email is filled. Six months later it also holds 40 rules about passwords, country lists and promo codes, and every change lands in the same class and edits collide. The fix is one mediator per section (account, address, payment) of about 14 rules each.

## How it works
<!--meta block=structure-->

```mermaid caption="Colleagues route every interaction through the mediator instead of referencing each other, collapsing a many-to-many web into a hub."
flowchart LR
    A["Colleague A"] <-->|"notify / relay"| M["Mediator"]
    B["Colleague B"] <-->|"notify / relay"| M
    C["Colleague C"] <-->|"notify / relay"| M
    D["Colleague D"] <-->|"notify / relay"| M
```

```mermaid caption="How does one widget's change reach another? The checkbox tells the hub, the hub applies the submit rule, and only the hub touches the button."
sequenceDiagram
    autonumber
    participant T as Checkbox
    participant M as SignupForm (mediator)
    participant S as SubmitButton
    T->>M: notify(terms, toggled)
    M->>M: terms checked and email filled?
    M->>S: setEnabled(result)
    Note over T,S: the checkbox never names the button
```

## Variations
<!--meta block=variations-->

- **Message / event bus** — The [Observer](./observer.md) end of the range: colleagues publish typed messages and subscribe to the ones they care about, so senders and receivers never name each other. Both still share the message types. It stays a mediator only while the bus owns the routing rules; with none, it is plain publish and subscribe.
- **Request dispatcher** — An in-process mediator that maps a request object to exactly one handler (the MediatR style), keeping controllers thin and handlers isolated.
- **Graphical user interface (GUI) director** — The classic dialog mediator: one object owns the rules that link widgets, so each widget stays dumb about its siblings.
- **Hub / broker** — A network-scale mediator — a chat server or air-traffic controller — where clients coordinate only through the central hub, never peer-to-peer.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The objects depend on one mediator** instead of on each other, so they stay independent.
- **Interaction rules sit in one class**, so you change a rule once.
- **When every object calls every other**, about n(n-1) direct links become about 2n links through the hub, though the hub now depends on every colleague.
- **Each object gets simpler** and easier to reuse elsewhere.

### Cons
<!--meta polarity=con-->

- **The mediator can swell** as it soaks up every rule, until it does too much. Split it into one mediator per feature or screen.
- **Every rule edit lands in one class**, so unrelated changes can collide there.
- **The indirection hides who actually triggers what**, making the flow harder to trace. Log request and handler names.
- **It adds a class and a hop** that objects with little interaction do not need.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A group of objects reference each other** in complex, tangled ways.
- **Reusing one object is hard** because it is wired directly to many others.
- **The rules for how they interact** are scattered across classes and hard to change.

### Avoid when
<!--meta polarity=avoid-->

- **The objects barely interact**, or only in one direction — a simple broadcast fits better.
- **A natural one-way flow exists** that needs no central coordinator.
- **The mediator would only relay calls** without owning any real logic.

A mediator that takes every rule grows into a [God Object](../../../hazards/god-object.md), so keep one per feature or screen.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A signup form whose widgets know only the hub** — Six widgets report each change to one director. The director holds one rule: submit is enabled only when terms is checked and email is filled. Each widget references the hub, not its five siblings, so 12 links replace up to 30. The director now depends on all six. You can reuse the email field on another form, because it names no sibling.

  ```typescript
  class SignupDirector {
    constructor(private email: Field, private terms: Checkbox, private submit: Button) {}
    changed(_from: Widget): void {
      this.submit.enabled = this.terms.checked && this.email.value !== "";
    }
  }
  // each widget calls director.changed(this) and names no sibling
  ```

- **Splitting the director when the rules pile up** — The same form grows to 40 rules about passwords, country lists and promo codes, and every edit lands in one class. Split it into one mediator per section, account, address and payment, of about 14 rules each. A password change then no longer collides with a promo-code change.

- **A dispatcher that owns routing and logging** — The controller names only the request type. The dispatcher maps it to exactly one handler and wraps every handler, logging the request and handler names. You change a handler's logic without touching the controller, and the log of request and handler names recovers much of the trace the indirection hides.

### Bad
<!--meta polarity=bad-->

- **A mediator that only forwards calls** — Each widget calls the hub, and the hub passes the call straight to one sibling with no rule of its own. You pay an extra hop and lose sight of who triggered what. Call the sibling directly, or give the hub real rules to own.
- **One mediator for the whole application** — Every new rule lands in the same hub, so it grows into a god object that is hard to test. Unrelated features edit the same class, and their changes collide. Use one mediator per feature or screen instead.
- **Moving one object's own rule into the hub** — The email field's format check moves into the mediator, though it concerns only the email field. The hub swells with a rule it does not coordinate, and the field loses its own check wherever you reuse it. Keep a rule about a single object inside that object.
- **A hub between two objects that talk one way** — A sensor pushes readings to a display, and nothing flows back. A mediator here adds a class and a hop and coordinates nothing. A direct call or a simple broadcast fits, because a one-way flow needs no central coordinator.

## Use cases
<!--meta block=usecases-->

- **A dialog where widgets enable, fill or hide each other** — Put the linking rules in one director, so each widget stays unaware of its siblings and you change a rule in one place.
- **Classes you cannot reuse because each is wired to many others** — Route their calls through a hub, so each class depends on one mediator instead of its siblings. You lift a class into another context with a mediator written for that context; the hub itself depends on every colleague and stays behind.
- **Interaction rules scattered across several classes** — Gather them into the mediator when the rules for how objects interact are the hard part, so one change edits one class instead of several. Split it per feature or screen once unrelated edits start colliding there.
- **Thin controllers in an in-process service** — Send each request object through a dispatcher to its one handler, so controllers never name handlers and cross-cutting concerns wrap every handler in one place.
- **Clients that must coordinate only through a central server** — A chat server or an air-traffic controller keeps clients from talking peer to peer. The hub caps throughput for everyone, so treat its capacity as the system's ceiling, and give it an error path, because when it fails it stops everyone.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a signup form where one hub owns the widgets' rules"
type WidgetEvent = "toggled" | "changed";
interface Mediator { notify(sender: Component, event: WidgetEvent): void }

abstract class Component { constructor(protected readonly mediator: Mediator) {} }
class Checkbox extends Component {
  checked = false;
  toggle(): void {
    this.checked = !this.checked;
    this.mediator.notify(this, "toggled");   // tell the hub, not the button
  }
}
class TextField extends Component {
  text = "";
  type(value: string): void {
    this.text = value;
    this.mediator.notify(this, "changed");
  }
}
class SubmitButton extends Component {
  enabled = false;
  setEnabled(on: boolean): void { this.enabled = on; }
}
class SignupForm implements Mediator {
  // the hub builds its widgets, so each gets the hub at construction
  readonly terms = new Checkbox(this);
  readonly email = new TextField(this);
  readonly submit = new SubmitButton(this);

  notify(sender: Component, event: WidgetEvent): void {
    // one place owns the rule: submit needs terms checked and email filled
    if (sender === this.terms || sender === this.email) {
      this.submit.setEnabled(this.terms.checked && this.email.text !== "");
    }
  }
}
```

## In the wild
<!--meta block=wild-->

- **MediatR** — Commercial dual licence since v13 (2025), free under $5M revenue; ISender.Send(request) routes each request to its one IRequestHandler. {#wild-mediatr}
- **MassTransit Mediator** — Commercial since v9 (2026), v8 still Apache 2.0; AddMediator routes a request in process to its one consumer. {#wild-masstransit-mediator}
- **Wolverine** — Open source (MIT) .NET bus from JasperFx; IMessageBus.InvokeAsync runs a message through its one handler in process, a common MediatR replacement. {#wild-wolverine}
- **NestJS CQRS** — Open source (MIT) @nestjs/cqrs module; CommandBus.execute(command) dispatches each command to the one @CommandHandler registered for it. {#wild-nestjs-cqrs}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Mediator granularity** — One mediator for the whole screen or module, or several for smaller groups of colleagues. Smaller ones stay readable.
- **Sync or async dispatch** — Whether the mediator handles a request in the caller's thread or queues it. Queuing hides latency and needs an error path: say whether a failed request returns to the caller or goes to a retry store.
- **Cross-cutting hooks** — Logging, validation and transactions run around each request handler, in a fixed order. The order sets what a rejected request still triggers: with logging outermost, rejections are logged.
- **Request versus broadcast** — One handler per request, or many handlers per notification.

### Signals to watch
<!--meta polarity=signal-->

- **Mediator size** — Lines and handler count in the mediator class. Steady growth marks a new god object. In a request dispatcher, handler count follows feature count, so watch rules per handler instead.
- **Colleague imports** — Colleagues that import each other again show the mediator is being bypassed.
- **Handler count per request** — Requests with no handler or several handlers when one was expected.
- **Time in the mediator** — Latency added per dispatch, from a trace or timing.
- **Queue depth** — How many requests wait and how long the oldest has waited, when dispatch is queued.

### Failure modes under load
<!--meta polarity=failure-->

- **God object** — All the logic collects in the mediator and the colleagues become empty shells. Keep business rules in the colleagues or in handlers.
- **Missing handler found late** — A request type with no registered handler fails at run time. Check registration at startup.
- **Hidden control flow** — A call goes through the mediator and a debugger step shows nothing about who answers. Log request and handler names.
- **Cyclic dispatch** — A handler sends a request that ends up back at itself and the stack grows. Fail past a set dispatch depth and log the chain of request names.

### Readiness checklist
<!--meta polarity=check-->

- Every request type has exactly one registered handler, checked at startup; a notification may have many
- Colleagues do not import each other
- Cross-cutting hooks run in a documented order
- Handlers have tests that run without the mediator

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Route all interaction between a set of objects through one object. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Command](./command.md) — A dispatcher routes each request object to its one handler

**Often confused with**

- [Observer](./observer.md) — Broadcast changes vs. centralize interactions
- [Facade](../structural/facade.md) — Colleagues talk back through a mediator; a facade only simplifies inward
- [Chain of Responsibility](./chain-of-responsibility.md) — A mediator routes by itself; a chain lets each handler decide to answer

**Exposed to**

- [God Object](../../../hazards/god-object.md) — Every new rule lands in the hub, so one mediator for everything becomes the class that does it all

<!-- relationships:end -->
