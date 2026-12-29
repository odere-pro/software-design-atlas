---
title: Golden Master
description: Compares fresh output against a saved known-good snapshot
area: testing
owner: Oleksandr Derechei
tags: [testing, maintainability, testability]
status: stable
aliases: [characterization test, snapshot test, approval test, golden file test, baseline test]
solves: [i have to refactor this code but there are no tests and nobody understands what it does, the output is a four thousand line blob and i am not writing an assertion for every field, "i just want to prove nothing changed after this rewrite, not check any one behavior", i changed one small thing and i am terrified something unrelated silently broke, nobody left on the team knows what this function is supposed to return]
asks: [How do I pin down what a legacy module outputs today before I start changing it?, What is the kind of test called that saves the current output to a file and diffs later runs?, How can I check that my program still gives the same result as it did yesterday?, Our untested invoice renderer needs a rewrite; how do we diff its output over recorded inputs and scrub timestamps?]
---

# Golden Master

Freezes the system's current output as a trusted snapshot, then fails as soon as a later run produces anything different. It shows whether the output changed, and nobody has to specify what "correct" means.

## What it is
<!--meta block=description-->

A golden master test runs a system over a broad set of real inputs and pins today's output as a trusted file. It suits untested code, output too large to assert field by field, or behaviour nobody can call correct. It costs a human review of every difference. Michael Feathers' Working Effectively with Legacy Code (2004) calls it characterization testing.

## Explained
<!--meta block=explain-->

The test saves today's output as the approved copy, and every later run compares its fresh output with that copy. A match passes silently. Any difference, even one character, fails the test, and a person then decides whether it is a regression or an intended change. Choose it over hand-written assertions when you cannot yet say what correct looks like. You can pin down what the code does now before you touch it.

- **Changed is not wrong.** A failure says something changed; a person reads every difference.
- **Unstable output.** Timestamps, random ids or unstable ordering fail for no reason; strip or fix them before comparing.
- **Bulk approval.** Approving many differences at once can accept a real bug; approve in small steps and read each diff.
- **Pinned bugs.** It records current behaviour, bugs included; add direct assertions for the rules you know are right.

**Example.** A legacy invoice renderer has no tests. You run it over 500 real orders and save 500 outputs of about 4 KB, 2 megabytes in all. Every file differs on the print-time line, so you replace that line with a fixed value before saving. You then change the tax rounding rule on purpose, and 37 of the 500 invoices differ, 7.4 percent. You read all 37 diffs, check each new amount against the new rule, and approve the new copy. The saved copy also pins every other behaviour, wrong ones included. So you add direct tests for the rules you know, such as tax on a 100.00 order being 8.25.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one run end in a pass, a fail or a new approved master? Fresh output is scrubbed, then diffed against the saved golden file; a match passes. A difference fails the test, and a person then approves the new output or fixes the regression."
flowchart LR
    In["Real inputs"] -->|"feed"| Sys["System under test"]
    Sys -->|"produces"| Out["Fresh output"]
    Out -->|"raw"| Scrub["Scrub timestamps, ids"]
    Scrub -->|"candidate"| Cmp{"Diff against golden"}
    Gold["Saved golden file"] -->|"baseline"| Cmp
    Cmp -->|"match"| Pass["Test passes"]
    Cmp -->|"differs"| Fail["Test fails: a person reviews the diff"]
    Fail -->|"approve: new master"| Gold
    Fail -->|"regression"| Fix["Fix the code"]
```

## Variations
<!--meta block=variations-->

- **Approval Testing** — Tool-backed form (ApprovalTests, Approvals) that shows a diff. You approve a new golden file with one command instead of hand-editing it.
- **Snapshot testing** — Applied to a single function or component's return value, checked into the repo beside the test. It is the common form in frameworks like Jest.
- **Visual / pixel-diff regression** — The golden master is a rendered screenshot. Fresh renders are compared pixel by pixel (Percy, Chromatic) instead of byte by byte.
- **Golden file testing** — Common in command-line interfaces (CLIs) and compilers: an input fixture is paired with an expected-output file on disk. The test diffs real stdout or generated files against that file.
- **Scrubbed / normalized master** — Timestamps, random IDs, and ordering are stripped or replaced with placeholders before comparing, so nondeterminism does not cause false failures.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Builds a safety net fast**, without first having to understand the code being pinned.
- **Catches any change in output** for the inputs it was run over, including ones nobody thought to assert on.
- **Cheap to write for large output**, since one saved file pins thousands of lines nobody would assert by hand.
- **A common first move before refactoring legacy code** with thin coverage, if the output can be made deterministic.

### Cons
<!--meta polarity=con-->

- **A failing test says something changed**, not whether it is a bug — every diff needs a human to interpret.
- **Nondeterministic output causes false failures** unless scrubbed first (timestamps, random IDs, ordering). Environment differences such as locale or line endings also break it across machines; pin them in continuous integration (CI).
- **Approving a new golden** file can accept a real regression if done carelessly or in bulk.
- **Encodes current behavior**, not intended behavior — it proves nothing about whether the master was ever correct.
- **Every intended change can produce many diffs**, so review fatigue grows with master size; keep masters small and split by area.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You are about to refactor code** with little or no test coverage and need a safety net first.
- **The output is too large, complex**, or opaque to assert on piece by piece.
- **You need to show** that output is unchanged across a change, for a broad sample of inputs.

### Avoid when
<!--meta polarity=avoid-->

- **You are writing new code** where the correct behavior is already known — assert it directly instead.
- **The output is inherently nondeterministic** and hard to normalize before comparing.
- **A small, targeted example-based** test would be just as fast to write and far clearer to read, like [Arrange-Act-Assert](./arrange-act-assert.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Pin a legacy renderer before you refactor it.** — An invoice renderer has no tests. You run it over 500 real orders and save each output as the master. The refactor leaves all 500 unchanged. Later you change the tax rounding rule on purpose, and 37 invoices differ by one cent. You read all 37 diffs, check them against the new rule and approve. The other 463 outputs stay unchanged.

- **Scrub unstable fields before you save the master.** — Replace timestamps and random ids with fixed placeholders. Do it when you save the master and before every compare. Without the scrub, every run fails on the print-time line, and the team learns to ignore red tests.

  ```typescript
  function scrub(output: string): string {
    return output
      .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<TIMESTAMP>")
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<ID>");
  }

  const fresh = scrub(render(order));
  expect(fresh).toEqual(readFileSync(masterPath, "utf8"));
  ```

- **Pin each capability before you replace it piece by piece.** — Record the legacy output for a broad set of inputs. Do it before you route a capability to new code. Run the new code over the same inputs and diff. A clean diff is cutover evidence for those inputs; ones you never recorded stay untested.

- **Back the master with direct tests for the rules you know.** — The master records current behaviour, bugs included. Add a plain assertion for each rule you are sure of, such as the tax on a 100.00 order. A later diff that breaks that rule then fails a named test, so updating the master alone cannot pass it off as an intended change.

### Bad
<!--meta polarity=bad-->

- **Approving a large diff in one step.** — A change touches hundreds of master files, and you accept them all with one update command. A real regression hides among the intended changes and becomes the new approved copy. Approve in small steps and read each diff.
- **Using a master for new code whose correct output you already know.** — The master saves whatever the code does today. A bug you wrote this morning becomes the approved answer. A direct assertion states the rule and fails when the code breaks it. It is also shorter to read.
- **Comparing output across machines with nothing pinned.** — The master was saved on a laptop with one locale and one line-ending style. The CI server uses another, so every file differs and the test fails on every run. Pin locale and line endings in CI, or the failures stop carrying any signal.
- **Keeping one master for the whole system.** — Every intended change now produces a wall of diffs in one file. Review fatigue sets in, and reviewers stop reading before the real regression. Split masters by area so each change touches a few small files.

## Use cases
<!--meta block=usecases-->

- **Refactoring code with thin coverage.** — You need a safety net before you change code nobody fully understands. If you can make the output deterministic, a master over real inputs gives you one quickly, without first writing out what correct means.
- **A command-line tool or compiler.** — Pair each input fixture with an expected-output file on disk. The test diffs real stdout or generated files against it, so any change in output shows up as a readable diff.
- **A report or document generator.** — The output runs to pages per input, too large to assert field by field. A master catches a change in any line, including lines nobody thought to check.
- **Rendered screens and UI components.** — Save a screenshot of each component as the master and compare fresh renders pixel by pixel. A person then signs off on every visual change before it merges.
- **Replacing a legacy system one capability at a time.** — Record the legacy output before each capability moves. A clean diff shows the new code matches the old, bugs included, over the inputs you recorded. You can then remove the old path for those cases.
- **Proving output unchanged across an upgrade.** — A dependency or runtime upgrade should change nothing a user sees. Run a broad sample of inputs before and after, and the diff shows exactly where behaviour moved.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal golden-master assertion"
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "fs";

function assertGoldenMaster(name: string, actual: string): void {
  const path = `./__golden__/${name}.snap`;
  const received = `./__golden__/${name}.received`; // keep out of version control
  const writeMaster = !existsSync(path) || process.env.UPDATE_GOLDEN;
  rmSync(received, { force: true }); // left by an earlier failed run

  if (writeMaster && process.env.CI) {
    throw new Error(`CI must not write golden master "${name}"; approve it locally and commit it.`);
  }
  if (writeMaster) {
    mkdirSync("./__golden__", { recursive: true });
    writeFileSync(path, actual); // first run locally, or an explicit approval
    return;
  }

  const expected = readFileSync(path, "utf8");
  if (actual !== expected) {
    writeFileSync(received, actual);
    throw new Error(
      `Golden master mismatch for "${name}". Compare ${path} with ${received}.\n` +
      `If every difference is intended, re-run with UPDATE_GOLDEN=1 to approve.`,
    );
  }
}

test("invoice renderer output", () => {
  const invoice = scrub(renderInvoice(sampleOrder)); // fixed text for print time and ids
  assertGoldenMaster("invoice-basic", invoice);
});
```

## In the wild
<!--meta block=wild-->

- **Jest snapshot testing** — Since Jest 14 (2016). Saves output to a \`.snap\` file and fails later runs on any diff; \`--updateSnapshot\` approves the change. {#wild-jest-snapshots}
- **ApprovalTests** — Active, for Java, C#, Python and more; on mismatch it opens a diff tool, and you approve by promoting the received file. {#wild-approvaltests}
- **insta** — Active Rust snapshot library; \`cargo insta review\` walks each changed snapshot for accept or reject, and snapshots can sit inline in source. {#wild-insta}
- **Chromatic** — Active Storybook service; pixel-diffs each story against its branch baseline and needs human sign-off on every visual change. {#wild-chromatic}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Scrubbers and normalizers** — Rules that strip or replace timestamps, random IDs and unstable ordering before the diff. Only meaningful changes then fail the test.
- **Approval mechanism** — The explicit step that approves new output as the master: an update flag or an interactive accept/reject prompt. Keep it separate from a normal run.
- **Continuous integration (CI) write policy** — Whether a run in CI can write a missing master or must fail, as with Jest \`--ci\`. If CI writes the master, a forgotten snapshot passes silently.
- **Input breadth** — The set of inputs the master is run against. Wider coverage catches more, but every input is another file to review and keep current. Chromatic TurboSnap re-checks only stories the git diff touches.

### Signals to watch
<!--meta polarity=signal-->

- **Snapshot churn** — How many master files a single change rewrites. A large bulk update can hide a real regression, which then becomes part of the master.
- **Obsolete master count** — Master files no longer referenced by any test — they accumulate and suggest coverage that no longer exists, so delete them.
- **False-failure rate** — Tests failing on nondeterministic diffs rather than real behavior change — the signal that scrubbing is incomplete.

### Failure modes under load
<!--meta polarity=failure-->

- **Nondeterminism** — Unscrubbed fields make the test fail on every run for reasons unrelated to the code; see the scrubbers knob.
- **Bulk approval** — Accepting every diff at once to make the suite pass can put a real regression into the new master.
- **Unreviewably large masters** — A master too big to read gets approved without real inspection, so it verifies nothing.

### Readiness checklist
<!--meta polarity=check-->

- Nondeterministic fields are scrubbed or matched loosely before comparison.
- CI fails on a missing or changed master rather than silently writing one.
- New and changed masters are reviewed as a diff in code review, not bulk-accepted.
- Master files are committed to version control alongside the code they characterize.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Continuous Validation](../../themes/continuous-validation.md) — Catch output that changed when nothing should have {#fluency-continuous-validation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Strangler Fig](../distributed/coordination/strangler-fig.md) — Pins legacy output before each capability is replaced
- [Fake Object](./fake-object.md) — Fakes pin clocks and ids so diffs stay meaningful

**Alternative to**

- [Arrange-Act-Assert](./arrange-act-assert.md) — Snapshot the whole output vs. assert specifics

**Prevents**

- [Lava Flow](../../hazards/lava-flow.md) — Records what the system does today, so old code can be removed and a change in output is caught
- [God Object](../../hazards/god-object.md) — Pin a god object's behavior before each extraction, so a move that changes it shows up.

<!-- relationships:end -->
