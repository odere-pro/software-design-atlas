---
title: Specification
description: "A business rule as a named predicate object, joined with and, or and not"
area: enterprise
owner: Oleksandr Derechei
tags: [domain-modeling, composition, encapsulation]
status: stable
aliases: [Specification pattern, predicate object, business rule object, composable predicate, rule object]
solves: ["the same business rule is written slightly differently in the report, the job and the screen, and they disagree", a search screen lets users mix any filters and the query code is a pile of if statements, changing what counts as overdue means hunting through the code for every copy of the condition, I cannot unit test one business rule without loading a whole object graph]
asks: [How do I put a condition such as 'overdue and not disputed' in one class and reuse it everywhere?, Which domain-driven design pattern wraps a yes-or-no test in an object that can be combined with other tests?, "How do I write a check once, give it a name, and mix it with other checks?", How can I translate a tree of isSatisfiedBy criteria into SQL so the repository does not load every entity?]
---

# Specification

Put a business rule in an object that answers one question, is this candidate a match. Join such objects with and, or and not, so a rule has a name and one home.

## What it is
<!--meta block=description-->

A rule like "an invoice is overdue" drifts when it is written inline in the report, the reminder job and the screen. Change it in two places, and customers get reminders the report says are fine. A specification is a small object with one question, isSatisfiedBy(candidate). It gives the rule a name and one home, and combines with and, or and not.

## Explained
<!--meta block=explain-->

You join specifications with and, or and not, and the result is itself a specification, so it passes anywhere a single one can. The same rule then does three jobs. It checks one object. It selects from a set, either by testing each object or by turning into a query for a [repository](repository.md). It also states what a new object must satisfy, so a factory can build one. Choose it over an inline condition when the rule is used in several places or when users combine criteria freely. Choose it too when a domain expert needs to read and own the rule.

- **Many small classes.** Each rule becomes a type, so a simple filter turns into several.
- **Loading cost in memory.** Testing is cheap but every candidate must be loaded first, so for large sets translate the tree into a query.
- **Translation limits.** The translator must cover every leaf, meaning each small rule in the tree, so keep leaves to what the query language can state.

**Example.** Finance defines an invoice as remindable when it is overdue and not disputed. The reminder job, the overdue report and the invoice screen each had their own copy of the test. When the grace period changes from 0 to 5 days, one copy is missed, and 38 customers are reminded early. With a Remindable specification built from Overdue and Not Disputed, the change is made once and all three places agree. The report selects from 200,000 invoices, so its repository turns the rule into one query instead of loading and testing all of them. The translator must state the 5-day cutoff too, so a test runs both forms over the same rows.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one named rule serve both a check and a query? Small specifications are built at 1 and joined at 2. The client checks one invoice at 3. The same joined rule goes to the repository at 4, which tests each candidate at 5 or turns the rule into a query. The matches at 6 are the same both ways only if the translation is faithful."
flowchart LR
    Client["Client code"]
    subgraph Rule["One composed rule"]
        Overdue["Overdue"]
        NotDisputed["Not Disputed"]
        And["And"]
    end
    Repo["Repository"]
    Store[("Invoices")]
    Client -->|"1 create small specifications"| Overdue
    Overdue -->|"2 combine with and, not"| And
    NotDisputed -->|"2 combine with and, not"| And
    Client -->|"3 check one invoice"| And
    Client -->|"4 find, passing the And rule"| Repo
    Repo -->|"5 load and test each, or run a query"| Store
    Repo -->|"6 matching invoices"| Client
```

```mermaid caption="How does a composed rule test one invoice? The And asks each part in turn and stops at the first false. The figure shows the case where both parts hold."
sequenceDiagram
    autonumber
    participant C as Caller
    participant A as And spec
    participant O as Overdue
    participant N as Not(Disputed)
    C->>A: isSatisfiedBy(invoice)
    A->>O: isSatisfiedBy(invoice)
    O-->>A: true
    A->>N: isSatisfiedBy(invoice)
    N-->>A: true (not disputed)
    A-->>C: true
```

Combinators hold other specifications, as in the [Composite](../gof/structural/composite.md) pattern; each leaf is one small rule with one reason to change. The two paths give the same matches only if the translator copies the in-memory semantics for nulls, case, collation and time.

## Variations
<!--meta block=variations-->

- **In-memory specification** — `isSatisfiedBy` runs on objects you have already loaded. It is the simplest form and works for validation and for small sets, and it loads every candidate to test it.
- **Query-translating specification** — The specification exposes its shape, so a repository can write it as SQL or a criteria query. The filtering moves to the database, at the cost of a translator and of rules that cannot be expressed in the query language.
- **Parameterised specification** — A rule takes arguments, such as `OverdueBy(days)`. It keeps a family of rules in one class, and a growing list of parameters is a sign the rule should be split.
- **Plain predicates** — A function from candidate to boolean with `and`, `or` and `not` helpers. It is the lightest form and it gives up the named class a domain expert can read.
- **Specification for construction** — A factory builds an object that meets the rule. Use it when creation must follow the same rule as checking.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One home per rule** — a change is made once for in-memory checks. A translated query also needs its translator updated, so test the two forms against each other.
- **Rules named in domain words** — `Overdue` and `Disputed` read like the business, so a domain expert can check them.
- **Composable by design** — new rules come from joining old ones with and, or and not, with no new class for each combination.
- **Testable alone** — a specification needs only a candidate, so each rule has a small unit test.

### Cons
<!--meta polarity=con-->

- **Many small classes** — a simple filter becomes several types; use plain predicates where the rule is used once.
- **Slow when run in memory** — testing each loaded candidate does not scale; translate the tree to a query for large sets.
- **Translation is a second system** — a query form needs support for each leaf and each combinator.
- **Easy to overuse** — a rule used in one place gains nothing from the indirection; wait for the second use before extracting it.
- **Two evaluators can disagree** — the in-memory test and the translated query can differ on nulls, case and time. The same rule then matches different rows.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The same rule is checked in several places** — validation, filtering and reports must agree, and now each has its own copy.
- **Users combine criteria** — a search screen where any mix of filters can be joined needs and, or and not over small tests.
- **Domain experts own the rules** — the rules change often and need names the business recognises.

### Avoid when
<!--meta polarity=avoid-->

- **The rule is a one-off check** — use a plain condition, since an object adds extra code and nothing is reused.
- **Rules always run in the database** — write the query directly through the [Repository](./repository.md) and skip the object layer.
- **The rule belongs to one object and one caller** — keep it as a method on the [Aggregate](../ddd/aggregate.md) that owns the data. Extract it when a second caller or a query needs it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One remindable rule for the job and the screen** — Build Remindable from Overdue and Not Disputed. The job and the screen ask the in-memory form below. When the grace period moves from 0 to 5 days, you change one argument, so the job reminds no customer early. These functions hide the 5 from a translator, so the report's query must state the same cutoff separately.

  ```typescript
  interface Spec<T> { isSatisfiedBy(c: T): boolean }
  const and = <T>(a: Spec<T>, b: Spec<T>): Spec<T> =>
    ({ isSatisfiedBy: c => a.isSatisfiedBy(c) && b.isSatisfiedBy(c) });
  const not = <T>(a: Spec<T>): Spec<T> =>
    ({ isSatisfiedBy: c => !a.isSatisfiedBy(c) });

  const overdue = (graceDays: number): Spec<Invoice> =>
    ({ isSatisfiedBy: i => daysPastDue(i) > graceDays });
  const disputed: Spec<Invoice> = { isSatisfiedBy: i => i.disputed };

  const remindable = and(overdue(5), not(disputed));
  ```

- **A translated query for a 200,000-row report** — Each leaf exposes its name and its parameters. Your [repository](repository.md) can then turn the Remindable tree into one query over the 200,000 invoices, so no invoice is loaded only to be tested. A test runs both forms over null fields, mixed case and invoices on the 5-day cutoff. A difference then fails the build instead of the report.

- **A search screen with free filter combinations** — Write each filter as one small specification. Join any mix with and, or and not into a [composite](../gof/structural/composite.md) tree. A new combination needs no new class, and each leaf keeps its own unit test.

- **Rules named in the business's words** — You name the specifications Overdue and Disputed. A domain expert then reads Remindable as Overdue and Not Disputed and checks it.

### Bad
<!--meta polarity=bad-->

- **Extracting a rule used once** — A one-off check becomes a specification interface, two leaf classes and an and node. The filter now spans several types, and nothing else reuses them. Keep a plain condition, and extract the rule when its second use appears.
- **Testing every row in memory** — The report loads all 200,000 invoices to ask each one isSatisfiedBy. Each test is cheap, and the loading is not, so the report slows as the table grows. Translate the tree into a query for large sets.
- **Two evaluators with no shared test** — The in-memory test and the translated query handle nulls, case and time differently. The screen shows an invoice as remindable while the report skips it, so the same rule matches different rows. Run both forms over the same rows in one test, so a drift fails before release.
- **A one-object rule pulled off its owner** — A check on one invoice's own fields, asked in one place, moves into a separate class. Callers must then look for it away from the data. Keep it as a method on the [aggregate](../ddd/aggregate.md) that owns the data. Extract it when a second caller or a query needs it.

## Use cases
<!--meta block=usecases-->

- **Validation, filters and reports that must agree** — Several features each hold their own copy of one business rule. One named rule replaces the copies, so an in-memory change is made in one place instead of in every copy ([shotgun surgery](../../hazards/shotgun-surgery.md)).
- **User-built search criteria** — A search or admin screen lets users combine any filters. Small specifications joined with and, or and not cover every mix without a class per combination.
- **Rules a domain expert owns** — The business changes the rules often and needs to read them. Named specifications give each rule a name the expert recognises and a single place to change it.
- **A family of rules that differ by a threshold** — Rules differ only in a number, such as days overdue. A parameterised OverdueBy(days) keeps the family in one class. Split it when its parameter list keeps growing.
- **Criteria passed to a repository** — A repository returns objects that match a rule. A specification that exposes its shape becomes a [query object](query-object.md)'s criteria, so the database does the filtering. You pay for a translator, and each leaf must be one the query language can state.
- **Stating what a new object must satisfy** — A test factory builds an invoice that Remindable accepts. It reads the 5-day grace period from the rule and sets the due date 6 days ago and disputed to false. It then checks the invoice with isSatisfiedBy. The rule must expose its parameters, because a yes-or-no test does not say what to build.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — small specifications joined with and, or and not, used to check and to filter"
abstract class Spec<T> {
  abstract isSatisfiedBy(x: T): boolean;
  and(o: Spec<T>): Spec<T> { return new Fn(x => this.isSatisfiedBy(x) && o.isSatisfiedBy(x)); }
  or(o: Spec<T>): Spec<T>  { return new Fn(x => this.isSatisfiedBy(x) || o.isSatisfiedBy(x)); }
  not(): Spec<T>           { return new Fn(x => !this.isSatisfiedBy(x)); }
}
class Fn<T> extends Spec<T> {
  constructor(private f: (x: T) => boolean) { super(); }
  isSatisfiedBy(x: T) { return this.f(x); }
}

type Invoice = { dueDate: Date; disputed: boolean };
const overdue = new Fn<Invoice>(i => i.dueDate < new Date());   // reads the clock; inject it in production
const disputed = new Fn<Invoice>(i => i.disputed);

const remindable = overdue.and(disputed.not());   // composed rule, named by its variable
const toRemind = invoices.filter(i => remindable.isSatisfiedBy(i));
```

## In the wild
<!--meta block=wild-->

- **Spring Data `JPA`** — current in 4.2; `toPredicate` builds a Criteria API predicate, and `JpaSpecificationExecutor.findAll` returns the matching entities. {#wild-spring-data-jpa}
- **Ardalis.Specification** — C# library, 10.0 in 2026; an Entity Framework Core evaluator turns each specification into a query, and its `RepositoryBase` runs it. {#wild-ardalis-specification}
- **java.util.function.Predicate** — Java 8, 2014; `and`, `or` and `negate` default methods, the in-memory form with no query translation. {#wild-java-predicate}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **in-memory versus query translation** — whether a specification runs on loaded objects or becomes a query. Stay in memory while the candidate set fits comfortably in memory; translate once it does not or the rule runs on every request.
- **leaf granularity** — how small each rule is. Small leaves compose more freely and make the tree larger.

### Signals to watch
<!--meta polarity=signal-->

- **rows loaded per query** — count the rows loaded per specification call and compare them with the rows returned. A ratio far above 1 means move the rule into the query. Alert when the rows loaded pass your memory budget divided by row size.
- **query time of translated rules** — log the generated SQL per specification. Run the database's explain plan on the slowest composed ones and check that filters use an index.

### Failure modes under load
<!--meta polarity=failure-->

- **in-memory filtering at scale** — a rule that worked on a thousand rows loads millions and runs out of memory or time.
- **rule that cannot translate** — a translator rejects a leaf with no query form, unless it is built to translate part of the tree. Entity Framework Core throws an exception for such a filter. A partial translator can run the other parts of an and node as the query and test the leaf on those rows. Under an or node or a not node, it must test that whole node in memory.

### Readiness checklist
<!--meta polarity=check-->

- give each rule one name from the domain and one unit test
- decide for each repository whether it tests in memory or builds a query
- keep specifications free of side effects so they are safe to call any number of times

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Express a rule as a composable predicate that a repository can test or turn into a query. {#fluency-enterprise-application-patterns}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Repository](./repository.md) — A repository takes a specification and returns the matching objects.
- [Aggregate](../ddd/aggregate.md) — Rules about an aggregate live beside it as named specifications.
- [Value Object](../ddd/value-object.md) — A specification is itself a small, immutable value with no identity.
- [Composite](../gof/structural/composite.md) — And, or and not nodes hold other specifications as a composite tree.
- [Query Object](./query-object.md) — A specification can be turned into a query object's criteria

**Alternative to**

- [Strategy](../gof/behavioral/strategy.md) — Both wrap one rule in an object; here the rule returns match or no match and composes.

**Prevents**

- [Shotgun Surgery](../../hazards/shotgun-surgery.md) — One home per rule, so a change to it is made once instead of at every copy

<!-- relationships:end -->
