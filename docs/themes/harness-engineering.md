---
title: Harness Engineering
description: Everything around the model is the part you own and can change
area: themes-shaping
owner: Oleksandr Derechei
tags: [machine-learning, isolation, validation]
status: stable
aliases: [agent harness, harness design, agent runtime, agent scaffolding, guides and sensors]
asks: [How do I make a coding agent more reliable when I cannot train or swap the LLM behind it?, "What is the discipline of building the instructions, tools, sandbox and checks that surround an LLM agent?", Why does the same AI do great work for another team and poor work for mine?, "Our agent passes tests but solves the wrong ticket; should we invest in prompts, linters, a judge or permission gates?"]
---

# Harness Engineering

The model is a dependency you did not write and cannot change. Everything else is yours: what it is shown, what it can do, how its work is checked, and what survives when the window fills.

## The question
<!--meta block=description-->

Two teams run the same model on the same task and get very different results. The reason: an agent is a model plus a harness, the instructions, tools and checks around it. This theme asks where to spend effort when the model is rented. Guides act before the model does and improve the quality of the first attempt; sensors act after and let it self-correct. A sandbox limits what its actions can reach.

## Explained
<!--meta block=explain-->

A harness is everything around a rented model: the instructions, tools and files you give it, plus the checks on what it produces. Sensors are the build, the tests or a reviewer. Automatic checks come in two kinds. A deterministic check catches syntax errors and broken tests but cannot see that the agent solved the wrong problem, unless a test states the goal. A check that asks a second model to judge can sometimes see that. Start with cheap checks and guides, and add a judging check where a wrong answer is costly. A custom harness pays back per repetition, so for one-off tasks use a ready-made agent, but keep a sandbox and a limit on its turns. Anthropic's 2025 harness for long-running agents is one public case: a progress file and the git history carry work across context windows.

- **Human fatigue.** People approve without reading once prompts are constant, so prompt rarely and only on real risk.
- **Judge cost.** A judging check adds a model call and varying answers, so run it only where a wrong answer is costly.
- **Drift.** Old guides and sensors can contradict each other, so re-run the evaluation suite after every harness change and review them on a schedule.

**Example.** An agent fixes 100 issues a week. A 20 s test run per fix costs 2,000 s, about 33 minutes, and catches broken code. But 10 fixes pass the tests and solve the wrong problem. Judging all 100 costs 100 model calls, and how many of the 10 it flags is a rate to measure. Approving every fix means 100 prompts; assume reviewers stop reading by the 30th. Instead the agent is sandboxed to the repo and a human approves only a write outside it, assumed 3 times a week. The sandbox cuts prompts and damage, but the 10 wrong-problem fixes still pass. Add the judging check if the wrong fixes it catches do more harm than 100 calls cost.

## The tradespace
<!--meta block=tradespace-->

The first axis is what a check costs against what it can see. Deterministic checks are cheap and repeatable: milliseconds for a syntax check, seconds for a few tests, minutes for a large suite. The fast ones can run every turn. None can tell you the agent solved the wrong problem, unless a test states the goal. Judging checks can sometimes tell, and each costs a model call. The split into guides and sensors comes from Birgitta Böckeler's 2026 harness-engineering article on martinfowler.com, which calls deterministic checks computational and judging checks inferential.

The second axis is autonomy against confidence. Asking a human is trustworthy and slow. It also degrades: past a certain rate people approve without reading. Not asking means that no person reviews each action. The sandbox must then limit what a harmful action can reach, and the acceptance check must catch wrong results. The sandbox has a price too: someone sets it up and maintains its rules. A rule that is too strict blocks legitimate work, such as a build that downloads from a new site.

The third axis is build cost against how often the task repeats. A custom harness costs engineering time and pays back per repetition. A one-shot task rarely repays the build time, and a job that runs weekly across a shared codebase repays it run by run. Legacy code with weak tests most needs a harness, and is where one is hardest to build.

The fourth axis is drift. Guides and sensors accumulate, and in time two of them can disagree. No error reports it, but a lower score in the evaluation suite or a scheduled review can show it. Treat the harness as a system to maintain, not configuration you write once.

The fifth axis is reach against cost. Each source or protocol that you connect gives the agent more to use, and each has a price. [Retrieval-Augmented Generation](../patterns/ml/rag.md) costs the pipeline that keeps the index current. [Agent Memory](../patterns/ml/agent-memory.md) costs upkeep: a stale fact is recalled as confidently as a current one. [Model Context Protocol](../patterns/distributed/routing/mcp.md) costs window space: each loaded tool description takes some before the work starts. The [Agent Client Protocol](../patterns/distributed/routing/acp.md) costs rework: the protocol started in 2025 and still changes. The [Agent2Agent protocol](../patterns/distributed/coordination/a2a.md) costs debuggability: you debug a failed delegated task from its state and messages, not from the other agent's trace.

```mermaid caption="Where does a harness act on the agent loop? Guides act before it and sensors after it. Arrows 1 and 5 are where you fix a recurring mistake: add a missing guide or sensor, or settle two that disagree. If that fails, the limit can be the model. Arrows 6 and 7 carry work that outlasts one context window."
flowchart LR
    G["Guides — instructions, conventions, tool surface"]
    L["The loop"]
    W["Workspace and tools"]
    S["Sensors — build, tests, review"]
    P[("Durable progress — files, commits, task list")]
    G -->|"1 shape the attempt"| L
    L -->|"2 action, inside the sandbox"| W
    W -->|"3 result"| L
    W -->|"4 artifact"| S
    S -->|"5 verdict"| L
    L -->|"6 write what must survive"| P
    P -->|"7 reseed the next window"| L
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [AI Agent](../patterns/architecture/ai-agent.md) {#tour-ai-agent}

Start here: every other step is a decision about this loop. Reason, act, observe, repeat until a stop condition fires. The stop condition, the tool list and the transcript are harness, not model. A turn cap and a token cap set in the runtime are stop conditions the model cannot skip.

**Runs as:** LangGraph, Claude Agent SDK, Pydantic AI, smolagents.

### [Model Context Protocol](../patterns/distributed/routing/mcp.md) {#tour-mcp}

The guides start with what the agent may do at all. A server offers its tools through one protocol, and the application that runs the agent asks each connected server for its list. So the list can differ per user and per workspace, with no new release of the agent. Connect only servers you trust: a server's output enters the prompt and can carry hostile instructions. Limit the credentials you give a server, because it can act with them.

**Runs as:** Model Context Protocol reference servers, Azure API Management, GitHub MCP Server, Apigee, Visual Studio Code.

### [Agent Client Protocol](../patterns/distributed/routing/acp.md) {#tour-acp}

The editor starts the agent as a subprocess and talks to it over JSON-RPC, so one contract replaces an integration per editor. It covers sessions, prompt turns, file access, terminal commands and permission requests. It is a channel, not a boundary: the agent can open files directly, with your rights. Enforce the boundary with a process sandbox.

**Runs as:** Zed, Goose, JetBrains AI Assistant, Agent Client for Obsidian.

### [Agent2Agent](../patterns/distributed/coordination/a2a.md) {#tour-a2a}

One agent sends a message, and the other can open a task for it, with an identifier and a status that the caller can read. Both ends can send more messages against the task, so a long delegation can pause for input from the user and stay interactive.

**Runs as:** Google Agent Development Kit, Amazon Bedrock AgentCore Runtime, Microsoft Foundry Agent Service, agentgateway.

### [Context Engineering](../patterns/ml/context-engineering.md) {#tour-context-engineering}

This is the second kind of guide: it controls what the agent can see while it decides. A long session can lose its goal as early instructions fade or leave the window. Compact the history but keep the goal; compaction loses detail. Clear old tool results, and load files only when needed.

**Runs as:** Claude Code auto-compact, Claude API context editing, Aider repo map.

### [Retrieval-Augmented Generation](../patterns/ml/rag.md) {#tour-rag}

An index over your documents is searched at request time and its passages go into the prompt, so an answer can cite its source. Changing the corpus is an ingestion job rather than a training run. The index is a copy: when a document changes, the copy is old until the next ingestion.

**Runs as:** Weaviate, pgvector, Perplexity, Amazon Bedrock Knowledge Bases.

### [Agent Memory](../patterns/ml/agent-memory.md) {#tour-agent-memory}

Work that runs longer than one window needs continuity that is not the transcript. Distilled facts, a progress file and the commit history all give it, because they outlast the session. The next session reads them to reconstruct where it is.

**Runs as:** ChatGPT Memory, Letta, Mem0, Cognee, Claude Code auto memory.

### [Agent Sandboxing](../patterns/security/agent-sandboxing.md) {#tour-agent-sandboxing}

Neither a guide nor a sensor: this boundary is enforced below the agent on each action, whatever the model was told. With the boundary declared, routine work can run without a prompt, so the few prompts that remain get read.

**Runs as:** Claude Code sandbox, OpenAI Codex CLI, Docker Sandboxes, E2B.

### [Evaluation](../patterns/ml/evaluation.md) {#tour-evaluation}

These are the sensors. Inside a run, gate output on the build and tests, and add a judging check where a wrong answer is costly. Across runs, a harness change alters a non-deterministic system, so a suite you can rerun is how you show whether it helped. Run the whole agent on a fixed set of tasks, more than once, and score it; you pay for every run. Inspect or MLflow runs that suite. Use scikit-learn or TensorFlow Model Analysis to score the judging check against labels from your reviewers, which shows how far to trust it. If the agent serves many users, an A/B test, as on Spotify Confidence, compares two harness versions live.

**Runs as:** scikit-learn sklearn.metrics, TensorFlow Model Analysis, MLflow mlflow.genai.evaluate, Inspect, Spotify Confidence.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Signal | Reach for |
| --- | --- | --- |
| To bound what one run may spend before it is stopped | Cost per task climbing | [AI Agent](../patterns/architecture/ai-agent.md), with a turn and token budget in the runtime, never in the prompt |
| One agent usable in many editors, maintained once | Every editor needs its own plug-in for the agent | [Agent Client Protocol](../patterns/distributed/routing/acp.md) |
| To vary what the agent can do per user or workspace | One tool list for everybody | [Model Context Protocol](../patterns/distributed/routing/mcp.md) |
| Quality to hold across a long session | Early instructions stop being honoured | [Context Engineering](../patterns/ml/context-engineering.md) |
| Answers that must come from your documents, with a source | Answers are invented and cite nothing | [Retrieval-Augmented Generation](../patterns/ml/rag.md) |
| A long job done by an agent another company runs, with questions halfway | The other team's agent is a black box | [Agent2Agent](../patterns/distributed/coordination/a2a.md) |
| Work to continue across a window boundary | Every session starts blank | [Agent Memory](../patterns/ml/agent-memory.md) |
| Autonomy without handing over the machine | Approval fatigue | [Agent Sandboxing](../patterns/security/agent-sandboxing.md) |
| To stop a wrong answer before anyone relies on it | Nothing checks the agent's "done" | [AI Agent](../patterns/architecture/ai-agent.md), done only when the tests pass, plus a judging check ([Evaluation](../patterns/ml/evaluation.md)) where errors are costly |
| To know whether a harness change helped | Some people say it helped, others say it did not | [Evaluation](../patterns/ml/evaluation.md) |
| A fixed, repeatable order of steps | The same steps run in the same order every time | [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md), instead of a loop |
| The number and order of steps to depend on what earlier steps find | Each result decides the next step | [AI Agent](../patterns/architecture/ai-agent.md) |

## Related areas
<!--meta block=siblings-->

- [Continuous Delivery](./continuous-delivery.md) — How to release a change safely once the agent's work passes its checks.
- [Observability](./observability.md) — How to record and query the traces of a run; this page covers what to change after you read them.
- [Gen AI at Scale](./genai-scale.md) — How to serve many requests at once when you host the model yourself; this page assumes a rented one.
- [Auth and Access](./auth-and-access.md) — Permissions across services; the sandbox here limits one agent.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Gen AI at Scale](./genai-scale.md) — How to serve the model efficiently when you host it yourself

<!-- relationships:end -->
