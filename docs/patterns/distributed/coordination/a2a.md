---
title: Agent2Agent
description: Delegate a stateful task to an agent you did not build
area: distributed-coordination
owner: Oleksandr Derechei
tags: [integration, asynchrony, boundaries]
status: stable
aliases: [A2A, Agent2Agent, agent-to-agent protocol, agent interop, A2A protocol, agent card, agent delegation]
solves: [we need work done by a system another company runs and neither side will expose its internals, the delegated job takes twenty minutes and an HTTP request cannot stay open that long, the other side needs an answer from our user halfway through and there is nowhere to ask, we have no way to cancel work we already handed off, every new partner integration is a bespoke API and a bespoke contract]
asks: [How do I let my AI assistant hand a long job to a partner company's AI and follow its progress?, Which open standard lets AI assistants from different vendors discover each other's skills and pass work between them?, Can my AI helper ask another company's AI helper to do a job and wait for the result?, "How should our LLM orchestrator track a remote opaque peer's task through input-required, completed and failed states with webhook callbacks?"]
---

# Agent2Agent

Lets one autonomous agent hand work to another it did not build and cannot see inside.

## What it is
<!--meta block=description-->

Calling another team's agent as a plain HTTP endpoint breaks when the work takes minutes or needs an answer from the user halfway. Agent2Agent (A2A), an open protocol under the Linux Foundation, turns the delegation into a task that either side can message. The peer is found through a card it publishes. You can use agents outside your boundary, but you cannot see how they work.

## Explained
<!--meta block=explain-->

Agent2Agent lets one AI agent hand a long job to another team's agent. Neither side sees the other's prompts, tools or model. The job becomes a task with an id and a visible state: submitted, working, waiting for input or credentials, then completed, failed, cancelled or rejected. Either side can send more messages on that task, so the peer can come back with a question instead of guessing. The peer publishes an Agent Card at a fixed web address, which lists its skills, its endpoint and how to log in. Choose it only across a boundary you do not control. Inside one application a function call is right. For your own tools, a tool protocol needs far less machinery.

- **Opacity.** You can reject a bad result but usually cannot see why; check every returned file and record the card version and an artifact hash.
- **Stalled tasks.** A peer that dies leaves a task that never finishes; run a sweeper that tries to cancel it and closes your record.
- **Public callback.** The callback address the peer posts to is public; authenticate it and rate-limit it.
- **Untrusted output.** Whatever comes back is untrusted text; validate it before your model reads it.

**Example.** Your contract-review agent delegates a 40-page translation to a partner's agent. The card shows a translate-legal skill, so you send the brief and keep task id t-17. After 4 minutes the peer moves to input-required and asks which spelling of the company name to use. You answer on the same task. 6 minutes later the state is completed, 10 minutes in all, past a 30 s HTTP timeout. No user watches, so you registered a webhook and hung up instead of holding a stream. You also poll every 5 minutes in case the callback is lost. Your acceptance check finds one missing section, so you reject the file. You can say it is wrong but not why.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one agent give work to another it cannot see inside? The card at step 1 gives the skills, the endpoint and the auth scheme. You must already know the peer's domain and hold credentials for that scheme. Steps 5 to 7 are the reason this is a task and not a request: the work outlives any connection either side is willing to hold open."
flowchart LR
    A["Calling agent"]
    Card[("Agent Card, well-known path")]
    R["Remote agent"]:::ext
    Tasks[("Task store")]
    Hook["Caller's webhook"]
    A -->|"1 fetch card"| Card
    A -->|"2 authenticate as the card requires"| R
    A -->|"3 send message, task created"| R
    R -->|"4 record state"| Tasks
    R -->|"5 status and artifact events"| A
    R -->|"6 needs more input"| A
    R -->|"7 post on completion"| Hook
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does a task survive a pause or a dropped connection? Four non-terminal states are drawn: submitted, working, input-required and auth-required. The task id and its stored state outlive the connection, which is what makes the delegation resumable; completed, failed, cancelled and rejected end it. In the webhook branch, the remote agent calls into your network; the trade-offs give the cost."
sequenceDiagram
    autonumber
    participant A as Calling agent
    participant R as Remote agent
    participant W as Caller's webhook
    A->>R: send message
    R-->>A: task id, state submitted
    R-->>A: state working
    alt needs the user
        R-->>A: state input-required
        A->>R: message on the same task
    else needs credentials
        R-->>A: state auth-required
        A->>R: grant access out of band, and the same task continues
    end
    alt caller still connected
        R-->>A: artifact events, then completed
    else connection dropped
        R->>W: post completion to the registered webhook
        A->>R: fetch task to reconcile
    end
```

## Variations
<!--meta block=variations-->

- **Synchronous send** — One message, one reply, for work that finishes inside a request. It is the cheapest form and discards most of what the pattern offers, so use it only where the task is short.
- **Streamed task** — Status and artifacts arrive as they are produced, over a held-open connection, with a resubscribe call for reconnection. Good for work of seconds to tens of minutes, while someone watches the progress.
- **Webhook-backed task** — The caller registers a callback and hangs up. Use it when nobody watches or the work may run past an hour. Polling the stored task also survives hours, so keep a slow poll as a backstop.
- **Brokered discovery** — A registry resolves an agent by the capability you need rather than by domain. Use it when you do not yet know who to ask.
- **Proxied delegation** — A [gateway](../routing/api-gateway.md) sits between the two agents, applying authorization, quota and inspection to the delegated traffic. It is how an organisation keeps one policy over many peers, at the cost of another component in the path.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Reaches capability nobody in your organisation has to build**, and keeps the peer free to change everything behind its card.
- **Survives work that outlives a connection**, because state lives in the task rather than in the socket.
- **Stays interactive**: a long delegation can come back for an answer instead of guessing.
- **Cancellation is defined**: a caller can ask the peer to stop, but the peer can refuse or finish first.
- **Content is modality-agnostic** — text, files and structured data travel in the same task shape.

### Cons
<!--meta polarity=con-->

- **Opacity is both the purpose and the cost**. You can reject a bad result but not diagnose it, and the peer can change without a version bump.
- **Delegating to a non-deterministic peer** makes your own output non-deterministic, and your evaluation suite now covers something you do not control.
- **Task state is real durable** state on both sides, so both need storage and a reconciliation path for tasks that stall.
- **Webhooks invert the trust direction**: the remote agent calls into your network through a public endpoint.
- **Discovery by well-known path presumes** you already know the domain, so a marketplace needs a registry that Agent2Agent does not provide.
- **Carrying the user's authority across** the boundary is harder to scope than the transport is to build.
- **Every artifact you accept** is untrusted content entering your own model's context.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The counterpart is built**, deployed and versioned by someone else and has to stay a black box.
- **The delegated work runs long** enough that a synchronous call cannot hold it.
- **The caller must be able to request a cancel**, or the callee must be able to come back for more input.
- **Several peers offer overlapping capability** and you want to choose one at run time from what it publishes.

### Avoid when
<!--meta polarity=avoid-->

- **You are connecting an application** to its own tools and data. That is what the [tool protocol](../routing/mcp.md) is for, and it is far less machinery.
- **Both agents are yours, in one deployment**. Call the function.
- **The traffic is high-volume and latency-sensitive**. This shape is conversational, not transactional.
- **You cannot estimate the cost of errors**: a wrong answer from the peer can do damage that you cannot limit afterwards.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A long translation handed to a partner agent** — The partner's card lists the skill you need. When the task moves to input-required, you answer on the same task id, so the peer does not guess. The task can outlast an HTTP timeout, because its state lives in the task, not the connection.
- **A callback and a slow poll for hours-long work** — The peer job runs for hours. You register a callback and hang up instead of holding a stream. You also poll the task every 5 minutes, because a lost callback would leave you waiting forever. This is the [async-request-reply](../routing/async-request-reply.md) shape.
- **An acceptance check on every returned file** — You check each artifact against the brief before you accept it. One missing section is enough to reject the file. You record the card version and an artifact hash with each result. A rising rejection rate suggests the peer changed behind its card.
- **One gateway in front of many peers** — Your organisation delegates to several outside agents. You put a gateway in the path that applies one authorization and quota policy to all delegated traffic, as an [api-gateway](../routing/api-gateway.md) does. You pay with one more component between caller and peer.

### Bad
<!--meta polarity=bad-->

- **Two agents in one deployment wired through tasks** — Your planner and your coder agent ship in the same service. You connect them with cards, tasks and webhooks. Every call now pays for task storage, a lifecycle and a callback endpoint. You own both sides, so call the function instead.
- **Your own tools exposed as peer agents** — You wrap your own database and search tools as peers so your agent can delegate to them. You now run task state and discovery for what should be a direct tool call. A tool protocol such as [MCP](../routing/mcp.md) (Model Context Protocol) does this with far less machinery.
- **A webhook with no sweeper and no poll** — Your caller registers a callback and waits. The peer crashes, so the callback never arrives and the task stays in working forever. The user waits on a job that is already dead. Poll as a backstop. Past the peer's p99 time to terminal state plus a margin, try to cancel the task and close it on your side.
- **Peer output pasted straight into your prompt** — Your agent feeds the returned artifact directly into its own model context. Whatever the peer returns is untrusted text, so instructions hidden in it now steer your model. Run your acceptance check against the brief on every artifact before it reaches a model or a user.

## Use cases
<!--meta block=usecases-->

- **A skill your organisation does not build** — A partner offers the capability as an agent it builds, deploys and versions itself. You delegate to it as a black box.
- **Picking among peers at run time** — Several peers offer overlapping skills. You read each card for its skills, endpoint and login method, then choose one per request. If you do not know the peer domain, you need a registry, as in [service discovery](../routing/service-discovery.md).
- **A long job the user may abandon** — The user changes their mind halfway through. You ask the peer to cancel the task, then read the state it returns, because a cancel can fail.
- **Progress shown on minute-scale work** — The delegated work takes seconds to tens of minutes while the user watches. Stream status and artifacts, and resubscribe after a drop.
- **A delegated job whose answer is a file** — You need the translated contract itself back, not a summary. The file travels in the same task, so you need no second channel.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — discover a peer, delegate, and answer when it asks (A2A v1.0, JSON-RPC)"
// 1. Discover: the Agent Card says what it can do, where to call it, and how to authenticate.
const card = await fetch(`https://${domain}/.well-known/agent-card.json`).then(r => r.json());
if (!card.skills.some(s => s.id === "translate-legal")) throw new Error("peer lacks the skill");
const endpoint = card.supportedInterfaces.find(i => i.protocolBinding === "JSONRPC").url;
const auth = await credentialsFor(card.securitySchemes);   // obtained out of band, not in the payload

const say = (text, taskId) => ({                  // every message needs its own messageId
  message: { role: "ROLE_USER", messageId: crypto.randomUUID(), taskId, parts: [{ text }] },
  configuration: { returnImmediately: true },     // return the task now; the default waits until the task ends or needs input or auth
});
const TERMINAL = new Set(["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"]);

// 2. Delegate: a task, not a request. Keep the id — it is the handle for everything after this.
const first = await rpc(endpoint, "SendMessage", say(brief), auth);
if (first.message) return first.message.parts;   // a short job may answer with a message and no task; untrusted too
let task = first.task;
const deadline = Date.now() + TASK_TIMEOUT_MS;   // bound the wait; a silent peer must not hold the task open
await saveTask(task.id, card.version);           // durable record: task id and the card version it ran against

// 3. Follow it. The peer may need something only the caller can supply. Each rpc call has its own timeout.
let accessAsked = false;
while (!TERMINAL.has(task.status.state)) {
  if (Date.now() > deadline) {
    await rpc(endpoint, "CancelTask", { id: task.id }, auth).catch(() => {});   // best effort: the peer may be dead or refuse
    return reject(task);                         // closes the local record in every case
  }
  const { state, message } = task.status;
  if (state === "TASK_STATE_INPUT_REQUIRED") {
    const answer = say(await askTheUser(message), task.id);   // taskId sits on the message
    const reply = await rpc(endpoint, "SendMessage", answer, auth).catch(() => ({}));   // if it fails, the poll below shows whether to ask again
    if (reply.task) { task = reply.task; accessAsked = false; continue; }
  }
  const needsAccess = state === "TASK_STATE_AUTH_REQUIRED";
  if (needsAccess && !accessAsked) await grantAccess(message);   // out of band, once per pause; no token in a message
  accessAsked = needsAccess;
  await sleep(POLL_MS);
  task = await rpc(endpoint, "GetTask", { id: task.id }, auth).catch(() => task);   // a failed poll is tried again
}

if (task.status.state !== "TASK_STATE_COMPLETED") return reject(task);
return task.artifacts;    // untrusted content — validate before it reaches your own context
```

## In the wild
<!--meta block=wild-->

- **Google Agent Development Kit** — Ships A2A in its Python, Go and Java SDKs; in Python, `RemoteA2aAgent` calls a peer and `to_a2a` serves one. {#wild-adk-a2a}
- **Amazon Bedrock AgentCore Runtime** — A2A support GA (generally available) October 2025; hosts your A2A server, passing JSON-RPC (remote procedure call) through unchanged. {#wild-agentcore-runtime-a2a}
- **Microsoft Foundry Agent Service** — A2A tool and endpoints on protocol v1.0 since 2026; an agent calls a remote peer or serves as one. {#wild-foundry-agent-service-a2a}
- **agentgateway** — Linux Foundation project since 2025; a proxy that applies one authorization and policy layer to A2A and MCP traffic between agents. {#wild-agentgateway-a2a}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Card refresh interval** — How often you re-fetch a peer’s Agent Card. Too long and you authenticate against a retired scheme; too short and you fetch on every call. Refresh on a fixed TTL (time to live), and refetch when authentication fails.
- **Task timeout and cancellation policy** — How long you wait before cancelling. Compute it per peer from the observed p99 time to terminal state plus a margin.
- **Update channel per task** — Streamed events or a registered webhook. Pick by expected duration and by whether anyone watches. A held stream rarely survives an hour of drops even with resubscribe, so use a webhook or a slow poll past that.
- **Webhook authentication** — How the remote agent proves it is the one posting to your callback.
- **Token scope for delegation** — What authority the peer receives on the user’s behalf, and for how long.

### Signals to watch
<!--meta polarity=signal-->

- **Task state distribution** — The share sitting in each state. A growing input-required pile means nobody is answering; a growing working pile often means a peer has stalled.
- **Time to terminal state** — Per peer, as a distribution. It shows whether a partner has quietly got slower.
- **Rejected and failed rate per peer** — Separates your bad briefs from their bad answers, which one combined number hides.
- **Webhook delivery failures** — Undelivered completions become tasks you think are still running; reconcile by polling.
- **Artifact validation failures** — How often a returned artifact fails your own acceptance check. Rising often means the peer changed behind its card.

### Failure modes under load
<!--meta polarity=failure-->

- **Stalled task** — The peer never reaches a terminal state, and you hold durable state for work nobody is doing.
- **Missed completion** — The stream dropped and the webhook failed, so a finished task looks in-flight.
- **Silent peer change** — The remote agent changes with no version signal, so your output changes although your system did not.
- **Webhook abuse** — Someone other than the peer finds and uses the callback endpoint.
- **Over-scoped delegation** — The token grants more than the task needed, so a compromised peer can reach all of it.

### Readiness checklist
<!--meta polarity=check-->

- Every task has a timeout and a cancellation path, and something sweeps the ones that stall.
- Completions are reconciled by polling as well as received, so a dropped webhook is not a lost task.
- The callback endpoint is authenticated and rate-limited like any other public surface.
- Delegated authority is a scoped, expiring token — never the caller’s own credentials.
- Returned artifacts pass your own acceptance check before they reach a model or a user.
- The peer’s card and protocol version are recorded with each task, plus a hash of each accepted artifact. A small test task runs against each peer on a schedule, so you know when a silent change happened.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Harness Engineering](../../../themes/harness-engineering.md) — Hand a long, stateful task to an independent agent and follow its lifecycle. {#fluency-harness-engineering}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Asynchronous Request-Reply](../routing/async-request-reply.md) — The task handle, the polling and the callback are the same shape this pattern names
- [Service Discovery](../routing/service-discovery.md) — The capability card at a well-known path is a self-describing registry entry
- [API Gateway](../routing/api-gateway.md) — A gateway in the path applies one authorization and quota policy to delegated traffic across many peers.

**Requires**

- [AI Agent](../../architecture/ai-agent.md) — There is nothing to delegate to until both ends are agents

**Often confused with**

- [Model Context Protocol](../routing/mcp.md) — MCP connects an application to tools and data; Agent2Agent connects independent agents
- [Agent Client Protocol](../routing/acp.md) — Agent Client Protocol connects a host to its agent; Agent2Agent connects peer agents

**Implemented by**

- [Data & Analytics](../../../capabilities/data-analytics.md) — Amazon Bedrock AgentCore Runtime, Microsoft Foundry Agent Service and Google's Agent Runtime host agents that serve and call A2A.

<!-- relationships:end -->
