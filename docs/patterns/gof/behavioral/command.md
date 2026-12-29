---
title: Command
description: Turns a request into a standalone object
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, state-management, encapsulation]
status: stable
aliases: [Action, Transaction, Command pattern, Request object, Command object, Job]
solves: [users keep asking for undo and my code mutates everything in place, "every button hardcodes the one object it calls, so I cannot reuse it", I want to run this operation later on a worker but it is just a method call, I have no way to log or replay what the user actually did, "the same action lives in a menu, a toolbar, and a shortcut and I wrote it three times"]
asks: [How do I store each edit in a text editor as an object so that I can reverse it later?, Which object-oriented design wraps an operation and its arguments behind a single execute method?, How can I save what a button does as a thing I can run later or take back?, "How do I decouple an invoker from its receiver so that operations can be serialized, scheduled, retried and reversed?"]
---

# Command

Packages a request (the action, its target and its arguments) into a standalone object. You can pass it around, queue, log, undo and replay it after its caller has finished.

## What it is
<!--meta block=description-->

A command turns a request into an object. A small interface, usually one `execute()`, wraps each operation with its receiver (the object that does the work) and arguments. An invoker (the caller that triggers it) never needs to know what it does. Because the call is now data, you can queue, schedule, retry, serialize, log, replay or undo it. A plain method call is gone once it is made.

## Explained
<!--meta block=explain-->

A command wraps one operation as an object that holds the receiver, the arguments and an `execute()` method. Whoever holds the object can run it later or on another thread, and the invoker never learns what the operation is. To run it on another machine, send its name and arguments as data and look up the receiver there. Choose it over passing a plain function when the operation must outlive the moment of its call, for example to undo or replay it. If you need none of that, a function does the same work with no extra type.

- **Class volume.** One class per action inflates the type count, so let simple actions share one class that takes a parameter.
- **Lost context.** The code that queued a command is not on the stack when it runs, so store who asked and when inside it.
- **Stale undo.** Saved undo state goes stale when the receiver changes, so test every command by running it, then its undo.

**Example.** A text editor records each edit as a command. You type "hello " (6 characters) and "world" (5), so the history holds two commands and the text is 11 characters long. Undo pops the last command, which removes 5 characters and leaves "hello ". Later a developer adds a cursor position to the document. Undo still restores the text but leaves the cursor at position 11, past the end of a 6-character text. Nothing fails until a user types. A test that runs the command, then its undo, and compares the whole document before and after catches it. The cost is that each of your edit kinds needs its own class and its own undo.

## How it works
<!--meta block=structure-->

```mermaid caption="Who knows whom when an operation runs? The client builds a concrete command bound to a receiver and hands it to the invoker. The invoker calls execute, the command calls the receiver — invoker and receiver stay decoupled."
flowchart LR
    Client["Client"] -->|builds and binds| Cmd["Command"]
    Client -->|configures| Invoker["Invoker"]
    Invoker -->|execute| Cmd
    Cmd -->|action| Receiver["Receiver"]
```

## Variations
<!--meta block=variations-->

- **Macro command** — A composite command that holds a list of commands and runs them in order behind a single trigger. Its undo runs them in reverse, and a failure part-way leaves the earlier steps applied unless you roll them back.
- **Undoable command** — Each command carries an `undo()` that reverses `execute()`; a [Memento](./memento.md) can capture the pre-state when reversal is not a simple inverse.
- **Queued / deferred command** — Commands are pushed onto a queue and run later. This allows scheduling, [throttling](../../distributed/resilience/rate-limiter.md), retries, or handing work to a background worker.
- **Routed command** — A command bus looks up the one handler registered for the command's type and hands the command to it. CQRS (Command Query Responsibility Segregation) designs often use one. Middleware such as logging or validation can wrap that dispatch as a [Chain of Responsibility](./chain-of-responsibility.md).

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The thing that triggers an action** and the thing that performs it never know about each other.
- **Each request becomes an object**, so you can queue it, log it, schedule it, or send its data over a network.
- **Undo, redo and replay** become possible, because executed commands are kept in a history you can reverse or run again.
- **Add a new operation as a new class**; the code that triggers it stays untouched.

### Cons
<!--meta polarity=con-->

- **One class per action** adds many small types.
- **The command layer hides the real control flow**, which makes debugging harder.
- **Supporting undo** forces each command to save or rebuild state, which is not always cheap. An effect that leaves the process (a sent email, a captured payment) cannot be undone by restoring state. Give it a compensating action or do not offer undo.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You want to hand an object** the action it should run — a menu item, button, or toolbar entry.
- **You need to queue, schedule, log, or run** operations on a remote machine.
- **You need undo/redo**, or to replay a recorded sequence of operations in order.

### Avoid when
<!--meta polarity=avoid-->

- **The action is a single call** you never store, defer, or reverse.
- **Your language has first-class functions** and you need none of the queuing, logging, or undo.
- **Choosing between algorithms** — You are picking one of several interchangeable algorithms for a job, and nothing needs the pick recorded or reversed. Use [Strategy](./strategy.md) instead.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Editor undo with a round-trip test** — Record each edit as a command with execute() and undo(), and push it onto a history. Undo pops the last command and reverses it. Test every command by running it, then its undo, and comparing the whole document. That test catches a stale undo when a new field, such as a cursor position, joins the document.

  ```typescript
  interface Command { execute(): void; undo(): void }
  class Insert implements Command {
    constructor(private doc: { text: string }, private s: string) {}
    execute() { this.doc.text += this.s }
    undo() { const t = this.doc.text; this.doc.text = t.slice(0, t.length - this.s.length) }
  }
  const history: Command[] = []
  function run(c: Command) { c.execute(); history.push(c) }
  function undoLast() { history.pop()?.undo() }

  const doc = { text: "hello " }, before = JSON.stringify(doc)
  run(new Insert(doc, "world")); undoLast()
  if (JSON.stringify(doc) !== before) throw new Error("undo did not restore the document")
  ```

- **One action shared by button, menu and shortcut** — Build one action object with an enabled flag the controls watch. Hand it to the toolbar button, the menu item and the key binding. When you disable it, all three controls show as disabled together. The triggers never learn what the action does, so you add an action without touching them.

- **Queued job that carries its own context** — Push commands onto a queue for a background worker to run later, with retries. Store who asked and when inside each command. The code that queued it is gone from the stack when it runs. Without that record, a failed job is hard to trace to its request.

- **Macro command that rolls back on failure** — Group several commands behind one trigger and run them in order. Undo runs them in reverse. When step three of five fails, undo the two steps already applied, or the user is left with half a change. This works only if every step has an undo; a step that sent an email needs a compensating action.

### Bad
<!--meta polarity=bad-->

- **A class for a call you never store** — A one-off call that is never queued, logged or reversed gets its own command class. That adds a type and a layer of indirection for nothing. In a language with first-class functions, pass a function instead. The extra layer also hides the real control flow when you debug.
- **Undoing a sent email by restoring state** — An undo() that restores saved state cannot recall a sent email or a captured payment. The effect has left the process. Give such a command a compensating action, such as a refund, or do not offer undo for it at all.
- **Recording a choice nobody replays** — Each of several interchangeable algorithms is wrapped as a command, but nothing queues, logs or reverses the pick. The history has no reader. Strategy also needs one type per algorithm, so the extra cost here is only the invoker and the history. Use Strategy and swap the algorithm behind one interface.
- **Undo state that drifts from the receiver** — An undo() saves only the text. It still runs after a developer adds a cursor to the document. Undo then leaves the cursor past the end of the shorter text. Nothing fails until a user types. Without a run-then-undo test, that bug ships.

## Use cases
<!--meta block=usecases-->

- **Menus, buttons and toolbars** — You want each control to hold the action it triggers, with no knowledge of what the action does. New actions arrive as new classes, and the control code stays unchanged.
- **Work handed to a thread pool** — You submit units of work to an executor that queues them and runs them on pooled threads. Each unit is an object, so the pool can hold it, run it later and report its result.
- **Undo, redo and replay** — Your users expect undo and redo, or you need to replay a recorded sequence of operations in order. Each operation is data, so a history can log it and run it again. Stepping back also needs an undo() and saved state in each command, which is not always cheap.
- **Requests sent to another machine** — You must run an operation on a remote process. Send the command's name and arguments as data. A reference to the receiver cannot cross the network, so the remote side looks up its own receiver and runs the command there.
- **A command bus that routes to handlers** — You send each request to the one handler registered for its type, as in a CQRS design. The sender stays free of any reference to the handler.
- **Scheduled and throttled background jobs** — You need to delay work, cap how fast it runs, or retry it after a failure. A queue of commands gives a worker something it can hold, reorder and run again.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — editor commands that carry their own undo"
interface Command { execute(): void; undo(): void }
class TextDocument {
  private text = "";
  append(chunk: string): void { this.text += chunk; }
  removeLast(count: number): void { this.text = this.text.slice(0, this.text.length - count); }
  toString(): string { return this.text; }
}
class TypeText implements Command {
  constructor(private readonly doc: TextDocument, private readonly chunk: string) {}
  execute(): void { this.doc.append(this.chunk); }
  undo(): void { this.doc.removeLast(this.chunk.length); }  // reverse exactly what we did
}

class Editor {                          // the invoker
  private readonly history: Command[] = [];
  run(cmd: Command): void {
    cmd.execute();
    this.history.push(cmd);             // remember it so we can undo
  }
  undoLast(): void { this.history.pop()?.undo(); }
}
const doc = new TextDocument();
const editor = new Editor();
editor.run(new TypeText(doc, "hello "));
editor.run(new TypeText(doc, "world"));
editor.undoLast();                      // doc is back to "hello "
```

## In the wild
<!--meta block=wild-->

- **java.lang.Runnable and java.util.concurrent.Callable** — Callable since Java 5 (2004); an ExecutorService queues these work objects and runs them on pooled threads. {#wild-java-concurrent}
- **Visual Studio Code commands API** — current; one registered command id runs from the Command Palette, menus and keybindings alike. {#wild-vscode-commands}
- **Qt undo framework** — current in Qt 6; a QUndoStack holds QUndoCommand objects. Pushing one runs its redo(), and stepping back calls its undo(). {#wild-qt-undo}
- **Axon Framework** — version 5 current; its CommandGateway sends each command to the one handler registered for its type. {#wild-axon}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **History depth** — For undo/redo, how many executed commands the invoker keeps. An unbounded history grows memory for the length of the session; a capped stack drops the oldest reversible steps. Size the cap from the longest undo run a user expects times the bytes one command retains.
- **Serialization boundary** — When commands are queued, persisted, or shipped over a wire they must serialize to data. A command that captures a live receiver reference or a closure will not serialize. Carry plain data such as ids and look the receiver up when the command runs. Add a version field so commands queued before a deploy still load after it.
- **Retry limit and backoff** — How many attempts a failed queued command gets, and the delay between them, before it is parked. Without a cap a command that always fails loops forever.

### Signals to watch
<!--meta polarity=signal-->

- **Command queue depth** — For deferred or queued commands, the number waiting to run. A rising backlog means arrivals exceed the drain rate, because producers sped up or workers slowed or stalled on one failing command; check both rates.
- **Redelivery count** — How many times the same command id has run. Above one means a retry or redelivery; on a non-idempotent command that is a double effect.
- **Retained history size** — Commands and bytes the invoker keeps for undo. A count that climbs with no plateau means nothing trims it.

### Failure modes under load
<!--meta polarity=failure-->

- **Unbounded undo history** — The invoker never trims executed commands, and retained state (including the pre-state saved for undo) grows without limit.
- **Non-idempotent replay** — A queued or retried command that is not idempotent can apply its effect twice. This happens when the queue redelivers it or a retry follows a partial success.

### Readiness checklist
<!--meta polarity=check-->

- Undo or command history is bounded or trimmed so it cannot grow for the life of the session.
- Commands that may be retried or redelivered are idempotent, or carry a dedup key.
- Commands that cross a queue or wire serialize cleanly, without live object references.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Event Modeling](../../../themes/event-modeling.md) — The user's intent, as its own object {#fluency-event-modeling}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Memento](./memento.md) — Command does; Memento captures state to undo
- [Chain of Responsibility](./chain-of-responsibility.md) — Commands flow along a handler chain
- [Flux](../../frontend/flux.md) — Flux actions are requests as plain data that a dispatcher sends to stores; they have no execute()
- [Mediator](./mediator.md) — Request objects give a dispatcher something uniform to route
- [Rate Limiter](../../distributed/resilience/rate-limiter.md) — Throttle queued commands to cap how fast they run

**Enables**

- [Active Object](../../concurrency/active-object.md) — Request objects a worker thread can queue and run

**Often confused with**

- [Strategy](./strategy.md) — Reify an operation so it can be deferred, queued or undone vs. swap one algorithm behind a call
- [Object Behavior](../../../themes/object-behavior.md) — The theme covers Memento, which only saves state; a command is the operation, and its undo() may restore that state

<!-- relationships:end -->
