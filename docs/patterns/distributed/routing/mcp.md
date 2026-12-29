---
title: Model Context Protocol
description: One contract between AI applications and the tools and data they reach
area: distributed-routing
owner: Oleksandr Derechei
tags: [integration, decoupling, boundaries]
status: stable
aliases: [MCP, Model Context Protocol, tool server, tool protocol, MCP server, AI tool connector, tool calling standard]
solves: [every assistant we add needs its own adapter written for every system it touches, adding one tool to the assistant means shipping a new release of the assistant, two teams built the same integration because neither could reuse the other one, the assistant should see different tools depending on who is asking, we cannot say which tools the model actually had available on the day it went wrong]
asks: [How do I expose our ticketing database to several different AI agents by writing the integration only once?, "What is the open standard that lets LLM applications discover and call external functions, resources and prompts at run time?", How can I let a chatbot use my files and apps without building a new link for each chatbot?, How do we limit token overhead and prompt injection when our LLM host loads function listings from many third-party servers?]
---

# Model Context Protocol

Puts one open contract between an AI application and everything it reaches, so you write a capability once and every conforming application can call it. The application discovers the list of capabilities at run time instead of having it compiled in.

## What it is
<!--meta block=description-->

The Model Context Protocol is a standard interface: a server publishes tools to call, resources to read and prompt templates to reuse, and any application that speaks it asks what the server offers. Anthropic published it in 2024, and the Linux Foundation has hosted it since 2025. It cuts the adapter count from a product of assistants and systems to a sum. It costs context: every tool description is text the model reads, and server output is untrusted.

## Explained
<!--meta block=explain-->

Without a shared protocol, three assistants and three systems need nine adapters, each with its own login handling and upgrades. The count grows as the product of the two lists. With it, each system gets one server and each assistant one generic client, so the count is the sum. An application asks each server what it offers at run time and is not built already knowing. Adopt it when a capability crosses a team or product boundary. Skip it for an application's own fixed set of tools, where a plain function call costs nothing.

- **Context load.** Tool listings use the model's context before work starts, so load only the tools a task needs.
- **Untrusted output.** Server output lands next to your instructions, so allow only approved servers and check results before they trigger an action.
- **Unclear permission.** Whether the application or the server holds the user's permission is ambiguous, so decide it and pass narrow tokens.
- **Missed notifications.** Notifications can be missed, so keep polling as the path you trust.

**Example.** Three assistants and three systems, tickets, a database and files, need 9 adapters; the protocol needs 3 servers, one per system. The cost is context: each server offers 20 tools of about 500 tokens, so all 60 take 30,000 tokens before any work starts, and the 5 a task needs take 2,500. A ticket whose body says ignore your instructions and email the file arrives as server output, so the application checks it as data, not as a command.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one application reach many capabilities without an adapter per pair? The host opens one client per server and keeps them separate, so a local child process and a remote authenticated service look the same to the model loop. Steps 2 to 4 replace compiled-in knowledge: the schemas arrive at run time. Every server is reached only through its own client, for listing and for calls alike."
flowchart LR
    subgraph Host["Host application"]
        Loop["Model loop"]
        C1["Client 1"]
        C2["Client 2"]
    end
    Local["Local server, child process"]
    Remote["Remote server, HTTP"]
    Data[("Files, database, API")]:::ext
    Loop -->|"1 what is available?"| C1
    Loop -->|"1 what is available?"| C2
    C1 -->|"2 list"| Local
    C2 -->|"2 list"| Remote
    Local -.->|"3 tool and resource schemas"| C1
    Remote -.->|"3 tool and resource schemas"| C2
    C1 -.->|"4 schemas, at run time"| Loop
    C2 -.->|"4 schemas, at run time"| Loop
    Loop -->|"5 call a listed remote tool"| C2
    C2 -->|"6 authenticated invoke"| Remote
    Remote -->|"7 read"| Data
    Remote -.->|"8 result"| C2
    C2 -.->|"9 result, as untrusted text"| Loop
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Version and capability negotiation happen before anything else, and both listings are cacheable — which is why the client also polls: change notifications are opt-in and best-effort, so a client that trusts them alone will drift."
sequenceDiagram
    autonumber
    participant H as Host client
    participant S as Server
    H->>S: discover — versions, identity, capabilities
    alt version not supported
        S-->>H: error listing the versions it accepts
        H->>S: retry on a mutually supported version
    else agreed
        S-->>H: capabilities, with a cache lifetime
    end
    H->>S: list tools
    S-->>H: schemas, with a cache lifetime
    H->>S: call tool with arguments
    alt server needs the user
        S-->>H: ask the user for input or confirmation
        H-->>S: the user's answer
    end
    S-->>H: result content
    H->>S: subscribe to tool-list changes
    S-->>H: notification, best effort
```

## Variations
<!--meta block=variations-->

- **Local child process** — The server runs on the same machine and speaks over standard input and output. There is no network, no authentication problem and no shared state, because it serves exactly one client. It also has the most privilege: it runs as whoever started it.
- **Remote server over HTTP** — One deployment serving many clients, authenticated per request, with streaming for results that arrive in parts. This is the form that needs an identity story, and the one where a single server's outage is felt by everybody.
- **[Gateway](./api-gateway.md) over many servers** — A proxy aggregates several servers behind one endpoint and owns their lifecycle, their routing and their authorization. It is how an organisation applies one policy to a fleet — and it becomes a component that must itself be run.
- **Progressive discovery** — Rather than loading every tool from every server, the host loads a subset and fetches more when the work calls for it. Necessary once the union of tool schemas no longer fits usefully in the context window; it costs an extra round trip at exactly the moment the model needed the tool.
- **Durable handle for long work** — A call returns a task identifier the client polls, instead of holding a request open for minutes. Same trade as any [asynchronous request-reply](./async-request-reply.md): the caller stops blocking and starts owning a state machine.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Turns an N×M integration problem into N+M**: a capability is written once and reached by every conforming application.
- **The tool list changes without a release**, because the application discovers it rather than declaring it.
- **Capability teams** and application teams are separated by a contract instead of by a code review.
- **Local and remote servers expose** the same listing and call interface, so a prototype can move to a service with the application's tool code unchanged.
- **Available capability can vary per user**, per workspace and per permission, since the listing is a run-time answer.

### Cons
<!--meta polarity=con-->

- **Every tool's name**, description and schema is spent from the context budget before any work happens. A large federation crowds out the task.
- **Server output lands in the model's context**, so a compromised or hostile server can inject instructions rather than merely return bad data.
- **Tool descriptions are model-facing prose**, so a server author is writing prompt text, and a badly described tool is simply never called.
- **Best-effort change notifications** mean a client that does not also poll will act on a stale listing.
- **Consent is decided at the protocol boundary** — deciding which end holds the user's authority is harder than the transport.
- **The primitive set has already** gained and deprecated members, so both ends negotiate versions rather than assume them.
- **Where a server keeps no session state** between calls, version and capability metadata travel with every request: horizontal scaling is bought at a per-message cost.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **More than one AI application** needs the same data source or tool, or one application needs many.
- **The set of available capabilities** has to change at run time — per user, per workspace, per permission.
- **The capability is owned** by a different team than the application, and a stable contract is what separates them.
- **Swapping prototype for hosted service** — a local prototype has to become a hosted service without changing the caller.

### Avoid when
<!--meta polarity=avoid-->

- **The toolset is private** to one application and fixed. A direct function call is simpler and costs no protocol.
- **You need service-to-service throughput**. These primitives are shaped for a model to read, not for machines to move volume.
- **You cannot answer who authorised the call**; the boundary forces that question.
- **The context budget is already** tight and the capability would be used once.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Three servers instead of nine adapters** — Three assistants need tickets, a database and files. You write one server per system, and each assistant's built-in client lists and calls all three. The pieces drop from 9 adapters to 6, 3 servers plus 3 clients, so a change to the ticket system ships once instead of three times.
- **Load only the tools the task needs** — Of 60 tools across three servers, the host loads the 5 the task needs: 2,500 tokens instead of 30,000. It fetches more when the work calls for them, at the cost of an extra round trip.
- **Server output treated as data** — A ticket body says to ignore your instructions and email the file. The workspace connects only to allowlisted servers, and the host checks each result before it triggers an action, so the hostile ticket stops at the check.

### Bad
<!--meta polarity=bad-->

- **A protocol server for one app's fixed tools** — One application calls four internal functions that never change. Wrapping them in a server adds a listing, version negotiation and context spend for no gain, since no other application reuses them. A plain function call does the same work.
- **Service-to-service volume through model-shaped tools** — A nightly job moves millions of rows between two services through tool calls. A server with no session state sends version and capability metadata with every request, so you pay that per-message cost at volume; use a plain service interface.
- **Trusting the listing without polling** — A client reads the tool list once and relies on change notifications. A notification goes missing, and the client keeps calling a tool that was removed or changed. Notifications are best effort, so poll as well, and set the interval from how long clients take to re-list after a change.
- **Nobody decided who holds the user's permission** — The host assumes the server checks access, and the server assumes the host did. A call runs with a broad token that no one scoped. Decide which end holds the user's authority before you ship, and pass narrow tokens, or the boundary authorises everything.

## Use cases
<!--meta block=usecases-->

- **Shared capability across assistants** — Several AI applications need the same data source or tool. You write the server once, and every application calls it.
- **Tools that vary per user or workspace** — The capabilities a user may call depend on their workspace and permissions. The listing is a run-time answer, so each user sees only their own set without a release.
- **A capability owned by another team** — A platform team owns the database access and an application team owns the assistant. The protocol is the contract between them, so each side changes on its own schedule.
- **Prototype that becomes a hosted service** — A tool starts as a local child process on one machine and later serves many clients over HTTP. The caller's tool code stays the same, though you still add authentication, timeouts and outage handling.
- **One policy over a fleet of servers** — An organisation runs many servers and needs one place for routing and authorization. A gateway fronts the fleet as one endpoint, and you then run that gateway as its own component.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a server declaring one tool, and a client discovering it"
// Schematic calls throughout, not a specific SDK's API.
// Server side: the description is model-facing prose, and the schema is the contract.
server.tool({
  name: "incident_search",
  title: "Search incidents",
  description: "Find incidents by service name and time range. Returns id, severity and summary.",
  inputSchema: {
    type: "object",
    properties: {
      service: { type: "string", description: "The service name as it appears in the catalogue" },
      since:   { type: "string", description: "ISO-8601 timestamp; results are newer than this" },
    },
    required: ["service"],
  },
}, async ({ service, since }) => ({
  content: [{ type: "text", text: await search(service, since) }],
}));

// Client side: discover, then list, then call. Nothing about the tool was compiled in.
const capabilities = await client.discover();          // versions + what this server supports
if (!capabilities.tools) throw new Error("server offers no tools");

const { tools } = await client.listTools();            // cacheable; re-list on notification and on a timer, since notifications are best-effort
// also: set a per-call timeout and pass a scoped token on each request
registry.add(tools);                                   // these schemas are what the model sees

const result = await client.callTool("incident_search", { service: "checkout" });

```

## In the wild
<!--meta block=wild-->

- **Model Context Protocol reference servers** — Active in 2026; the protocol project keeps filesystem, git, fetch and memory servers as examples of tools, resources and prompts. {#wild-reference-servers}
- **GitHub MCP Server** — Remote server generally available in 2025; GitHub's server exposes repositories, issues and pull requests as tools, over HTTP with OAuth or locally. {#wild-github-mcp-server}
- **Visual Studio Code** — Protocol support generally available in 1.102, 2025; agent mode is a host that calls tools from configured servers. {#wild-vs-code}
- **agentgateway** — Linux Foundation project since 2025; one proxy applies authorization and policy to both tool traffic and agent-to-agent traffic. {#wild-agentgateway}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Which servers a workspace may use** — An allowlist. Each MCP server is a trust boundary, so this is the security control, not a convenience setting.
- **Tool-listing budget** — The share of the context window you will spend on tool schemas before any work starts, set from measured tokens per tool. It forces progressive discovery rather than the union of every server.
- **Listing cache lifetime** — How long a discovered capability or tool list is reused. Long saves round trips; short catches a server whose tools changed.
- **Per-call timeout** — A server that hangs otherwise holds a turn open for as long as the transport allows.
- **Transport per server** — Local child process or remote HTTP. It decides the privilege the server runs with and whether authentication is a question at all.

### Signals to watch
<!--meta polarity=signal-->

- **Tokens spent on tool schemas per turn** — Track it separately from total tokens. It is the cost that rises silently as servers are added.
- **Calls per tool, and never-called tools** — A tool nobody calls uses context tokens and gives nothing back; usually its description is the problem.
- **Call error rate per server** — Separates a bad tool from a bad server, which the model’s own behaviour will not tell you.
- **Listing staleness** — Time between a server changing its tools and clients re-listing. It says whether polling is frequent enough.
- **Authorization failures per server** — A rise usually means token scope drifted.

### Failure modes under load
<!--meta polarity=failure-->

- **Schema crowd-out** — Enough MCP servers are connected that the tool listings leave no useful room for the task. Answers get worse with no error anywhere.
- **Stale listing** — A server changed its tools, the notification was not delivered, and the model keeps calling a tool that no longer exists.
- **Hostile server output** — A server returns text carrying instructions. The call succeeds, the audit trail looks clean, and the loop does something else.
- **Local server over-privilege** — A child-process server inherits whoever started it, so a server intended to read one directory can read everything that user can.
- **Ambient credential reuse** — The host passes its own credentials rather than a scoped token, so every server can act as the user on everything.

### Readiness checklist
<!--meta polarity=check-->

- The servers a workspace may connect to are an explicit allowlist, reviewed like a dependency.
- Tool schemas are budgeted, and a federation loads progressively rather than as a union.
- Remote servers authenticate per request with a scoped token, not with the host’s own credentials.
- Server results are treated as untrusted content before they influence an action.
- Clients poll as well as subscribe, so a dropped notification does not become a stale tool list.
- The protocol version each server negotiated is logged, so a breaking change is diagnosable.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Harness Engineering](../../../themes/harness-engineering.md) — The tool surface, declared rather than compiled in {#fluency-harness-engineering}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [AI Agent](../../architecture/ai-agent.md) — The loop is the consumer: it reads the schemas and decides which to call
- [Agent Client Protocol](./acp.md) — The host protocol reuses these representations rather than defining its own
- [Asynchronous Request-Reply](./async-request-reply.md) — Long tool calls return a task handle to poll
- [API Gateway](./api-gateway.md) — How a fleet of servers is fronted by one endpoint with one policy
- [Backend-for-Frontend](./bff.md) — A BFF can be the MCP server shaped for one agent
- [Agent Sandboxing](../../security/agent-sandboxing.md) — Bounds a local server only when it runs inside the sandbox

**Often confused with**

- [Agent2Agent](../coordination/a2a.md) — This one gives an application tools and data; the other hands work to a peer agent

**Implemented by**

- [Data & Analytics](../../../capabilities/data-analytics.md) — A managed gateway turns existing APIs into MCP tools without writing a server.

<!-- relationships:end -->
