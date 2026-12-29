---
title: Page Object
description: Wraps a UI screen's selectors and clicks in named methods for UI tests
area: testing
owner: Oleksandr Derechei
tags: [testing, encapsulation, decoupling, maintainability]
status: stable
aliases: [POM, Page Object Model, Page Object Pattern]
solves: [a designer renamed one field id and forty of my browser tests broke at once, the same login click sequence is copy-pasted into every end-to-end test we have, my ui tests are an unreadable wall of css selectors and i cannot tell what they do, every front-end refactor costs us a day of fixing tests that never changed behavior, two different test suites drive the same checkout flow and both have their own copy of it]
asks: [How do I keep element locators in one class so that a renamed input needs only one test fix?, What is the browser automation practice of giving each screen a class with methods like login and checkout?, How can I write website tests that say what the user does instead of which boxes get clicked?, Should assertions live in the browser test or in the class that hides locators for each screen?]
---

# Page Object

Wraps the structure and interactions of one user interface (UI) screen behind one class. Tests call its methods, so they read like user actions instead of raw selectors.

## What it is
<!--meta block=description-->

A page object is a class that models one screen, or one meaningful part of it, in a UI test. It owns the selectors, the strings that find each field and button. It exposes methods named for user actions, such as login(email, password). Tests call those and never touch a selector. When a field is renamed, you change one page object and every test through it is fixed. The object exposes state and actions, and the test owns the assertions.

## Explained
<!--meta block=explain-->

The class holds the selectors and the click sequences, and offers methods that say what the user does, such as login(email, password). The test calls those methods and does its own checking. Without it, every test that needs the login form carries its own copy of the selectors. When a designer renames a field, each of those tests fails for a reason unrelated to what it tests. Choose it over selectors written in each test when more than a few tests touch the same screen.

- **Extra layer.** It must be kept in step with the UI; skip it for a tiny suite.
- **Oversized object.** One object for a whole screen grows too large; split it by meaningful part.
- **Slow setup.** Driving setup through screens is slow; seed data directly.
- **Timing.** It does not fix timing; use proper waits underneath.

**Example.** A suite of 60 UI tests each types into the field with id email. A designer renames it to user-email, and all 60 tests fail. With a LoginPage object holding that selector, you make one edit and all 60 pass again. The cost of the page object is that the team must keep it up to date for every screen change.

## How it works
<!--meta block=structure-->

```mermaid caption="What does a named action hand back? The page object of the screen that the test expects. The test calls login() for a success and loginExpectingError() for a rejection, then checks the outcome itself."
sequenceDiagram
    autonumber
    participant T as Test
    participant P as Page Object
    participant B as Browser
    alt test expects a login
        T->>P: login(email, password)
        P->>B: fill fields, click submit
        P-->>T: DashboardPage
    else test expects a rejection
        T->>P: loginExpectingError(email, password)
        P->>B: fill fields, click submit
        P-->>T: the same LoginPage
    end
```

## Variations
<!--meta block=variations-->

- **Component Object (Widget Object)** — One object per reusable fragment, such as a nav bar, a modal or a date picker. Each page object that embeds the fragment holds its component object, so the locators are not copied.
- **Fluent page objects** — Each action method returns the page object for the screen it should reach. Tests then read as a chain. A typed language rejects a step that makes no sense from the current screen at compile time; a dynamic one fails at run time.
- **Page Factory / [lazy elements](../gof/extra/lazy-initialization.md)** — Locators are fields resolved each time they are used, not in the constructor. You can build a page object before its elements exist in the DOM (Document Object Model). Selenium's Page Factory keeps the element it found only when the field has `@CacheLookup`.
- **Base Page superclass** — Shared waits, navigation helpers and page parts, such as the header and footer, live in a base class. Every concrete page object extends it.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Tests read as user intent** — "log in", "submit order" — not as a maze of selectors.
- **One place to fix when the UI changes**; every test using that method is fixed with it.
- **Each screen gets one stable set of methods**; the brittle page markup stays behind them.
- **Non-automation engineers can follow** and even write tests against the exposed methods.

### Cons
<!--meta polarity=con-->

- **Another layer to build** and keep in sync with the UI — overhead a tiny suite may not need.
- **A poorly scoped page object grows** until it holds every locator on the screen.
- **Methods like `login()` make UI setup the easy path**, even where a direct data seed would be faster and less flaky.
- **Does not fix flaky waits or timing** on its own — it still needs a solid waiting strategy underneath.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You are automating browser or app UI tests** and the same screen is exercised by many test cases.
- **You want to isolate test logic** from DOM structure so UI refactors do not ripple through the suite.
- **Several suites** — smoke, regression, end-to-end — need to drive the same flows and should share one interaction layer.

### Avoid when
<!--meta polarity=avoid-->

- **One-off or rarely changing UI**; the wrapping overhead outweighs the benefit.
- **State can be set** up faster through an API or a data seed than by driving the UI to get there.
- **You are testing at the component or unit level**, where a lighter, in-process test harness suffices.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One login page object for a 60-test suite** — Sixty UI tests each type into the field with id email. Put that selector in a LoginPage with a login(email, password) method, and have every test call it. When a designer renames the field to user-email, you make one edit and all 60 tests pass again. Without the object, all 60 fail for a reason unrelated to what they test.

  ```typescript
  class LoginPage {
    constructor(private page: Page) {}
    async login(email: string, password: string) {
      // the one place these selectors live
      await this.page.locator('#user-email').fill(email);
      await this.page.locator('#password').fill(password);
      await this.page.locator('#submit').click();
    }
  }

  // in a test: the action is one line, the assertion stays in the test
  await new LoginPage(page).login('a@example.com', 'secret');
  expect(await new DashboardPage(page).greeting()).toContain('Welcome');
  ```

- **A component object for a shared date picker** — Your booking, search and checkout screens all embed the same date picker. Give the picker one component object and compose it into each page object that embeds it. A change to the picker's markup is then one edit, not three copies of the same locators drifting apart.

- **Seed the state, drive only the screen under test** — A checkout test needs a logged-in user with items in the cart. Build that state with a [test data builder](test-data-builder.md) and seed it directly, then use CheckoutPage only for the step under test. Setup drops from 8 seconds of UI login to about 0.2 seconds per test (illustrative figures). The Act step stays one line, as [arrange-act-assert](arrange-act-assert.md) asks.

- **Fluent page objects in a typed language** — Each action returns the page object for the screen it should reach: login() returns a DashboardPage. The test reads as a chain of user steps. The compiler rejects a step that makes no sense from the current screen. The mistake then fails at build time instead of halfway through a slow run.

### Bad
<!--meta polarity=bad-->

- **One object for a whole admin screen** — You put every locator on a large admin screen into a single AdminPage. The class keeps growing, and every change to any part of the screen touches the same file. Split it by meaningful part, such as a filter panel and a results table, so each object stays small enough to read.
- **Assertions inside the page object** — Your login() method checks that the welcome banner shows and fails the test if it does not. A test that expects a failed login can no longer reuse it, and the check is hidden from whoever reads the test. Expose state instead, such as a greeting() method, and let the test assert.
- **Logging in through the UI before every test** — Each of 60 tests calls login() first because it is the easy path. At 8 seconds a login, that is 480 seconds of setup per run, against about 12 seconds with the session seeded (illustrative figures). Each extra screen is one more chance to flake. Seed the session directly and keep UI login for tests about logging in.
- **Expecting the page object to cure flaky tests** — You wrap fixed sleeps in page-object methods and expect the flakes to stop. They do not: the layer moves the timing code but does not fix it. Put proper waits underneath, such as auto-waiting locators, so every method inherits them.

## Use cases
<!--meta block=usecases-->

- **Many tests on the same screen** — Your browser tests exercise a login or checkout screen from dozens of cases. One page object holds those selectors, so a renamed field costs you one edit instead of a red suite.
- **Several suites drive the same flows** — Your smoke, regression and end-to-end suites all log in and place orders. Give them one shared interaction layer, so each flow is written once and a UI change is fixed once for every suite.
- **Frequent markup refactors ahead** — Your front end is being reworked and the page structure will keep changing. A page object is a [facade](../gof/structural/facade.md) over one screen's selectors and waits. A refactor that moves markup but keeps the user's steps changes only the page objects, and the tests stay as they are.
- **People outside the automation team write tests** — Testers or developers who do not know the page markup need to add UI tests. Methods named for user actions, such as log in or submit order, let them write a test without reading a selector. This works on any screen whose page object already exposes those methods.
- **Widgets reused across many screens** — A nav bar, a modal or a date picker appears on most of your screens. A component object for each widget, composed into every page object that embeds it, keeps its locators in one place.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a page object over a login form"
class LoginPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto("/login");
  }

  // valid credentials: the browser lands on the dashboard
  async login(email: string, password: string): Promise<DashboardPage> {
    await this.submit(email, password);
    return new DashboardPage(this.page);
  }

  // rejected credentials: the browser stays here, showing the error
  async loginExpectingError(email: string, password: string): Promise<LoginPage> {
    await this.submit(email, password);
    return this;
  }

  error() {
    return this.page.locator("[data-testid=login-error]");
  }

  private async submit(email: string, password: string): Promise<void> {
    await this.page.locator("[data-testid=email]").fill(email);
    await this.page.locator("[data-testid=password]").fill(password);
    await this.page.locator("[data-testid=submit]").click(); // click auto-waits
  }
}

class DashboardPage {
  constructor(private readonly page: Page) {}

  welcomeBanner() {
    return this.page.locator("[data-testid=welcome-banner]");
  }
}

// Test reads as user intent, never touches a selector directly
const login = new LoginPage(page);
await login.goto();
const dashboard = await login.login("a@b.com", "secret");
await expect(dashboard.welcomeBanner()).toBeVisible();
```

## In the wild
<!--meta block=wild-->

- **Selenium PageFactory** — Java only, listed as legacy in Selenium's docs. Fields with \`@FindBy\` become lazy proxies, and \`AjaxElementLocatorFactory\` retries each lookup until a timeout. {#wild-selenium-pagefactory}
- **Playwright** — Page Object Models guide in its current docs; page classes wrap auto-waiting \`Locator\`s in named actions, and test fixtures can inject them. {#wild-playwright}
- **WebdriverIO** — Page object guide in its docs, needing no extra package. Element getters re-run \`$()\` on each access, and a base \`Page\` class holds \`open()\`. {#wild-webdriverio}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Waiting strategy** — Auto-waiting with a configurable timeout, or explicit waits for a condition. Avoid fixed sleeps, a common cause of flake.
- **Locator strategy** — Role and label locators, stable test-ids, or CSS and XPath selectors. Playwright recommends role locators first, and test-ids where role or text cannot find the element. CSS or XPath tied to layout breaks when the markup is restructured, even though behavior is unchanged.
- **Retries** — How many times a failed test is re-run before it is reported as a failure. Start at zero, which is Playwright's default. Add a small count in continuous integration (CI) only, and record each pass on a retry as flaky.
- **Parallelism** — The number of parallel browser instances or workers. More workers shorten the run but use more resources. Raise the number only while tests share no data.

### Signals to watch
<!--meta polarity=signal-->

- **Flaky-test rate** — Tests that pass and fail without any code change — a core health metric of a UI suite.
- **Suite duration** — Wall-clock time for the UI suite; UI tests are the slowest tier and this is what caps how often they run.
- **Retry rate** — How often a test only passes on a retry — a leading indicator of flake even while the suite stays green.

### Failure modes under load
<!--meta polarity=failure-->

- **Flaky waits** — Timing assumptions that hold locally fail intermittently on a slower or loaded CI runner.
- **Brittle locators** — A markup or class change breaks locators across the suite even though the user-visible behavior did not change.
- **Oversized page object** — One class collects every locator on the screen and becomes hard to maintain.

### Readiness checklist
<!--meta polarity=check-->

- Locators target roles, labels or stable test-ids, not CSS or XPath tied to layout.
- Waits are explicit or auto-waiting conditions, never fixed sleeps.
- Test state is seeded through an API or fixtures where possible, not driven through the UI.
- Flaky tests are quarantined and tracked, not left to pass on silent retries.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Testing](../../themes/testing.md) — Wrap a screen's selectors in intention-revealing methods the tests call. {#fluency-testing}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Test Data Builder](./test-data-builder.md) — Build data, drive the page object
- [Arrange-Act-Assert](./arrange-act-assert.md) — Its methods keep the Act step one line
- [Lazy Initialization](../gof/extra/lazy-initialization.md) — Page Factory resolves locators lazily

**Specializes**

- [Facade](../gof/structural/facade.md) — A facade over one screen's selectors and waits

<!-- relationships:end -->
