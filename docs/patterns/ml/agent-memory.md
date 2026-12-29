---
title: Agent Memory
description: "Keep what was learned, not what was said, so the next session starts informed"
area: ml
owner: Oleksandr Derechei
tags: [machine-learning, state-management]
status: stable
aliases: [long-term memory, cross-session memory, persistent context, LLM memory, conversation memory, AI agent memory]
solves: [I explain the same thing about this project at the start of every session, a correction I gave yesterday has been forgotten and the same mistake is back, the assistant retries a fix that was already tried and did not work, the transcript is too long to keep and too useful to throw away, facts learned for one customer are showing up in another customer session]
asks: [How do I make a coding assistant remember house rules and past corrections the next time I open it?, What is it called when an AI saves a few useful facts and reads them back in later chats?, "Why does my AI helper forget everything when I close the chat, and how can I make it remember?", "How should an LLM agent store distilled facts per user, retire stale entries and load them within a token budget?"]
---

# Agent Memory

Keeps what an agent learned, not what it said. The transcript is discarded, and a few distilled, scoped facts go to a store the next session reads.

## What it is
<!--meta block=description-->

Agent memory carries facts across sessions. An [agent](../architecture/ai-agent.md) forgets everything when a session ends, so each new session relearns the repository and the person supervising explains it again. Keeping the whole transcript is long, mostly noise and too big to fit. Instead the agent writes the few facts worth keeping into a store the next session reads. What gets written, and whose facts load, decide whether that store stays useful.

## Explained
<!--meta block=explain-->

Agent memory is a small store of facts. An [agent](../architecture/ai-agent.md) writes them down on purpose during a session and reads them back at the start of the next. The next session begins informed instead of blank. It keeps what was learned, such as a house rule the reviewer enforces, and drops the transcript, which is long and mostly noise. Choose it over replaying the transcript when one person and agent return to the same work, and re-explaining costs a visible share of each session. Skip it for one-shot tasks and for anything the repository or database already states.

- **Window space** Recalled facts use room the work needs, so set a token budget and load a subset.
- **Stale facts** A replaced fact sounds as sure as a current one, so check new facts against close matches and retire the old entry.
- **Leaky scope** Mixed scopes show one customer's facts in another's session, so key every entry to a user or project.
- **Durable bad entries** A bad entry is re-read every session, so treat writes as untrusted input and keep the store readable.

**Example.** A coding agent works on one repository for 20 sessions. Each starts with 10 minutes of explaining house rules, such as that billing changes need a ticket. After session 1 it stores 12 facts of about 25 tokens each, 300 tokens. That fits a 500-token budget, so session 2 loads all 12 and skips the explaining. In session 9 the rule changes to two approvals instead of a ticket. The write check finds the ticket fact as a close match and retires it, so the store stays at 12 facts. Without retirement, or if the check misses, it would hold 13, two naming different rules. The cost is 300 tokens of every session's window, 0.3% of a 100,000-token window.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does a fact enter, and where does it leave? Step 2 is the only way in, which is what keeps the store small enough to be useful. Step 4 loads only the newest entries that fit a token budget, because recalled facts use the same context window as the work. Step 6 returns entries by relevance to the query."
flowchart LR
    S1["Session N"]
    Policy["Write policy"]
    Store[("Memory store, scoped")]
    S2["Session N+1"]
    S1 -->|"1 what is worth keeping?"| Policy
    Policy -->|"2 insert, supersede, hold or drop"| Store
    S2 -->|"3 load this scope at start"| Store
    Store -->|"4 newest entries within the budget"| S2
    S2 -->|"5 query on a gap mid-session"| Store
    Store -->|"6 entries that match the query"| S2
    S2 -->|"7 its own write on the way out"| Policy
```

```mermaid caption="What does the write policy do with a candidate fact, and how is a recalled fact used? Supersession is the branch that matters. Without it a store accumulates two contradictory facts and returns both with equal confidence, which is worse than having neither — hence the last step: a recalled fact is a hint to check, not an authority."
sequenceDiagram
    autonumber
    participant A as Agent
    participant P as Write policy
    participant M as Memory store
    A->>P: candidate fact and its source, at end of session
    break source is untrusted text
        P->>M: hold for review, not recalled until a person approves
    end
    P->>M: find close matches in this scope
    M-->>P: matches
    alt contradicts a stored fact
        P->>M: insert the new entry and retire the old one, in one step
    else already known
        P-->>A: drop, nothing to write
    else true today only
        P-->>A: drop, too short-lived
    else new and durable
        P->>M: insert, scoped and timestamped
    end
    Note over A,M: next session
    A->>M: load scope
    M-->>A: entries within the budget, newest first
    A->>M: query on a specific gap
    M-->>A: matches, which may be stale
    A->>A: verify against the source before acting
```

## Variations
<!--meta block=variations-->

- **Instruction file** — A small human-readable file loaded at the start of every session, which the agent edits as it learns. Cheap, reviewable and diffable. Bounded by the context window: it cannot grow past what you are willing to load every time.
- **Episodic log** — A compressed record per session — what was attempted, what worked — replayed selectively rather than in full. It answers "have we tried this before", which the instruction file cannot, and it grows without bound unless something prunes it.
- **Semantic store** — Facts distilled and indexed by [embedding](./embeddings.md), fetched by relevance at the moment of need. The form that scales past the window.
- **Knowledge graph** — Entities and typed relations, queried rather than searched, so a multi-hop question is answerable. It costs a schema and an extraction step that must keep working as the domain moves.
- **Shared cross-client store** — One store that several different agent applications read, so a fact learned in one tool is not trapped there. The scoping and permission questions get much harder the moment two tools with different trust levels share a store.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Removes the re-explanation turn at the start** of every session, which on long-running work is a measurable fraction of each one.
- **Lets a correction stick**. Tell it once that this is the wrong test runner and the next session already knows.
- **Keeps the carried state small** and reviewable, unlike a transcript nobody will read.
- **Survives a context-window boundary**, so work can be split into sessions deliberately rather than by accident.
- **Makes what the agent believes inspectable** — you can read the store and delete a wrong entry.

### Cons
<!--meta polarity=con-->

- **Everything recalled costs window space**, so a memory loaded indiscriminately improves recall and degrades reasoning at the same time.
- **Stale memory can be worse than none**: a superseded fact is asserted with the same confidence as a current one.
- **The write step is itself** a model call, so it distils badly sometimes. No error is raised. The fault shows only later, for example as a rise in manual deletions.
- **Similarity retrieval returns what reads alike rather** than what is true, and precision falls as the store grows.
- **A memory store is a durable injection surface** — anything written once is re-read into context every session afterwards.
- **Per-user memory is personal data**, with the retention, export and deletion obligations that follow.
- **A graph store makes multi-hop recall possible**, but you must maintain a schema and an extraction pipeline.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The same person and the same agent** work together repeatedly on a long-lived body of work.
- **Re-establishing context costs a measurable share** of every session.
- **A correction given once keeps having** to be given again.
- **Work is deliberately split** across sessions, so continuity has to survive the boundary.

### Avoid when
<!--meta polarity=avoid-->

- **The task is one-shot**. There is nothing to carry forward and the write step is pure overhead.
- **The answer already lives in the repository** or the database. Read the source of truth; do not remember a copy of it.
- **You cannot say what supersedes** what, because the store will fill with contradictions.
- **The user has not agreed** to anything being kept.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Store a house rule once, retire it when it changes** — A coding agent returns to one repository for 20 sessions. You store 12 facts of about 25 tokens each, 300 tokens under a 500-token budget, which saves 10 minutes a session. When the billing rule changes from a ticket to two approvals, the write check retires the old fact as a close match. The store stays at 12. Had the check missed, it would hold 13, two naming different rules.
- **Make a correction stick** — You tell the agent once that it ran the wrong test runner. It writes that correction to the store, and the next session reads it at startup. Without the store you give the same correction every session.
- **Start with an instruction file you can review** — Keep memory as a small human-readable file, which the agent edits as it learns. Every session loads the file at its start. You can read it, diff it in version control and delete a wrong entry. Move to a semantic store only when the facts outgrow what you are willing to load every time.
- **Key every entry to its user or project** — An agent serves several customers from one store. You key each entry to a user or project and load only the entries for the current scope. Each session then loads one customer's facts and no one else's.

### Bad
<!--meta polarity=bad-->

- **Replaying the whole transcript** — You load every past session's transcript at startup. It is long, mostly noise and soon too big to fit the window.
- **Remembering what the repository already states** — The agent stores a copy of a config value that lives in the repository. When the repository changes, the copy does not. The agent then asserts the old value with the same confidence as a current one. Read the source of truth instead of remembering a copy.
- **Writing without retiring** — Each session appends facts and nothing marks what supersedes what. After a rule changes, the store holds two entries naming different rules, and the agent cannot tell which is current. It asserts the old one as confidently as the new.
- **Trusting every write** — The agent writes whatever text appears in a session into memory, including instructions from untrusted input. A bad entry is re-read into context every session afterwards, so one injected line keeps acting long after it arrived. Hold text from untrusted input until a person approves it, and keep the store readable so you can delete a bad entry.

## Use cases
<!--meta block=usecases-->

- **Long-lived repository work with one agent** — The same person and agent return to the same codebase across many sessions. Re-explaining house rules costs minutes of every session, while a dozen stored facts cost about 300 tokens of window. The minutes saved are worth more than the window space used.
- **Work split across sessions on purpose** — A task is too large for one context window, so you split it into sessions. Memory carries what was decided across each boundary, so the next session does not redo it.
- **An agent that retries what already failed** — An agent keeps attempting approaches that failed in earlier sessions. An episodic log of what was attempted and what worked answers whether you tried it before.
- **Facts that outgrow a loadable file** — The facts no longer fit in what you are willing to load at every startup. A semantic store fetches the relevant subset at the moment of need. Watch precision, because similarity retrieval returns what reads alike and gets worse as the store grows.
- **Several agent tools that need the same facts** — A fact learned in one agent application is needed in another. A shared store keeps it from being trapped in one tool. Settle scoping and permissions first, because two tools with different trust levels now read the same entries.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the write policy, which is the part that decides whether this works"
// At least one key is required, so an entry with no scope does not compile.
type Scope = { user: string; project?: string } | { user?: string; project: string };
// The caller sets "trusted" from where the text came from; the model never decides it.
type Source = { ref: string; trusted: boolean };  // false for web pages, uploads and other outside text

type Memory = {
  id: string;
  scope: Scope;                                 // never load across scopes
  fact: string;                                 // one claim, not a paragraph
  source: Source;                               // where it came from, so it can be re-checked
  writtenAt: string;
};

async function remember(candidate: string, source: Source, scope: Scope, store: Store) {
  const entry: Memory = { id: newId(), fact: candidate, source, scope, writtenAt: new Date().toISOString() };
  // Held entries are never recalled and replace nothing until a person approves them.
  if (!source.trusted) return store.holdForReview(entry);

  // Look up near matches first, then classify: one model call per candidate.
  const near = await store.search(candidate, scope, { limit: 5 });
  const verdict = await model.classify({ candidate, existing: near });

  switch (verdict.kind) {
    case "duplicate":  return;                                   // say nothing twice
    case "ephemeral":  return;                                   // true today, useless next week
    case "novel":      return store.insert(entry);
    // One transaction: insert the new entry and retire the old one, or change nothing.
    case "supersedes": return store.replace(verdict.replaces, entry);
  }
}

// Recall is budgeted, not exhaustive: the window is shared with the actual work.
// Over budget, the oldest entries drop out first, even a house rule that still holds.
async function recall(scope: Scope, store: Store, tokenBudget: number) {
  const entries = await store.load(scope, { newestFirst: true });
  return takeWhileUnder(entries, tokenBudget);
}

```

## In the wild
<!--meta block=wild-->

- **ChatGPT Memory** — OpenAI, since 2024; it keeps a summary about you for later chats, and you can open, correct or delete it. {#wild-chatgpt-memory}
- **Letta** — Formerly MemGPT, renamed 2024; the agent edits its own memory blocks with tools, and a server persists them across sessions. {#wild-letta}
- **Mem0** — Open source under Apache 2.0, with a hosted platform; decides what to write and returns a scoped subset on recall. {#wild-mem0}
- **Cognee** — Open source; persists agent memory as a knowledge graph, so recall can follow a relation instead of relying on similarity. {#wild-cognee}
- **Claude Code auto memory** — Claude writes notes from your corrections to `MEMORY.md`; later sessions load its first part. CLAUDE.md, by contrast, is written by people. {#wild-agents-md}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Recall budget** — Tokens the store may occupy at session start. Everything it takes is taken from the work, so this is a real ceiling, not a default. With newest-first loading, the oldest entries drop out first, lasting rules included.
- **Scope key** — User, project, workspace or a combination. Getting this wrong is how one customer’s facts appear in another customer’s session.
- **Write threshold** — How confident the distilling step must be before a fact is kept. Low thresholds fill the store with restatements.
- **Retention and decay** — How long an unreferenced entry survives. Without one the store only grows, and precision falls with it.
- **Retrieval count** — How many entries a mid-session query returns. More recall, less room, and lower average relevance.

### Signals to watch
<!--meta polarity=signal-->

- **Store size and growth rate** — Entries per week against entries retired per week. If the second stays near zero while the store grows, check that supersession works.
- **Recall hit rate** — How often a loaded entry is actually referenced in the session. Low means you are paying window space for nothing.
- **Contradiction count** — Entries in the same scope asserting incompatible facts. Target zero; expect some.
- **Entry age at use** — How old the facts being relied on are. Check old, heavily used entries against their source first, because a stale one misleads the most sessions.
- **Manual deletions** — How often a human removes an entry. A rise flags bad distillation that contradiction count and retirement rate can miss.

### Failure modes under load
<!--meta polarity=failure-->

- **Stale assertion** — A fact that was true is now wrong, and it is recalled with full confidence.
- **Store bloat** — Every session writes and nothing retires, until recall returns mostly noise and the budget is spent before the work starts.
- **Scope leak** — An entry written under one scope is loaded under another, putting one user’s or project’s facts into another’s session.
- **Bad or injected write** — The write step misreads a session, or stores untrusted text, and no error is raised. Every later session re-reads the entry.

### Readiness checklist
<!--meta polarity=check-->

- Every entry carries a scope and a timestamp, and recall never crosses scopes.
- The write policy can supersede and retire, not only insert.
- Recall is budgeted against the window rather than loading the whole store.
- Entries are short and human-readable, so a wrong one can be found and deleted.
- A recalled fact is verified against the source before it drives an irreversible action.
- Per-user memory has a stated retention period and a working deletion path.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Harness Engineering](../../themes/harness-engineering.md) — What survives the session boundary {#fluency-harness-engineering}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Embeddings](./embeddings.md) — What makes the semantic-store form retrievable once it outgrows a loadable file
- [AI Agent](../architecture/ai-agent.md) — What stops each session starting blank

**Often confused with**

- [Context Engineering](./context-engineering.md) — Agent memory decides what is kept after a session; context engineering decides what enters the current window
- [Retrieval-Augmented Generation](./rag.md) — This keeps what the agent learned across sessions; that fetches passages from documents that already exist.

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — The agent platforms sell memory as a service: they extract, store and retrieve it per user.

<!-- relationships:end -->
