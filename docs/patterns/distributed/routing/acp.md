---
title: Agent Client Protocol
description: One contract between a coding agent and whatever application hosts it
area: distributed-routing
owner: Oleksandr Derechei
tags: [integration, decoupling, boundaries]
status: stable
aliases: [ACP, Agent Client Protocol, editor-agent protocol, coding agent protocol]
solves: [we maintain the same coding assistant as three separate editor plug-ins, our editor can only offer the one assistant we integrated first, the assistant writes files directly and does not see the edits I have not saved yet, developers want to change assistant without changing editor and cannot]
asks: ["How do I make my AI programming agent work in Zed, JetBrains and other editors without separate extensions?", What is the standard that lets any code editor start any AI programming agent and exchange messages with it?, Is there a common way for any code editor to talk to any AI helper that writes code?, "Which protocol has the IDE spawn the agent as a subprocess, serve unsaved buffers and show permission prompts?"]
---

# Agent Client Protocol

Separates a coding agent from the editor that runs it. It standardises what an agent needs from a host: a session, a prompt turn, file access, a terminal and permission requests.

## What it is
<!--meta block=description-->

An agent that edits code needs a plug-in for each editor. The plug-ins become different from each other over time, and many editors support only the first agent they integrated. The agent client protocol defines a small set of messages between an editor and an agent it starts as a subprocess. One agent then runs in any editor that speaks it, and permission requests go to the editor, where the person is.

## Explained
<!--meta block=explain-->

The editor starts the agent as a subprocess, and the two exchange a small set of agreed messages. They cover starting a session, running a prompt turn, reading and writing files, running a terminal command and asking permission. A file read the agent routes through the editor returns the editor's unsaved text. The protocol does not stop the agent reading disk or running commands itself, so enforce limits with [agent sandboxing](../../security/agent-sandboxing.md). Choose the Agent Client Protocol over a plug-in per editor when the agent must run in several editors and the integrations are already diverging. To give an agent tools and data, use a tool protocol such as [Model Context Protocol](mcp.md) (MCP) instead.

- **Extra round trips.** Every routed file read is a trip to the editor. Read only the files you need; a cached copy misses later edits.
- **Lowest common denominator.** Keep a native extension for what only one editor can do.
- **Spec still moving.** Launched by Zed in 2025, now in dozens of agents, still changing; keep the agent core independent, the protocol an adapter.

**Example.** A coding agent must support 3 editors. As plug-ins that is 3 codebases; over the protocol it is 1 agent. You edit app.ts but have not saved. The agent asks the editor to read app.ts and receives your unsaved text, so its edit applies to what you see. An edit based on the disk copy would have overwritten your change. It then asks permission to run npm test, and the editor shows you a prompt. The cost shows on large turns. Reading 30 files one by one at an assumed 5 ms a round trip takes 150 ms. Reading only the 10 files the change needs takes 50 ms.

## How it works
<!--meta block=structure-->

```mermaid caption="Why does every arrow go through the editor? Because the editor is the component with a human in front of it. When the agent routes reads, changes and commands through the host, its unsaved buffers stay authoritative and the person makes each permission decision. The protocol does not forbid the agent going to disk or a shell directly, so enforcement belongs to a sandbox."
flowchart LR
    Dev["Developer"]
    Editor["Host application, the client"]
    Agent["Agent subprocess"]
    Files[("Workspace")]
    Term["Terminal"]
    Dev -->|"1 prompt"| Editor
    Editor -->|"2 prompt turn over stdio"| Agent
    Agent -->|"3 read this file"| Editor
    Editor -->|"4 buffer contents"| Agent
    Agent -->|"5 ask permission, for an edit or a command"| Editor
    Editor -->|"6 may I?"| Dev
    Dev -->|"7 approve"| Editor
    Editor -->|"8 option chosen"| Agent
    Agent -->|"9 write this file, or run this command"| Editor
    Editor -->|"10 write"| Files
    Editor -->|"11 run, return output"| Term
```

```mermaid caption="How does the agent get a file or a permission during a turn? Capability negotiation comes first, so neither side assumes a feature the other lacks. A refusal is an ordinary result, not an error, so the agent can revise its approach."
sequenceDiagram
    autonumber
    participant E as Editor
    participant A as Agent
    E->>A: initialize — protocol version, what this host supports
    A-->>E: what the agent supports
    E->>A: new session for this workspace
    E->>A: prompt
    loop the turn
        A-->>E: streamed content, in markdown
        alt needs a file
            A->>E: read request
            E-->>A: contents, including unsaved edits
        else wants to change something
            A->>E: permission request with the diff
            alt approved
                E-->>A: selected an allow option
                A->>E: write request
            else declined
                E-->>A: selected a reject option
            end
        end
    end
    A-->>E: turn complete
```

## Variations
<!--meta block=variations-->

- **Editor-hosted subprocess** — The baseline and the only fully specified form. The editor starts the agent, owns its lifetime, and talks to it over standard input and output. It needs no network and no ports. An agent can still require a login before it opens a session, and one agent process cannot be shared between two windows.
- **Non-editor host** — Any application with a document surface can implement the client role. A notes application or a review tool then runs the same coding agents an integrated development environment (IDE) does, with no change to the agent.
- **Remote agent** — The agent runs elsewhere and the transport becomes a network connection. The protocol still lists a remote transport as work in progress, so do not plan on it today.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One integration per side** instead of one per pair: the agent author stops shipping a plug-in per editor, and the editor stops favouring one agent.
- **The host answers each request the agent sends it**: routed reads return unsaved edits, and permission requests reach the person.
- **Developers can change agent without changing editor**, and the reverse, so neither choice locks in the other.
- **Markdown as the content format** means any host can render a turn without agreeing on a rich-text model.
- **Reusing the tool protocol's representations** where they fit keeps the two ecosystems compatible rather than parallel.

### Cons
<!--meta polarity=con-->

- **Conformance says nothing about quality**. A conforming agent can be a poor one, and the protocol gives a host no way to tell.
- **Reusing another protocol's types couples the two**: a change there becomes a change here.
- **A subprocess over standard input and output** ties the agent's lifetime to one window, so several clients cannot share one agent process.
- **A lowest-common-denominator surface gives up** editor-specific affordances that a native plug-in could use.
- **Mediating every file read and write** through the client adds a round trip to operations an agent performs many times per turn.
- **Mediation is voluntary**: the agent process keeps its own disk and shell access and asks permission when it chooses, so pair it with a sandbox.
- **A moving specification**: launched in 2025, it is now in dozens of agents and editors and still changes. A revision can mean rework on both sides.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **An agent should run** in more than one host application and the per-host integrations are already diverging.
- **A person must answer permission requests** in the editor, and a sandbox can block what the agent does without asking.
- **You are building the host** and want to offer a choice of agents without endorsing one.

### Avoid when
<!--meta polarity=avoid-->

- **Tools and data are the need.** Use the [Model Context Protocol](./mcp.md) (MCP), which the Agent Client Protocol reuses rather than replaces.
- **The two parties are peer agents**, not a host and an assistant. Delegation between peers is [Agent2Agent](../coordination/a2a.md).
- **One editor is the only target** and its own extension API already does everything you need.
- **The interaction is not human-facing**, since the permission model assumes someone is there to answer.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One agent serves three editors** — Your coding agent must support 3 editors. As plug-ins that is 3 codebases, each drifting on its own schedule. Over the protocol it is 1 agent, and each editor supplies the same small surface.
- **The editor asks before a command runs** — The agent wants to run npm test. It sends a permission request to the editor, and the editor shows you a prompt. You approve or refuse before npm test runs. The protocol does not force an agent to ask, so a sandbox must stop one that does not.
- **A notes application hosts the same agent** — A notes application wants the coding agents developers already run in their IDE. It implements the client role once instead of asking each agent author for a plug-in. Each agent runs unchanged, because the host supplies the same small surface an editor does.

### Bad
<!--meta polarity=bad-->

- **Using it to give the agent tools and data** — You want the agent to query a database or call a service. That is the job of a tool protocol such as MCP, which this one reuses rather than replaces. Build capabilities here and you duplicate a layer the other protocol already defines.
- **Delegating work between peer agents** — Two independent agents hand tasks to each other, with no host and no assistant. This protocol assumes an application hosting an agent with a person present. Delegation between peers is Agent2Agent, so pick that instead.
- **Driving it from an unattended job** — A nightly job runs the agent with nobody watching. The permission model assumes someone is there to answer each request. With nobody to answer, each request waits, or a fixed rule answers it and no person checks the change.

## Use cases
<!--meta block=usecases-->

- **Your agent ships to several editors** — You maintain a plug-in per editor and the integrations already diverge. Write one agent against the protocol, and each editor that speaks it runs that agent.
- **You build an editor and want many agents** — You want to offer developers a choice of coding agents without endorsing one. Implement the client role once, and any conforming agent runs in your editor.
- **The person must see what the agent asks** — Your editor holds unsaved text and shows a prompt before an agent writes or runs something. File reads that the agent routes through the editor return the unsaved text. Add a sandbox, because the agent can also act without asking.
- **A non-editor tool wants coding agents** — A notes application or a review tool has a document surface. Implement the client role, and it runs the same coding agents an IDE does.
- **Developers switch agents but keep their editor** — Your team wants to try a new agent without retraining on a new editor. Over the protocol, changing one side leaves the other untouched, so neither choice locks in the other.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the host side: negotiate, log in, prompt, and answer every request"
// The host starts the agent and speaks JSON-RPC over its stdio. No ports, but the agent can require a login.
const agent = spawn(agentCommand, { stdio: ["pipe", "pipe", "inherit"] });
const rpc = jsonRpcOver(agent.stdin, agent.stdout);

// Negotiate first. Only baseline methods follow; check theirs.agentCapabilities before you use an optional one.
const theirs = await rpc.request("initialize", {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },  // offer only what you handle
});
if (theirs.protocolVersion !== 1) { agent.kill(); return editor.showError("This agent needs another protocol version."); }

// These handlers are where the host decides, for every request the agent routes through it.
const inWorkspace = (path) => {   // removes ".."; it does not follow symbolic links, so resolve those too
  if (!resolve(path).startsWith(workspaceRoot + sep)) throw new Error("path is outside the workspace");
  return resolve(path);
};
rpc.handle("fs/read_text_file", ({ path }) => editor.bufferOrDisk(inWorkspace(path)));   // returns { content }, unsaved edits included
rpc.handle("fs/write_text_file", ({ path, content }) => editor.applyToBuffer(inWorkspace(path), content));
rpc.handle("session/update", ({ update }) => editor.render(update));   // streamed text, tool calls and plans
rpc.handle("session/request_permission", async ({ toolCall, options }) => {
  const choice = await editor.askUser(toolCall, options);  // a human picks one of the agent's options
  return choice ? { outcome: { outcome: "selected", optionId: choice.optionId } } : { outcome: { outcome: "cancelled" } };  // a decline is a selected reject option; cancelled means the turn was cancelled
});

const open = () => rpc.request("session/new", { cwd: workspaceRoot, mcpServers: [] });
const { sessionId } = await open().catch(async (err) => {
  const login = err.code === -32000 && await editor.chooseLogin(theirs.authMethods);   // -32000: login required
  if (!login) throw err;
  await rpc.request("authenticate", { methodId: login.id });
  return open();
});

const { stopReason } = await rpc.request("session/prompt", { sessionId, prompt: [{ type: "text", text: userInput }] });
editor.endTurn(stopReason);   // end_turn, refusal, cancelled, …
```

## In the wild
<!--meta block=wild-->

- **Zed** — Created the protocol in August 2025 as its first host; the open specification ships client and agent libraries. {#wild-zed}
- **Goose** — An open-source coding agent in the protocol's public registry; the editor starts it as a subprocess with `goose acp`. {#wild-goose}
- **JetBrains AI Assistant** — Works with Zed on the protocol since October 2025; runs third-party coding agents from a registry or `acp.json`. {#wild-jetbrains-acp}
- **Agent Client for Obsidian** — Community plugin, active in 2026; a notes app in the client role, showing the protocol is not IDE-specific. {#wild-obsidian-agent-client}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Declared client capabilities** — Which of filesystem read, filesystem write and terminal the host offers. It caps what an agent can ask the host to do, not what its own process can reach.
- **Permission policy** — Which proposed actions are auto-approved and which always ask. It creates or avoids approval fatigue.
- **Agent process lifetime** — Whether the subprocess is per window, per session or per prompt. It decides how much state survives and how much memory is held.
- **Session working directory** — The root the session is scoped to, which is the coarse boundary before any finer permission check.

### Signals to watch
<!--meta polarity=signal-->

- **Permission prompts per turn** — The measure of whether the policy is usable. A high number means people will start approving without reading.
- **Filesystem round trips per turn** — Every routed read is a trip to the client, so the protocol’s overhead shows here.
- **Refusal rate** — How often the human declines. Consistently high often means the agent is proposing the wrong kind of change, not that the policy is wrong.
- **Agent process restarts** — A subprocess that keeps dying takes the session state with it.

### Failure modes under load
<!--meta polarity=failure-->

- **Stale buffer divergence** — The agent worked from a file on disk while the editor held unsaved changes. The diff then applies to text the developer does not see.
- **Prompt fatigue** — A policy that asks about everything trains the developer to approve everything. The prompts then look like protection and give little.
- **Orphaned subprocess** — The host exits without terminating the agent, leaving a process holding a workspace and a model connection.
- **Capability mismatch** — The agent assumes a capability the host did not declare and fails partway through a turn rather than at negotiation.

### Readiness checklist
<!--meta polarity=check-->

- Capabilities are negotiated before the first session, and the agent degrades rather than fails when one is absent.
- File reads return the editor’s live buffer, including unsaved changes.
- A refusal returns as a result the agent can act on, never as a protocol error.
- The permission policy is tuned so routine work does not prompt and consequential work always does.
- The host stops the agent subprocess on exit, and the agent exits when its input closes, which covers a host crash.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Harness Engineering](../../../themes/harness-engineering.md) — One protocol between a coding agent and whatever application hosts it. {#fluency-harness-engineering}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Model Context Protocol](./mcp.md) — ACP connects the agent to its host application; MCP gives the agent tools and data
- [Agent Sandboxing](../../security/agent-sandboxing.md) — The host mediates only what the agent routes through it; a sandbox enforces the rest

**Requires**

- [AI Agent](../../architecture/ai-agent.md) — ACP standardises how an agent is hosted, so there has to be an agent

**Often confused with**

- [Agent2Agent](../coordination/a2a.md) — ACP hosts an agent inside an application with a person present; Agent2Agent hands work between independent peer agents

<!-- relationships:end -->
