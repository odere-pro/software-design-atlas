---
title: Memento
description: Captures and restores an object's internal state
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, state-management, encapsulation]
status: stable
aliases: [Token, Snapshot, Checkpoint, Undo snapshot]
solves: [I added a getter for every private field just so the save code could read them out, my undo tries to reverse each edit step by step and keeps getting it wrong, a multi-step update failed halfway and left the object in a half-changed state, the save code can now mutate internals that were supposed to be private, I need to snapshot an object before a risky change and roll it back if that fails]
asks: [How do I add an undo button to my editor without exposing the document's private fields?, Which design pattern saves a sealed copy of an object that only the object itself can open?, How do I let people go back to how their drawing looked before the last change?, How should a history stack hold opaque state copies so encapsulation survives and the restore is exact?]
---

# Memento

Captures a snapshot of an object's private state and stores it. You can then roll the object back to that exact point later, without exposing how it works inside.

## What it is
<!--meta block=description-->

You want undo or rollback for an object, but reading its state out would mean opening its private fields to everyone. A memento is a sealed snapshot that only the object itself can read. The object creates it and restores itself from it. A caretaker keeps the snapshots and hands them back without looking inside.

## Explained
<!--meta block=explain-->

The object itself creates each snapshot and later restores from it, while whatever stores the snapshots only holds and returns them, never reading inside. That gives you undo or rollback without making the object's fields public. Choose it over recording and reversing each change when the state is private and the restore must be exact. Where changes are small and frequent, recording only what changed costs less memory, at the price of a harder restore.

- **Memory.** Each snapshot is a full copy, so cost is object size times history depth. Drop old ones, for example keep only the last 50.
- **Shallow copies.** Copying only the top level shares inner objects with live state, so later edits leak into old snapshots. Copy inner objects too.
- **Limited reach.** A restore does not undo effects outside the object; undo those separately.

**Example.** A drawing holds 2,000 shapes at about 1 KB each, so 2 megabytes (MB), and takes a snapshot before every edit. Keeping 50 full copies costs 100 MB, so the history drops its oldest snapshot beyond 50. To save memory, your code then copies only the list of shapes, not the shapes inside it. You move shape 7 and undo, and the shape stays moved, because the snapshot and the live drawing share the same shape object. A test that moves a shape after the snapshot, restores, and checks the old position catches the bug.

## How it works
<!--meta block=structure-->

```mermaid caption="Who reads the snapshot and who only holds it? The originator alone writes and reads the memento, while the caretaker stores it, returns it on undo or drops it."
sequenceDiagram
    autonumber
    participant O as Originator
    participant C as Caretaker
    participant M as Memento
    O->>M: save, capture private state
    O-->>C: hand off memento to hold
    Note over C: caretaker stores it, never inspects
    alt undo requested
        C-->>O: return memento
        O->>M: read saved state
        O->>O: roll state back
    else discarded
        C->>C: drop memento, no restore
    end
```

## Variations
<!--meta block=variations-->

- **Opaque or transparent state** — A true black-box memento exposes nothing to the caretaker. A looser transparent variant uses public fields for convenience and trusts callers not to abuse them.
- **Full or incremental snapshots** — Store the entire state each time, or record only the delta from the previous memento. Incremental mementos save memory for large objects, but a restore must replay the deltas.
- **Serialized / persistent mementos** — Marshal the snapshot to JSON, a blob, or disk so state survives a restart. The same shape underlies document autosave and crash recovery.
- **[Immutable snapshots](../../functional/immutability.md)** — Make the originator's state immutable and a memento becomes a mere reference to a shared version. Nothing is copied at snapshot time, and undo is a pointer swap. Each edit builds a new version that shares the unchanged parts, so you hold a version reference rather than a memento.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **It saves and restores an object's state** without exposing its internals.
- **It keeps the undo history out of the object**: how many snapshots to keep, in what order, and when to undo. The object needs only a save and a restore method.
- **Whatever holds the history** does so without knowing what is inside each snapshot.
- **Deep-copied full snapshots are self-contained**, so they are easy to stack, serialize or send elsewhere.

### Cons
<!--meta polarity=con-->

- **Taking a full snapshot of a large object** costs time and memory.
- **Something has to decide** when to drop old snapshots, or the history grows without bound.
- **Deep-copying mutable state** is easy to get subtly wrong — shared references leak between snapshots.
- **In languages with no way to let one class read another's private fields (a "friend")**, it is hard to keep a snapshot's contents private. Give the caretaker a type with no readable fields. Where the language cannot enforce that, privacy rests on convention.
- **A snapshot holds only the object's own state.** A collaborator it mutated, a file it wrote or a request it sent stays changed after the restore. A handle it held must be re-acquired. Undo those effects separately, by recording and reversing each one ([Command](./command.md)).

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need undo/redo**, checkpoints, or a way to roll back to a known-good state.
- **Capturing that state directly** would force you to expose fields that should stay private.
- **Something other than the object itself** should own and order the snapshots.

### Avoid when
<!--meta polarity=avoid-->

- **The state is trivial or already public** — a plain copy is simpler.
- **Snapshots would be big or frequent** enough to exceed your memory budget. Record and reverse each change instead (Command), or store deltas (the incremental variation).
- **The state is already immutable**, so just keeping a reference to the old value is enough.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Undo in a drawing editor with a capped history** — A drawing holds 2,000 shapes, about 2 MB, and saves a snapshot before every edit. The history keeps only the last 50, so it holds at most 100 MB. Each snapshot copies the shapes themselves, not just the list, so a later move never leaks into an old snapshot. The history stack only pushes and pops; it never reads inside a snapshot.

  ```typescript
  const history: Snapshot[] = [];

  function beforeEdit(d: Drawing) {
    history.push(d.save());           // deep copy of every shape
    if (history.length > 50) history.shift(); // cap: 50 x 2 MB
  }

  function undo(d: Drawing) {
    const s = history.pop();
    if (s) d.restore(s);              // caretaker never reads s
  }
  ```

- **A checkpoint before a risky bulk change** — Your settings object keeps its fields private, and a bulk import rewrites dozens of them. Take a snapshot first. If the import fails halfway, restore it in one step. Only the object's own fields come back; undo anything the import wrote elsewhere separately.

- **Command runs the edit, the snapshot undoes it** — Each [command](command.md) takes a snapshot of its target before it runs and keeps it. Undo restores that snapshot instead of working out the inverse of the edit. You spend memory to get an exact restore, which pays off when an edit is hard to reverse by hand.

- **Snapshots that shorten an event replay** — An [event-sourced](../../architecture/event-sourcing.md) record rebuilds its state by replaying every event since the start. Save a snapshot now and then, and a rebuild starts from the latest snapshot instead. Rebuild time then depends on the events since that snapshot, not on the whole history.

### Bad
<!--meta polarity=bad-->

- **Copying the list but not the shapes in it** — Your snapshot copies the list of shapes. It shares each shape object with the live drawing. You move shape 7 and undo, and the shape stays moved, because the move changed the object the snapshot points to as well. Copy the inner objects too. Add a test that edits after a snapshot, restores, and checks the old value.
- **A full snapshot of a large object on every keystroke** — Each snapshot is a full copy. Memory therefore grows with object size times history depth. Snapshot a large document on every keystroke with no cap, and the history grows until memory runs out. Cap the history, store only the change since the last snapshot, or record and reverse each change with [Command](command.md).
- **Expecting a restore to take back a sent request** — A snapshot holds only the object's own state. Restore an order object after it wrote a file and sent a request, and the file and the request stay done. The object now disagrees with the world outside it. Undo those effects separately, by recording and reversing each one.
- **Copying state that is already immutable** — Suppose every edit already builds a new version and leaves the old one intact. A copy then only spends memory. Keep a reference to the old version instead, and undo becomes a pointer swap. See [immutability](../../functional/immutability.md).

## Use cases
<!--meta block=usecases-->

- **Undo and redo in an editor** — A text, drawing or form editor needs to step back through recent edits. Each snapshot restores the exact earlier state, and the history decides how many to keep and when to drop the oldest.
- **Rollback to a known-good state** — A multi-step wizard or a form must back out of a step that fails partway. Take a checkpoint before the step, and on failure restore it rather than repairing the state field by field.
- **Autosave and crash recovery** — A document has to survive a restart or a crash. The object serializes each full snapshot, as JSON or a blob, and the store writes it to disk. The snapshot that drives undo also drives recovery. An incremental snapshot restores only with its predecessors on disk.
- **Saving a screen's state before the system destroys it** — Android asks an activity to write its own state into a Bundle before destroying it. The framework stores the Bundle unread and hands it back when it rebuilds the activity.
- **Reverting a disk or a whole machine** — A snapshot in ZFS (a file system) captures a dataset at one point. A virtual machine snapshot captures a machine. Each can revert to that point exactly.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an editor whose undo history is opaque snapshots"
// The snapshot is an empty token; only the Editor can look up what it holds.
class EditorSnapshot {}

class Editor {
  static #saved = new WeakMap<EditorSnapshot, { content: string; cursor: number }>();   // private to Editor, enforced at runtime
  private content = "";
  private cursor = 0;
  type(text: string): void {
    this.content += text;
    this.cursor = this.content.length;
  }
  save(): EditorSnapshot {
    const snapshot = new EditorSnapshot();
    Editor.#saved.set(snapshot, { content: this.content, cursor: this.cursor });   // capture full state
    return snapshot;
  }
  restore(snapshot: EditorSnapshot): void {
    const state = Editor.#saved.get(snapshot)!;
    this.content = state.content;
    this.cursor = state.cursor;
  }
}

// The history keeps snapshots but never inspects their contents.
const editor = new Editor();
const history: EditorSnapshot[] = [];

editor.type("hello ");
history.push(editor.save());       // checkpoint
editor.type("world");
editor.restore(history.pop()!);    // undo, back to "hello "
```

## In the wild
<!--meta block=wild-->

- **Android saved instance state** — since 1.0 (2008). The activity writes its fields into a `Bundle`. The framework stores it unread and returns it on rebuild. {#wild-android-saved-instance-state}
- **Java Swing StateEdit** — since Java 1.2 (1998); an undoable edit asks a `StateEditable` object to store and later restore its own state. {#wild-swing-state-edit}
- **ZFS snapshots** — since 2005; a read-only, point-in-time image of a dataset that `zfs rollback` restores exactly. {#wild-zfs-snapshots}
- **CRIU (Checkpoint/Restore In Userspace)** — 1.0 in 2013, active. It freezes a Linux process tree, dumps its state to files and restarts it from that dump. {#wild-criu}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **History depth** — How many mementos the caretaker retains. Unbounded history grows memory for the whole session; a ring buffer caps it at the cost of losing the oldest undo steps. An incremental history must merge its oldest delta into the full base snapshot before it drops that delta. Set the depth to the memory budget divided by one measured snapshot's size; for example, 2 MB snapshots and a 100 MB budget allow 50.
- **Full or incremental snapshots** — Pick the form (see Variations). Incremental forms save memory, but a restore must replay the deltas.
- **Snapshot frequency** — How often state is captured: per keystroke, per command, or on a timer. Finer granularity buys more undo resolution and costs more memory and copy time.

### Signals to watch
<!--meta polarity=signal-->

- **History memory footprint** — Total bytes held in retained mementos. The total scales with snapshot size times history depth and is the first thing to watch on large documents.
- **Snapshot latency** — Time to deep-copy or serialize the state. On a large originator a full snapshot per action shows up as input lag.

### Failure modes under load
<!--meta polarity=failure-->

- **Unbounded history** — The caretaker never discards old mementos and memory climbs for the life of the session until it exhausts the budget.
- **Shared-reference leak** — A shallow snapshot captures references into the live mutable state. A later mutation then silently corrupts the stored memento and undo restores the wrong thing.
- **Snapshot cost under load** — Full snapshots of a large object taken too often dominate processor time. Every edit becomes a copy of the entire state.
- **Restore leaves outside effects behind** — Undo looks complete, but a file written or a request sent before it is still there. Watch for the object and the outside world disagreeing after a restore.

### Readiness checklist
<!--meta polarity=check-->

- Memento history is bounded by a fixed depth or size cap so it cannot grow forever.
- Snapshots deep-copy mutable state so a later edit cannot mutate a stored memento. A test verifies this: it mutates after a save, restores and asserts the old value.
- Snapshot size and frequency are sized against the memory budget for large originators.
- Persistent or serialized mementos round-trip correctly across a restart if used for crash recovery. They carry a format version, so a memento written by older code is migrated or refused, not restored as it is.
- A restore test runs after an operation that touches outside state and checks what the restore does not undo.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Capture an object's state in a separate object so you can restore it later. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Command](./command.md) — Command runs the edit; Memento keeps the earlier state so the edit can be undone
- [Immutability](../../functional/immutability.md) — Immutable snapshots make undo trivial
- [Event Sourcing](../../architecture/event-sourcing.md) — Periodic snapshots cap how far back a replay has to start

**Requires**

- [Encapsulation](../../../principles/encapsulation.md) — Sealing state only makes sense when state is private

<!-- relationships:end -->
