---
title: Template Method
description: "Fixes the outline, lets subclasses fill in steps"
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, polymorphism, extensibility, decoupling]
status: stable
aliases: [template method pattern, skeleton method, Hollywood principle]
solves: [I copy-pasted this whole importer and changed two lines in the middle, the copies of this procedure have quietly drifted apart and nobody noticed, three of my jobs do the same setup and teardown and one of them forgot the cleanup, every new report reimplements the same four steps in a slightly different order, I want people to extend this without letting them skip the validation step]
asks: [How do I lock the order of steps in a base class while child classes change only some steps?, Which object-oriented pattern has a parent class run the recipe and call its children for the blanks?, My jobs all follow the same steps except for one or two; how do I write the steps once?, "Should I use a final method with abstract hooks in the superclass, or pass the varying steps as functions?"]
---

# Template Method

Locks the shape of an algorithm in a base class — the steps and their order never change — while subclasses supply the parts that vary.

## What it is
<!--meta block=description-->

Several procedures share one overall shape but differ in a step or two, and copied versions quietly drift apart. Template Method keeps the fixed sequence in one base-class method and leaves the varying steps for subclasses to fill. The base class calls down into them, so each variant writes only its own steps.

## Explained
<!--meta block=explain-->

A template method puts a procedure's fixed sequence of steps in one method of a base class and leaves some steps blank for subclasses to fill, plus optional steps with a default body, called hooks. The base class calls the steps in order, and the shared steps exist once. While the skeleton is final no variant can reorder them, though a step can still be overridden to do nothing. This is the Hollywood Principle: the base class calls the subclass, never the reverse. Choose it over copying the procedure into each variant when the sequence is worth protecting and the variation is small, closed and known in advance. Choose composition when steps must change independently or at run time: hand the varying step in as an object or function, as in [strategy](./strategy.md).

- **One base class.** Each variant uses up its only base class, so in single-inheritance languages like Java it cannot inherit from anything else.
- **Frozen contract.** The overridable steps harden into a contract. Keep the list short, make fixed steps final, and turn down requests for new hooks.
- **Split flow.** Behavior spans base and subclass, so document the step order in the base class.

**Example.** A report job does four steps: load data, filter, format, send. Three jobs (sales, stock, refunds) differ only in load and format. The base class holds a run method that calls the four steps in order, and each job overrides two: filter and send are written once, so 8 step bodies instead of 12. Then someone asks for a hook before sending, then one after loading, then a flag to skip filtering. The base grows from 4 steps to 7, and every job now inherits all 7 names and the flag, so reading one job means reading the whole base. Passing the optional steps in as functions keeps each one at the job that asked for it.

## How it works
<!--meta block=structure-->

~~~mermaid caption="Who owns the order, and who fills each step? The base class fixes the call order in `templateMethod`; a subclass must fill the abstract steps and may override the hook, which defaults to a no-op."
flowchart TB
    T["templateMethod: fixed order"]
    T -->|"1 calls"| S1["step1: abstract"]
    T -->|"2 calls"| S2["step2: abstract"]
    T -->|"3 calls"| H["hook: default no-op"]
    Sub["ConcreteClass"] -.overrides.-> S1
    Sub -.overrides.-> S2
~~~

## Variations
<!--meta block=variations-->

- **Abstract primitive operations** — Steps with no default that subclasses must implement — the compiler enforces that every variant fills them in.
- **Hook methods** — Steps with a default (often empty) body; overriding is optional, so subclasses opt into an extension point only when they need it.
- **Non-Virtual Interface (NVI)** — Keep the template method itself non-overridable and expose only the steps as virtual/protected — callers get one stable entry point.
- **[Factory Method](../creational/factory-method.md)** — When a varying step's whole job is to create an object, that step becomes a factory method the subclass supplies.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Removes duplication** by keeping the shared steps in one place.
- **The base class owns the sequence** and enforces the order in one place.
- **Variants fill in only what differs**: a new variant writes just its own steps.
- **Optional hook methods give named extension points**, so a variant adds behavior at an existing hook without editing the skeleton; a new hook does edit it.

### Cons
<!--meta polarity=con-->

- **Built on inheritance**, so in a single-inheritance language such as Java or TypeScript each variant is locked to one base class and its lifecycle. Handing the step in as a function, as in Strategy, lifts the lock.
- **The set of overridable steps** hardens into a contract that is painful to change later.
- **Behavior is split** between base class and subclasses, so the flow is hard to trace.
- **Deep hierarchies and many hooks** leave the skeleton rigid and brittle.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several procedures share one structure** but differ in a couple of steps.
- **You want to enforce one fixed sequence** of steps across every variant.
- **The varying steps are known up front** and stable in number.

### Avoid when
<!--meta polarity=avoid-->

- **The varying parts must swap independently** at runtime — reach for [Strategy](./strategy.md).
- **A variant must vary along two independent axes**, or already has a base class. One inheritance chain gives one axis; pass one step in as a function instead.
- **There is only one variant today** — the abstraction is premature.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Three report jobs that differ in two of four steps** — Sales, stock and refunds jobs each load, filter, format and send. Put a run method in the base class that calls the four steps in order, and let each job override only load and format. Filter and send exist once, so you write 8 step bodies instead of 12. TypeScript has no final, so the order holds only while no job overrides run.

  ```typescript
  abstract class ReportJob {
    // The skeleton: the order holds while no job overrides run.
    run(): void {
      const rows = this.filter(this.load());
      this.send(this.format(rows));
    }
    protected abstract load(): Row[];
    protected abstract format(rows: Row[]): string;
    private filter(rows: Row[]): Row[] { return rows.filter((r) => r.active); }
    private send(body: string): void { mailer.send(body); }
  }
  class SalesJob extends ReportJob {
    protected load() { return salesRepo.all(); }
    protected format(rows: Row[]) { return toCsv(rows); }
  }
  ```

- **A request handler that fills only the methods it serves** — In a Java servlet, the base class service() method reads the HTTP method and calls doGet or doPost on your subclass. You override doGet alone. A doPost or doPut you leave out answers 405 Method Not Allowed on HTTP/1.1, so a client that sends the update method (PUT) gets a correct refusal without a line of your code.

- **Cleanup the variants cannot skip** — Put setup, the variant's step and the cleanup in the base class, with the cleanup inside a finally. While that method is final, no variant can skip the cleanup, because no variant owns the sequence. Add empty hooks before the step and after it, so a variant overrides one only when it needs extra work.

- **A creation step handed to a factory method** — When the one varying step only builds an object, such as the parser an importer uses, make that step a [factory method](../creational/factory-method.md). The skeleton calls it and works with the result through an interface. A new variant then supplies one small method, and the import sequence stays unedited.

### Bad
<!--meta polarity=bad-->

- **A hook for every new request** — The report base class starts with 4 steps. Then someone wants a hook before sending, another after loading, and a flag to skip filtering. The base grows to 7 steps, and every job inherits all 7 names and the flag, so reading one job means reading the whole base. Hand the optional steps in as functions instead, so each one stays at the job that asked for it.
- **Picking the output format per request through subclasses** — The format must change at run time, but a subclass fixes it when you create the object. You end up building a new job object, or a new subclass, for each choice. Pass the format step in as an object, as in [strategy](strategy.md), and swap it per call.
- **Two independent axes in one inheritance chain** — An exporter varies by data source and by output format. One chain of subclasses covers one axis, so every source and format pair needs its own subclass, and the shared code splits across them. Keep one axis in the skeleton and pass the other step in as a function.
- **A base class for the only variant you have** — You extract a skeleton for a single exporter in case a second one arrives. You now pay for a flow split across two classes and a step contract that is painful to change later, with no duplicated code removed. Write the one procedure plainly, and extract the skeleton when the second variant exists.

## Use cases
<!--meta block=usecases-->

- **Copy-pasted importers drifting apart** — You copied an importer twice and changed the parsing lines in the middle. A fix to validation now lands in one copy and not the others. Move the shared sequence into one base method, so each importer keeps only its parsing step.
- **A framework that owns the call order** — Your library's users plug in steps, but you own the call order. Expose named hooks around a final skeleton, so users add behavior at an existing hook without editing your code, and the skeleton stays [closed to change](../../../principles/open-closed.md). A step you did not expose needs a new hook, which edits it.
- **A nightly job run per table** — A nightly migration reads, transforms, writes and verifies each table, and only the transform differs. Fix the four steps in a final base method, mark verify final too, and give each table a subclass with its transform. No table can then skip the verify step.
- **Payment flows that must all audit** — A checkout service runs card, wallet and invoice payments, and each must check, charge, then audit. Make the base method and its check and audit steps final, and let each flow fill only its charge step. A new payment type cannot skip the audit, provided its charge step honors [Liskov substitution](../../../principles/liskov-substitution.md).

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a report skeleton with overridable steps"
interface Row { readonly name: string; readonly value: number }

abstract class ReportBuilder {
  // the template method: the fixed skeleton; TypeScript has no final, so subclasses must not override it (enforce by review or a test)
  build(): string {
    const body = this.loadRows()
      .map((row) => this.formatRow(row))
      .join("\n");
    return this.header() + body + this.footer();
  }

  // required steps: every variant must supply these
  protected abstract loadRows(): readonly Row[];
  protected abstract formatRow(row: Row): string;

  // hooks: sensible defaults, override only if needed
  protected header(): string { return ""; }
  protected footer(): string { return ""; }
}

class CsvReport extends ReportBuilder {
  protected loadRows(): readonly Row[] {
    return [{ name: "ada", value: 1 }, { name: "bob", value: 2 }];
  }
  protected formatRow(row: Row): string { return `${row.name},${row.value}`; }
  protected override header(): string { return "name,value\n"; }
}
```

## In the wild
<!--meta block=wild-->

- **jakarta.servlet.http.HttpServlet** — Servlet 5.0 name since 2020, javax.servlet before; service() reads the HTTP method and calls the doGet or doPost a subclass overrides. {#wild-httpservlet}
- **Python unittest.TestCase** — standard library; each test runs setUp, the test method, then tearDown in a fixed order, and a subclass overrides the steps. {#wild-unittest}
- **java.util.AbstractList** — Java standard library since 1.2; a subclass supplies get() and size(), and the inherited iterator, indexOf and equals call them. {#wild-abstractlist}
- **Django class-based View** — since Django 1.3 (2011); dispatch() routes each request to the get() or post() method a subclass defines. {#wild-django-view}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Which steps are abstract** — Steps every subclass must supply, versus optional steps with a default body.
- **Hooks** — Methods with a default body, often empty, that a subclass may override to add behavior at a fixed point.
- **Final or overridable skeleton** — Whether the skeleton method can be overridden. Making it final stops a subclass from breaking the order.
- **Number of steps** — More steps give subclasses more control and more ways to misuse the skeleton.

### Signals to watch
<!--meta polarity=signal-->

- **Subclass overrides of the skeleton** — Subclasses that override the template method itself mean the skeleton does not fit.
- **Hierarchy depth** — Levels of subclassing beneath the base. Deep chains are hard to read.
- **Empty or copied overrides** — Subclasses that override a step only to copy the default or do nothing.
- **Test coverage per subclass** — Subclasses with no test that runs them through the skeleton. Count them; the target is zero.

### Failure modes under load
<!--meta polarity=failure-->

- **Fragile base class** — A change to the skeleton's order breaks every subclass in ways the compiler does not show. Pin the order with one base-class test that records the calls, and run every subclass through it.
- **Calling overridable methods in a constructor** — A subclass step runs before the subclass's fields are set, so it reads a null or default field. Move the work to an explicit init or run call made after construction, or pass the data in as arguments.
- **Skipped super call** — A subclass overrides a hook and forgets to call the parent's version, and a needed step does not run. This only happens where a hook's default body does real work; keep defaults empty, or move that work into a step the skeleton calls itself.
- **Inheritance lock-in** — A subclass wants to vary two things and the single hierarchy blocks it. Move one to a strategy.

### Readiness checklist
<!--meta polarity=check-->

- The skeleton method is final or documented as not to be overridden
- Each abstract step has a documented contract
- No constructor calls an overridable step
- Each subclass runs through the skeleton in a test

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Define an algorithm's outline in a base class and defer steps to subclasses. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Factory Method](../creational/factory-method.md) — A step in the template is often a factory method
- [Open/Closed Principle](../../../principles/open-closed.md) — The invariant skeleton is closed to change; its hooks are the extension points.
- [Liskov Substitution Principle](../../../principles/liskov-substitution.md) — The outline stays correct only if every subclass step is substitutable.

**Alternative to**

- [Strategy](./strategy.md) — Compose an algorithm vs. subclass to fill steps
- [Render Props](../../frontend/render-props.md) — Subclass hook vs. a function handed in at the call site

<!-- relationships:end -->
