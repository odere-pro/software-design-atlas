---
title: Logging Service
description: "One log call fans out to every destination, each filtering and formatting itself — an object-oriented design composing two axes without an N×M class explosion"
area: designs-foundational
owner: Oleksandr Derechei
tags: [low-level-design, composition, extensibility, separation-of-concerns, immutability]
status: stable
aliases: [logger, logging library]
solves: [supporting plain text and JSON on both console and file is exploding into a class per combination, adding a new output target means editing a giant switch inside one write method, one slow file write blocks my console output because a single lock guards everything, two threads log at the same instant and their bytes interleave into one corrupted line, a failed write to one output crashes the application that only wanted to record a message]
asks: [How do I write a class that prints debug text to the console and info messages as JSON to file?, Design an in-process library that lets developers record messages at different severity levels to several outputs at once., "How would I build the tool programs use to write down what they do, on screen and in a file?", "In a low-level design interview, how do I model levels, formatters and sinks so 32 threads can write records safely?"]
---

# Logging Service

A logger is the library an application calls to stamp a message with a time and a severity and write it to its outputs. The design asks where format and target belong, where the lock sits, and what a failing output does to the caller.

## Understanding the problem
<!--meta block=description-->

A logging library runs inside one process; `logger.info` reaches the console and a file directly. Two things vary at once, the format (plain text or JSON) and the target (console or file). Many threads call it, any output can fail, and a remote output must fit in later.

## Explained
<!--meta block=explain-->

Turn one log call into one immutable record and hand it to every destination. A destination pairs a minimum level with a formatter, which turns a record into text, and a sink, which writes the bytes. Lock each sink around the write alone, so threads format in parallel. Catch a failed write inside the sink's guard and report it on stderr at a bounded rate, so the caller never sees a write error.

**Example.** The console takes text at the debug level (DEBUG), and the file takes JSON at the info level (INFO). A DEBUG record goes to the console; the file drops it before formatting.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Five ordered levels, `DEBUG < INFO < WARN < ERROR < FATAL`, with one call per level.
2. Each record carries a UTC timestamp to the microsecond, the level, the message and the emitting thread's name. Every destination gets the same values for one call.
3. Destinations are given once, at construction, and never change. One call reaches each of them in the given order.
4. Each destination has its own minimum level and its own format: a plain-text line or one JSON object per line. A record below the level is not written there.
5. `close()` releases every output. A call after close returns and writes nothing.

Out of scope: config reload, async writes, rotation inside the library (an outside tool rotates the file), network outputs in v1, and named loggers.

Load: 32 threads, up to 30,000 calls a second at peak, 70% of them DEBUG. A text line is about 150 bytes and a JSON line about 300. The stated config is the console as plain text at DEBUG and a file as JSON at INFO.

### Non-functional (constraints)
<!--meta requirement=nfr-->

- **Record integrity** — 0 records whose bytes mix with another record's on any output, including two destinations that write the same stream.
- **Call cost** — at peak, with every output healthy, p99 of one call within 50 µs.
- **Failure isolation** — a failing output raises 0 errors to the caller and skips 0 later destinations. It prints at most 1 stderr line a minute, plus one at close, and every failed write is counted in some line.
- **Per-thread order** — on each output, one thread's records appear in call order, with 0 reorderings.
- **Extensibility** — a new output or format is new code only, with 0 lines changed in existing logging code or callers.

## Right-sizing
<!--meta block=sizing-->

**Calls.** The peak is 30,000 calls a second. The average is 3,000, an assumed peak factor of 10.

**Writes.** The console takes every record: 30,000 writes a second at peak. The file takes INFO and above, 30%: 9,000. Each is one system call with no buffer in the process.

**Bytes.** The console carries 30,000 × 150 B = 4.5 megabytes (MB) a second at peak. The file grows 3,000 × 0.3 × 300 B = 270 KB a second on average; × 86,400 that is 23 gigabytes (GB) a day.

**Step costs.** Four costs are assumed. Capturing time and thread takes 1 µs, a text line 3 µs, a JSON line 8 µs and one write 4 µs. A DEBUG call costs 1 + 3 + 4 = 8 µs. An INFO-or-above call adds JSON and the file write: 8 + 8 + 4 = 20 µs.

**Queue model.** Treat lock arrivals as random (an M/M/1 queue). A call finds k or more holds ahead with chance ρ^k. Here ρ is the share of time the lock is held. The p99 call waits k holds, where ρ^(k+1) first drops under 1%.

**One logger lock.** It holds format and write: 7 µs for DEBUG, 19 µs otherwise, 0.7 × 7 + 0.3 × 19 = 10.6 µs on average. It is held 30,000 × 10.6 µs = 318 ms a second, 32%. Since 0.32^4 = 1.05% and 0.32^5 = 0.34%, the p99 call waits 4 holds, 42 µs. An INFO call then takes 42 + 20 = 62 µs and misses NFR-2.

**A lock per sink.** It holds only the 4 µs write. The console lock is held 30,000 × 4 µs = 120 ms a second, 12%; 0.12^3 = 0.17%, so p99 waits 2 holds, 8 µs. The file lock is held 9,000 × 4 µs = 36 ms, 3.6%; 0.036^2 = 0.13%, so 1 hold, 4 µs. An INFO call takes at most 20 + 8 + 4 = 32 µs and meets NFR-2.

**The guesses decide.** At half these costs one logger lock meets NFR-2 (about 21 µs); at double, a lock per sink misses it (72 µs). Measure first.

## Core entities
<!--meta block=entities-->

- **LogRecord** — an immutable value: `timestamp`, `level`, `message`, `thread`.
- **LogLevel** — an ordered enum of five values with no behaviour.
- **Destination** — `minLevel`, a `Formatter` and a `Sink`. It holds no lock.
- **GuardedSink** — one per sink object, built by `Logger`: the lock, the failed-write count, the last report time, and down, torn and closed flags.
- **Open targets** — one set for the whole process: each target that an open guard holds.
- **Text line** — `2026-11-16T09:30:00.123456Z INFO [worker-7] payment failed`. The formatter escapes control characters in the message and thread name, so a line break prints as `\n`.
- **JSON line** — `{"timestamp":"2026-11-16T09:30:00.123456Z","level":"INFO","message":"payment failed","thread":"worker-7"}`.

## The interface
<!--meta block=interface-->

Give `Logger` its destinations once, then log and close.

```python summary="Pseudocode — the public API and the two roles"
class Logger:
    __init__(destinations)  # fixed; ConfigError if a target is already open in this process
    log(level, message) -> None  # never raises from a sink
    debug(message); info(message); warn(message); error(message); fatal(message)
    close() -> None

class Destination:
    __init__(formatter, min_level, sink)

class Formatter:  # role: PlainTextFormatter, JsonFormatter
    format(record) -> str  # one line with its line end; pure, must not raise

class Sink:  # role: ConsoleSink, FileSink
    target() -> str  # "stdout", or the file's real path, fixed at open
    write(text) -> None  # writes all of it, or raises
    close() -> None  # ConsoleSink leaves stdout open: the process owns it
```

## How the system is built
<!--meta block=architecture-->

`Logger.log()` builds one `LogRecord`, asks each `Destination` to render it, and passes the text to that destination's `GuardedSink`, which locks and calls the sink.

```mermaid caption="Which class owns what? Destination filters and formats; GuardedSink owns the lock and the failure report. A Pair is one destination and its guard."
classDiagram
    class Logger {
        -List~Pair~ pairs
        +log(level, message)
        +close()
    }
    class LogRecord {
        +Instant timestamp
        +LogLevel level
        +String message
        +String thread
    }
    class LogLevel {
        <<enumeration>>
        DEBUG
        INFO
        WARN
        ERROR
        FATAL
    }
    class Destination {
        -LogLevel minLevel
        -Formatter formatter
        -Sink sink
        +render(record) String
    }
    class GuardedSink {
        -Lock lock
        -int failed
        -bool down
        -bool torn
        -Instant lastReport
        -bool closed
        -Set~String~ openTargets$
        +write(text)
        +close()
    }
    class Formatter {
        <<interface>>
        +format(record) String
    }
    class Sink {
        <<interface>>
        +target() String
        +write(text)
        +close()
    }
    Logger "1" o-- "*" Destination : calls in list order
    Logger "1" o-- "*" GuardedSink : one per sink object
    Logger ..> LogRecord : builds one per call
    LogRecord --> LogLevel : has one
    Destination o-- Formatter : formats with
    Destination --> Sink : names, to find its guard
    GuardedSink o-- Sink : writes through
    Formatter <|.. PlainTextFormatter
    Formatter <|.. JsonFormatter
    Sink <|.. ConsoleSink
    Sink <|.. FileSink
```

### Components & communication

- **Logger** — the facade. Forced by FR-1 to FR-3 and FR-5; without it each caller loops over outputs.
- **LogRecord** and **LogLevel** — forced by FR-1 and FR-2; without a record type, a new field changes every signature.
- **Destination** — forced by FR-4; without it each sink filters and formats itself.
- **Formatter** and **Sink** — forced by FR-4, FR-5 and NFR-5; without the roles, a new format or output edits `Destination`.
- **GuardedSink** — forced by NFR-1 to NFR-4; without it each sink repeats locking and error handling.

### Where each requirement lands

- FR-1 — `LogLevel` and the level methods.
- FR-2 — `LogRecord`, captured once (deep dive 2).
- FR-3 — `Logger`'s fixed list of pairs.
- FR-4 — `Destination.render` (deep dive 1).
- FR-5 — `close()` (deep dive 4).
- NFR-1 — one `GuardedSink` per sink object (deep dive 3).
- NFR-2 — the lock around the write alone (deep dive 3).
- NFR-3 — the guard's catch and report (deep dive 4).
- NFR-4 — synchronous writes in list order (deep dive 5).
- NFR-5 — the `Formatter` and `Sink` roles (deep dive 1).

## Deep dives
<!--meta block=deepdives-->

### 1 · Compose format and target → FR-4, NFR-5

**Build each destination from one formatter and one sink.** Any format on any target is a constructor call. Both roles are [strategies](../patterns/gof/behavioral/strategy.md).

- **One class with a type switch (rejected).** Every new target edits `write()`: an [open/closed](../principles/open-closed.md) violation.
- **A subclass per target, with a [template method](../patterns/gof/behavioral/template-method.md) (rejected).** Each wrapper of a target, for retry or buffering, needs its own subclass.
- **A subclass per pair (rejected).** Two formats and two targets make 4 classes; a remote target makes 6.

### 2 · One immutable record per call → FR-2

**Capture the time and the thread once, at the top of `log()`, into a [value object](../patterns/ddd/value-object.md).** The record is [immutable](../patterns/functional/immutability.md) and formatters are pure, so formatting needs no lock. Reading the clock in each destination (rejected) gives one call two timestamps.

### 3 · The lock belongs to the sink → NFR-1, NFR-2

**Give each sink object one `GuardedSink`, and lock only the write.** Destinations that name the same sink share its guard. Two sink objects on one `target()` have two locks, so each guard first claims its target in the open targets, atomically. If it is taken, `Logger` closes the guards it built and raises `ConfigError`.

The claim compares target names. A hard link, `/dev/stdout` or a direct print by the application still bypasses the lock. NFR-1 then fails.

- **One lock around `log()` (rejected).** Formatting runs inside it, and at peak the p99 call takes 62 µs (Right-sizing).
- **A lock in each `Destination` (rejected).** Two destinations on stdout hold two locks, and their bytes mix.
- **A lock inside each sink class (rejected).** Every new sink author must write it again, against NFR-5.

```mermaid caption="Where does the lock sit when two destinations share stdout?"
flowchart LR
    T["Console text, DEBUG"] -->|"text"| G1["GuardedSink(stdout): one lock"]
    J["Console JSON, INFO"] -->|"text"| G1
    F["File JSON, INFO"] -->|"text"| G2["GuardedSink(file): one lock"]
    G1 -->|"one write at a time"| S1["ConsoleSink"]
    G2 -->|"one write at a time"| S2["FileSink"]
```

```python summary="Pseudocode — Logger.log, formatting outside every lock"
def log(self, level, message):
    record = LogRecord(now_utc(), level, message, current_thread_name())
    for destination, guard in self._pairs:
        text = destination.render(record)   # None below min_level
        if text is not None:
            guard.write(text)
```

### 4 · A failing output → NFR-3, FR-5

**Catch every sink error inside the guard, count it, and report it on stderr at most once a minute.** If the error reaches the caller, a full disk turns a log call into a failed payment. Later destinations in the [fan-out](../patterns/messaging/fan-out.md) also miss the record. A silent catch hides the dead file for days. One line per failure floods stderr: at peak, 9,000 × 60 = 540,000 lines a minute.

The guard does not cover a formatter. One that raises, against its contract, sends the error to the caller and skips the later destinations.

A failed write marks the output down. The "write failed" and "recovered" lines share the one-a-minute budget. Each line counts the failures since the last printed one. `close()` prints a last line if the output is still down. The count is in memory: a crash, or an exit without `close()`, loses what no line has printed. NFR-3 then fails.

The guard has no time limit and holds its lock while it writes to the sink or to stderr. If either write hangs, callers of that sink wait. `close()` waits too, so shutdown hangs and FR-5 fails.

A failed write or a crash can leave part of a record. The next write, and the first after a start, begins with a line break. That part stays on its own line. Readers must skip blank lines and JSON lines that do not parse.

```python summary="Pseudocode — GuardedSink, the only writer of its state"
class GuardedSink:
    def __init__(self, sink, interval=60):
        self.sink, self.lock, self.interval = sink, Lock(), interval
        self.failed, self.last_report = 0, None
        self.down = self.closed = False
        self.torn = True
        claim(sink.target())  # ConfigError if taken

    def write(self, text):
        with self.lock:
            if self.closed:
                return  # FR-5
            try:
                self.sink.write("\n" + text if self.torn else text)
                self.torn = False
            except Exception as exc:
                self.failed, self.down, self.torn = self.failed + 1, True, True
                if self.due():
                    self.report(f"write failed: {exc}")
                return
            if self.down and self.due():
                self.down = not self.report("recovered")

    def due(self):
        return self.last_report is None or now() - self.last_report >= self.interval

    def report(self, what):
        printed = try_stderr(f"logger {self.sink.target()}: {what}, {self.failed} failed")
        self.last_report = now()
        if printed: self.failed = 0
        return printed

    def close(self):
        with self.lock:
            if self.closed:
                return
            if self.down:
                self.report("closing")
            self.closed = True
            try_close(self.sink)
            free(self.sink.target())
```

### 5 · Per-thread order → NFR-4

**Write synchronously, in list order.** A thread returns from call N only after each accepting sink has written record N, so call N+1 cannot overtake it. Order across threads follows who takes the lock first; the timestamp orders them.

- **A queue and a background worker per sink (rejected for v1).** It frees callers from a stall, but async writes are out of scope. A later remote sink needs it: at an assumed 1 ms a send, 9,000 records a second need 9 s of lock time each second. It must keep one worker, because two reorder a thread's records, and send in batches. Counting its failed sends is left open.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Logger** — Java 21, with no AWS service. Logback is a ready alternative.
- **LogRecord, LogLevel and Destination** — a Java `record`, an `enum` and a final class.
- **Formatter and PlainTextFormatter** — a Java interface. Both formatters print time with `DateTimeFormatterBuilder.appendInstant(6)`: always six fraction digits.
- **JsonFormatter** — Jackson.
- **Sink and ConsoleSink** — an unbuffered `FileOutputStream` on `FileDescriptor.out`, one `write(byte[])` per record. A later remote sink's worker sends to an OpenTelemetry collector.
- **FileSink** — a `FileOutputStream` opened to append, one `write(byte[])` per record. Not a `FileChannel`: an interrupted caller closes it for every thread.
- **GuardedSink** — `ReentrantLock`; the open targets are a static concurrent set.

### Cost
<!--meta polarity=cost-->

- **Nothing to run** — a library in the caller's process; prices as of 2026-11.
- **Disk for the file** — about $20 a month. Daily `logrotate` with `copytruncate` keeps 7 days (assumed). Add the live file, its copy at rotation and two free days: 11 × 23 GB = 253 GB. An Amazon gp3 volume costs $0.08 per GB-month.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — one engineer: three days to step 1, one more week to step 4. Tests race 32 threads on one stdout sink.
- **Run** — the calling application's team owns it.
- **Watch** — any "write failed" line on stderr, and free disk under two days of file, 46 GB. A probe thread in the application times one INFO call a second. The application's monitoring alarms on a 10-minute p99 (600 calls) above 50 µs, or on a call stuck over 1 s.
- **Pages someone** — A full disk: free space, then check the `copytruncate` job. Callers stuck in `GuardedSink.write`: dump threads, find the hung output or stderr. A dead stdout reader: restart the log collector.

## How it grows
<!--meta block=growth-->

- **Step 1 · One thread** — Logger, LogRecord, LogLevel, Destination, both formatters, both sinks and `close()`. Meets FR-1 to FR-5 for one thread.
- **Step 2 · Catch failures** — A full disk makes 9,000 calls a second raise at peak. Add GuardedSink with its catch and the once-a-minute report.
- **Step 3 · One logger lock** — A second thread joins, and two records mix on stdout. Wrap `log()` in one lock, 32% busy at peak, and claim each target for one open Logger.
- **Step 4 · A lock per sink** — With one lock, p99 reaches 62 µs, past 50 µs. Move the lock into GuardedSink around the write alone; p99 drops to 32 µs. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The biggest flaw is that writes are synchronous: a stalled output stalls every caller whose record it accepts, and `close()` too.

### What it buys
<!--meta polarity=pro-->

- **Format and target composed, not multiplied.** A new target is one new sink.
- **Formatting in parallel.** Only the write is locked, so p99 meets NFR-2.
- **A failing output stays out of the caller's way.** Later destinations still get the record.

### What it gives up
<!--meta polarity=con-->

- **No in-scope cure for a stall.** A timed write needs deep dive 5's queue; only the probe's stuck-call alarm shows the stall.
- **Failure reports are throttled.** Later failures wait out the minute, then for the next write or `close()`. A crash loses their count.
- **One name per output.** A hard link gets a second lock, and records mix (deep dive 3).
- **Rotation must copy, then truncate.** `FileSink` holds one append handle, so a rename leaves writes going to the old file. Lines written between copy and truncate are lost.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Two destinations on one stdout** — Both name one sink object, so they share one lock.
- **A full disk reported, not thrown** — One stderr line counts the failed writes, and the call returns normally.

### Bad
<!--meta polarity=bad-->

- **One subclass per format and target** — The classes multiply with each new target.
- **A lock in each destination** — Two locks guard one stdout, and lines mix.

## Use cases
<!--meta block=usecases-->

- **Several formats and targets in one process** — Your service writes text or JSON to the console or a file, each at its own level.
- **A remote output planned for later** — You want to add a network target as one new sink with its own queue.
- **Many threads on one stream** — Your request threads log to stdout in two formats through one shared sink.

## What's expected at each level
<!--meta block=levels-->

- **Junior** — builds Logger, an immutable record, a level enum and per-destination filtering.
- **Mid-level** — splits format from target.
- **Senior** — puts the lock on the sink with formatting outside it, and catches failures with a bounded stderr report.
- **Staff** — sizes the lock from the call rate and names the stall that only a queue removes.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Composition over Inheritance](../principles/composition-over-inheritance.md) — Destination composes a Formatter and a Sink instead of subclassing one class per format×target combination
- [Strategy](../patterns/gof/behavioral/strategy.md) — Formatter and Sink are pluggable roles chosen at construction — plain-text/JSON, console/file
- [Open/Closed Principle](../principles/open-closed.md) — a new output target is a new Sink, added without editing Logger or Destination
- [Dependency Inversion Principle](../principles/dependency-inversion.md) — Destination depends only on the Sink and Formatter abstractions, never on ConsoleSink or JsonFormatter
- [Value Object](../patterns/ddd/value-object.md) — LogRecord is an immutable, identity-free record of one moment in one thread, built once and read by every destination
- [Immutability](../patterns/functional/immutability.md) — an unchanging record plus pure formatters let formatting run outside the lock with nothing to race on
- [Separation of Concerns](../principles/separation-of-concerns.md) — one axis of change per class — orchestration, classification, serialisation, output, and the per-output invariant each isolated
- [Monitor Object](../patterns/concurrency/monitor-object.md) — each GuardedSink owns its sink's lock and guards only the write, so formatting runs in parallel outside it
- [Fan-Out](../patterns/messaging/fan-out.md) — One log call goes to every configured destination, each filtering and formatting on its own

<!-- relationships:end -->
