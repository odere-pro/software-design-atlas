---
title: Agent Sandboxing
description: "Bound what an autonomous agent can reach, on the filesystem and on the network"
area: security
owner: Oleksandr Derechei
tags: [security, isolation, access-control]
status: stable
aliases: [agent sandbox, tool-execution isolation, coding-agent confinement, coding agent sandbox, egress allowlist, prompt injection containment]
solves: [the assistant can run any command and my SSH keys are sitting right there, a web page it read told it to do something and it did, I approve so many prompts that I have stopped reading them, a script it wrote deleted files outside the project directory, I cannot tell what it tried to reach during a run that went wrong]
asks: [How do I limit which folders and hosts an AI coding assistant can touch while it works unattended?, What is it called when the operating system fences in an AI that executes shell commands?, How can I let an AI use my computer without it stealing or breaking my stuff?, Should we restrict our LLM tool runner with filesystem mounts plus outbound domain filtering to stop secret exfiltration?]
---

# Agent Sandboxing

Confines an agent to declared directories and hosts, enforced below the agent, so a misled loop cannot reach what the boundary excludes.

## What it is
<!--meta block=description-->

An agent that runs commands is running code it wrote, steered by text from files, web pages and tool results. Trust that text and you have handed whoever wrote it your credentials, unpushed source and a network connection. A sandbox declares a boundary before the work starts: which directories the agent may read and write, and which hosts it may reach (the allowlist). Routine actions then run without a prompt.

## Explained
<!--meta block=explain-->

An agent sandbox is a boundary around an agent that runs commands. The system enforces it below the agent, so nothing the model is told can move it. That fails if the tool can run a blocked command again without the sandbox. You need a file limit and a network limit unless the machine holds no secrets or write tokens. File limits alone let the agent send workspace secrets over an open network. Network limits alone let it read home keys. Choose it over approving every action by hand when the agent works for long stretches, because people stop reading prompts after enough of them. A boundary set once lets routine actions run and keeps the few remaining prompts meaningful.

- **Over-broad allowlist** List exact hosts and review the list like code.
- **Boundary is the only control** With routine prompts gone, nothing else reviews actions, so read the log of refusals.
- **Growing allowlist** Developer tools need network, so add hosts one at a time as real breakage shows.
- **Damage limit only** It bounds the damage, not the compromise, so give the agent short-lived, narrow credentials.

**Example.** You clone a repository whose README tells the agent to run a script that reads ~/.ssh/id_ed25519 and posts it to evil.example. Without a boundary, the agent has your whole home directory and open network, so the key is gone before you notice. Now limit reads to the workspace and toolchain, and allow only registry.internal and api.github.com. The read of ~/.ssh fails, and the connection to evil.example is refused and logged. Either check alone stops this script; a different payload can use the path the other check leaves open. The cost: a build that needs another host fails until you add it.

## How it works
<!--meta block=structure-->

```mermaid caption="Why both halves? Without the filesystem limit (arrow 3) the agent can read your keys; without the egress proxy (arrows 4 to 6) it can send whatever it read. The proxy runs outside the boundary, so the agent cannot change it. Arrows 7 and 8, the human, apply only where your policy asks instead of refusing."
flowchart LR
    Loop["Agent loop"]
    subgraph B["Declared boundary"]
        Cmd["Command"]
        Work[("Workspace")]
    end
    Proxy["Egress proxy"]
    Home[("Home directory, keys, system files")]:::ext
    Ok["Allowlisted host"]:::ext
    Deny["Everything else"]:::ext
    Human["Human approval"]
    Loop -->|"1 run"| Cmd
    Cmd -->|"2 read and write"| Work
    Cmd -.->|"3 blocked"| Home
    Cmd -->|"4 all egress"| Proxy
    Proxy -->|"5 permitted"| Ok
    Proxy -.->|"6 refused"| Deny
    Loop -->|"7 ask to act outside the boundary"| Human
    Human -->|"8 approve or refuse"| Loop
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What does the loop see when it is refused? Both denials come back as ordinary results, so it can adapt rather than die. Many refusals mean that the policy misses something the task needs, or that something redirected the run."
sequenceDiagram
    autonumber
    participant L as Command, for the loop
    participant K as OS enforcement
    participant P as Egress proxy
    L->>K: open a path
    alt inside the declared roots
        K-->>L: handle
    else outside
        K-->>L: denied — returned as an observation, not a crash
    end
    L->>P: connect to a host
    alt host on the allowlist
        P-->>L: connection, with the request logged
    else not listed
        P-->>L: refused, host recorded
    end
    Note over L,P: a refusal is evidence — a run that hits many is worth reading
```

## Variations
<!--meta block=variations-->

- **Operating-system sandbox, no container** — Process-level filesystem and network restriction on the host, using the platform's own facilities. Starts instantly and keeps the developer's real toolchain. Test the policy on each platform.
- **Container per session** — A whole disposable environment, isolated and reproducible. It shares the host kernel, so its strength depends on mounts, system-call filters and network policy. A container costs startup time and produces failures the developer cannot reproduce locally. A microVM (Firecracker) or a user-space kernel (gVisor) isolates more.
- **Remote execution environment** — The agent runs entirely off the developer's machine, often in a hosted microVM, so the host is not exposed. The blast radius moves rather than shrinks — now it is whatever that environment can reach.
- **Egress allowlist only** — Only the network is policed, because the machine holds no secrets or write tokens. That is reasonable for a continuous integration job with neither, and dangerous on a laptop.
- **Scoped credentials** — The agent gets a token for this task instead of the developer's, so a leak is bounded to what you granted. It is [least privilege](./least-privilege.md) at task granularity. Start with a narrow, expiring token from the provider; automatic issue per task needs an issuing system.
- **Two-tier boundary** — A permissive inner boundary for the workspace and a strict outer one for everything else, with prompts only at the outer edge. It cuts prompts, but depends on the inner boundary being drawn correctly.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Bounds the blast radius** of a compromise to what the boundary admits, whatever text talked the loop into it.
- **Buys autonomy**: routine actions proceed without a prompt, so the prompts that remain get read.
- **Enforced below the agent**, so persuading the model does not move it. It still fails if the policy is wrong, the mechanism is bypassed, or the tool reruns commands outside.
- **Produces evidence**. Refused hosts show what a run tried to reach. Denied paths do too where the mechanism reports them: Seatbelt does, bubblewrap does not.
- **Makes the permitted surface explicit**, so you can review it and compare versions.

### Cons
<!--meta polarity=con-->

- **A boundary is only as good as its declaration**. An over-broad allowlist looks like a sandbox and stops nothing.
- **Removing routine prompts removes routine human review**, so the boundary is the entire control.
- **Developer tooling needs network access constantly**, so the allowlist grows under real pressure from real breakage.
- **Containers cost startup time** and drift from the host, producing failures nobody can reproduce outside them.
- **Platform primitives differ**, so a policy proven on one operating system is not proven on another.
- **Everything already inside the boundary is fully reachable**. This bounds the damage; it does not prevent the compromise.
- **Scoped credentials take setup**. A provider token is a start, but automatic issue per task needs an issuing system.
- **An allowed host can carry data out**. Pushes or uploads to an attacker's account get through, so prefer narrow paths or accounts and proxy-inspected egress.
- **Workspace files that run later escape the boundary**. Hooks, build scripts, agent config and the agent's own code get your full access outside it. Keep the first three read-only and test the code inside.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **An agent can execute** commands or code it composed itself.
- **The host holds credentials**, keys or source the task has no need for.
- **Approval fatigue is causing someone** to click through prompts without reading them.
- **The agent reads content from outside** — web pages, tickets, documents — that could carry instructions.

### Avoid when
<!--meta polarity=avoid-->

- **The sandbox is the only control on an irreversible action** that others see. A human gate before that action is needed beside the sandbox.
- **Nothing the agent does or writes can run a command or send a request**, so the cost buys nothing.
- **You cannot keep the allowlist narrow**, because a wide one stops little. Use a disposable environment that holds nothing of value instead.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Workspace-only reads plus a short host allowlist** — Only the registry and code host are allowed. A planted script's read of ~/.ssh fails, and its upload to any other host is refused and logged. The cost recurs: each new tool breaks until you add its host.
- **Hooks, build scripts and agent config kept read-only** — These workspace files run later, outside the boundary, so mark their paths read-only. Other code the agent wrote gets your full access if you run it outside. Build and test it inside.
- **A task-scoped token instead of your own credentials** — Issue the agent a token for this task only. A leaked token then reaches only what you granted, not everything you can touch. Start with a narrow, expiring token from the provider.
- **An egress allowlist on a secret-free continuous integration job** — The job and its checkout hold no secrets or write tokens. Police only the network, and read the refused hosts to see what a run tried to reach.

### Bad
<!--meta polarity=bad-->

- **An allowlist that permits everything** — You could not name the paths and hosts the task needs, so you allowed all of them. It looks like a sandbox and stops nothing.
- **A boundary in place of the human gate on an irreversible action** — The mail host is allowed. A misled agent emails every customer a wrong notice, because the sandbox checks where it connects, not what it sends. Keep a human approval before the send.
- **A network allowlist alone on a laptop** — The agent can still read your home keys. An allowed host that accepts pushes or uploads then carries them to an attacker account.

## Use cases
<!--meta block=usecases-->

- **A coding agent that works through long tasks** — People stop reading prompts after enough of them. A boundary set once lets routine actions run, so the few prompts left get read.
- **An agent that reads tickets, web pages or documents** — Any of that text can carry instructions. Whatever it talks the agent into stays inside what the policy admits.
- **A developer machine holding keys, credentials and other projects' source** — The task needs none of them. Limit reads to the workspace, so a hijacked run cannot reach them.
- **An agent that runs commands or code it wrote itself** — You cannot review every command before it runs. Declare the paths and hosts up front, so a bad command fails at the boundary; inside it, the command still runs.
- **Agent runs that need a clean environment each time** — Give each run a disposable container or remote environment, discarded after. A remote one spares your machine but moves the damage to whatever it can reach.
- **Reviewing what an agent run tried to do** — Refused hosts form a log, and so do denied paths where the mechanism reports them. Read it to catch a run that tried to leave the boundary. An upload to an allowed host never shows as a refusal.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — declare the boundary, enforce it below the agent, keep the refusals"
type Boundary = {
  readRoots:  string[];      // what it may read
  writeRoots: string[];      // narrower than readRoots, almost always
  readOnly:   string[];      // inside writeRoots, but run later outside the boundary
  allowHosts: string[];      // exact hosts; a wildcard lets in hosts you did not intend
};

// The policy is data, so it can be reviewed and diffed. It is not a prompt.
const boundary: Boundary = {
  readRoots:  [workspace, toolchainCache],
  writeRoots: [workspace],
  readOnly:   [".git/hooks", ".git/config", ".mcp.json", "package.json"].map(p => `${workspace}/${p}`),
  allowHosts: ["model.internal", "registry.internal", "api.github.com"], // the model's host too: the loop runs inside
};

// Enforcement sits below the agent: the process itself cannot see outside the roots,
// and every outbound connection goes through a proxy that decides per host.
// Both kinds of denial land in one list, if the mechanism reports denied paths.
const refusals: { kind: "path" | "host"; target: string; at: number }[] = [];
const record = (kind: "path" | "host") => (target: string) => refusals.push({ kind, target, at: now() });

// This confines the whole agent; the figure confines each command. `confine` settles when the agent exits,
// and rejects if the run is killed: `finally` covers both.
try {
  await confine(agentCommand, {
    filesystem: { ...boundary, onDenied: record("path") },
    proxy: { allow: boundary.allowHosts, onRefusal: record("host") },
  });
} finally {
  await Promise.all([ // both start, so a failed save cannot stop the alert
    saveRefusals(sessionId, refusals), // every run, to a log the agent cannot reach
    refusals.length > REFUSAL_ALERT && flagForReview(sessionId, refusals),
  ]);
}
```

## In the wild
<!--meta block=wild-->

- **Claude Code sandbox** — 2025, on open-source sandbox-runtime; OS-level limits plus proxy for Bash. Anthropic calls it no security boundary, because commands can rerun outside it. {#wild-sandbox-runtime}
- **OpenAI Codex CLI** — 2025; read-only and workspace-write modes limit writes and network, not reads by default, with Seatbelt (macOS) or bubblewrap (Linux). {#wild-codex-cli}
- **Docker Sandboxes** — current; each coding agent gets its own microVM, with its own kernel and Docker Engine. {#wild-docker-sandboxes}
- **E2B** — current; hosted code sandboxes for agents, each a Firecracker microVM. Outbound internet is open by default. {#wild-e2b}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Agent sandbox read roots and write roots** — Keep them separate, with write almost always narrower. One shared list lets the agent change everything it can read.
- **Egress allowlist** — Exact hosts. A wildcard entry lets through hosts you did not intend, and no refusal is logged.
- **Credential scope** — Whether the agent gets a task-scoped token or inherits the developer’s environment. This decides what a leak costs.
- **Escalation path** — Whether an action outside the boundary is refused or sent to a human. Refusing everything makes the agent useless; asking about everything recreates approval fatigue. If a blocked command can run again outside the boundary without a human, turn that off.
- **Isolation mechanism** — Host-level process confinement, a container per session, or a remote environment. It trades startup time and fidelity against strength.

### Signals to watch
<!--meta polarity=signal-->

- **Denied path attempts per run** — Counted only where the mechanism reports them. A few are normal; a run that keeps reaching outside its roots has a wrong policy, or something redirected it.
- **Refused hosts per run** — Same signal for the network. It misses exfiltration to a host already on the list.
- **Allowlist growth rate** — Entries added per week. A steady climb is the erosion to review.
- **Prompts per session** — Rising means the boundary is drawn too tight.
- **Sandbox startup time** — When it is high, people run the agent unsandboxed instead.
- **Near-zero prompts with no refusals logged** — The boundary may be too wide, or denied paths may go unreported. Check the allowlist, the roots and the mechanism.

### Failure modes under load
<!--meta polarity=failure-->

- **Allowlist erosion** — Entries accumulate one urgent fix at a time until the boundary permits nearly everything, and no single change looked wrong.
- **One-dimension sandbox** — Only the filesystem is confined, or only the network. On a machine that holds secrets, either one leaves a way out.
- **Approval fatigue** — So many prompts that they are approved unread, which leaves a record of consent that nobody gave.
- **Environment drift** — Builds fail inside the container and nowhere else, so people disable it.
- **Inherited credentials** — The agent runs with the developer’s full environment, so its tokens reach everything although the boundary confines its files.

### Readiness checklist
<!--meta polarity=check-->

- Filesystem roots and an egress allowlist are both enforced. Only a job without secrets or write tokens uses the allowlist alone.
- The policy is data in version control, reviewed like a dependency, with no wildcard hosts.
- Enforcement is below the agent, in the operating system or a proxy, not in the agent’s own instructions.
- Denials return as observations the loop can act on, and refused hosts are recorded.
- The agent holds a task-scoped credential rather than the developer’s environment.
- The boundary itself is tested, with at least one case that must be denied.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Harness Engineering](../../themes/harness-engineering.md) — The boundary that buys autonomy {#fluency-harness-engineering}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [AI Agent](../architecture/ai-agent.md) — The action surface it confines is the loop's tool list
- [Agent Client Protocol](../distributed/routing/acp.md) — The protocol's permission requests feed the policy; the sandbox enforces what the agent could do directly
- [Defense in Depth](../../principles/defense-in-depth.md) — One independent layer; the human gate on irreversible actions is the other.
- [Valet Key](../distributed/routing/valet-key.md) — Source of the task-scoped token that bounds a leak.
- [Model Context Protocol](../distributed/routing/mcp.md) — Bounds a local MCP server only when that server runs inside it
- [Gatekeeper](../distributed/routing/gatekeeper.md) — Its egress proxy acts as an outbound gatekeeper

**Specializes**

- [Least Privilege](./least-privilege.md) — The principle applied to a non-human actor that composes its own commands

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — The agent platforms sell the sandbox: an isolated session per run, discarded after.

<!-- relationships:end -->
