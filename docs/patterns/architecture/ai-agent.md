---
title: AI Agent
description: "A model in a loop with tools, running until the goal is met"
area: architecture
owner: Oleksandr Derechei
tags: [machine-learning, composition]
status: stable
aliases: [LLM agent, ReAct loop, agent, agentic AI, agentic loop, autonomous agent, function-calling loop, tool-calling loop]
solves: ["the number of steps depends on what we find halfway through, so I cannot write the workflow", "our automation breaks the moment an error message, a schema or a page changes", "someone has to sit and babysit the script, answering one judgement call between every step", it says the job is done but nothing actually checked the result, each run costs more than the last and I cannot tell which part is spending it]
asks: [How do I let a language model choose which tool to call next and keep going until the tests pass?, "What do you call a program where a chatbot decides its own next step, acts, sees the result, and repeats?", How can I get a chatbot to do a whole job by itself instead of only answering my questions?, "How do I bound turns and token spend when an LLM keeps invoking tools, and verify completion externally?"]
---

# AI Agent

Give a language model a set of tools and call it in a loop. It picks the next action, your runtime executes it, and the result becomes input to the next turn. You stop deciding the order of the steps and start deciding when the loop is allowed to stop.

## What it is
<!--meta block=description-->

Some work cannot be written as a fixed workflow, because the next step depends on what the last one found. An agent lets a language model decide that order. Your program supplies the tools, and the model picks one each turn or says the goal is met. Your runtime runs the call, adds the result, and asks again. You design what the model sees, what it may do, and how you know it finished.

## Explained
<!--meta block=explain-->

An AI agent is a loop. A language model sees everything that has happened so far, then either asks your program to run a tool or says the goal is met. Your program runs the tool, adds the result to the transcript, and calls the model again. The transcript is the running record of everything so far. Choose it over a fixed [workflow](../distributed/coordination/workflow-orchestration.md) only when two things hold. The number and order of steps cannot be known in advance, and the environment answers back, such as a compiler or a test run. Otherwise you pay for unpredictable runs and a transcript re-sent on every turn.

- **Cost outruns the work.** Each turn re-sends the whole transcript, so summarise old turns and keep bulky output in files.
- **Self-reported success.** End the loop only when an outside check passes, such as a green build.
- **Hostile tool results.** Limit what tools can do and keep irreversible actions behind a person.
- **Fading instructions.** Keep the goal in a file the model re-reads each turn.

**Example.** An agent fixes a failing build. It starts with 2,000 tokens of instructions and adds 1,500 tokens per turn, the call and its output. Every turn re-sends everything so far. After 10 turns the model has read 10 × 2,000 + 1,500 × (0 + 1 + … + 9) = 87,500 tokens. Write test output to a file and keep 300 tokens per turn, the call and a summary. That cuts the total to 20,000 + 300 × 45 = 33,500. The loop stops only when \`make test\` exits 0, or at 15 turns, so a model that claims success early is sent back. The cost is that re-reading a file takes a turn of its own.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one goal become an unknown number of steps? The runtime owns the loop: it re-sends the growing transcript at step 2, executes each call it allows at step 4, adds the result at step 7, and alone decides when the loop has ended. The model never touches the world directly. Everything it does passes through the tool surface you defined."
flowchart LR
    Caller["Caller"]
    subgraph Loop["The agent loop"]
        Runtime["Runtime"]
        Transcript[("Transcript")]
    end
    Model["Language model"]:::ext
    Tools["Tool surface"]
    World[("Files, services, network")]:::ext
    Caller -->|"1 goal"| Runtime
    Runtime -->|"2 transcript and tool schemas"| Model
    Model -->|"3 tool call or final answer"| Runtime
    Runtime -->|"4 invoke"| Tools
    Tools -->|"5 effect"| World
    Tools -->|"6 result"| Runtime
    Runtime -->|"7 add the result, repeat from 2"| Transcript
    Runtime -->|"8 answer once the stop condition fires"| Caller
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does each turn end? Two branches stop the run: a reached limit returns the partial work, and a passed outside check returns the answer. The other three send the model an observation, so it can correct itself."
sequenceDiagram
    autonumber
    participant R as Runtime
    participant M as Model
    participant T as Tool
    R->>M: transcript and tool schemas
    loop until a branch stops the run
        M-->>R: tool call, or a claim that it is done
        alt turn, token or repeat limit reached
            R-->>R: stop, return partial work
        else done, and the outside check passes
            R-->>R: stop, return the answer
        else done, but the outside check fails
            R->>M: what failed, as an observation
        else guard refuses the call
            R->>M: refusal, as an observation
        else executed
            R->>T: invoke with model-supplied arguments
            T-->>R: result, or error text
            R->>M: enlarged transcript
        end
    end
```

## Variations
<!--meta block=variations-->

- **Single loop, flat tool list** — One model, one transcript, every tool visible at every turn. Cheapest to build and to reason about, and the right starting point. It stops working when the tool list grows past what the model chooses between reliably, or when the transcript outgrows the context window.
- **Plan then execute** — A first turn writes the step list as an artifact; later turns work against it and update it. Re-reading the plan each turn makes drift from the original goal visible instead of gradual. You pay one extra model call, and you inherit any plan that was wrong from the start.
- **Supervisor and workers** — One coordinating loop whose tools are other loops. Each child works in its own transcript and returns a summary, which bounds the parent's context growth and lets sub-goals run in parallel. The parent only ever sees the summary, so a child that quietly did the wrong thing still reports success. Total tokens usually rise, since each child repeats the instructions and tool output it needs.
- **[Retrieval](../ml/rag.md) as a tool** — Instead of a fixed retrieve-then-answer pipeline, retrieval becomes one more call the model makes when it notices a gap. The model can skip a fetch that is not needed, or repeat one with a better query. It can also miss the gap, where a fixed pipeline always retrieves.
- **Code as the only action** — Rather than a menu of tools, the model gets one: run this code. It composes behaviour you never anticipated, which is both the point and the risk. Only run this form inside a [sandbox](../security/agent-sandboxing.md).
- **Computer use** — The tools are a screenshot, a pointer and a keyboard, so the loop drives software that exposes no API at all. It reaches systems nothing else can reach, but each step costs a screenshot plus a model turn, and a misplaced click may not be recoverable.
- **Approval gate** — The runtime pauses on selected tool calls until a person approves. Safest for irreversible actions; it adds latency and rules out unattended runs.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Handles work whose step count** is unknown in advance, so you do not have to enumerate branches you have not met yet.
- **Corrects itself from real feedback.** The environment answers, for example with a compiler error or an HTTP status. The next turn sees the failure and can act on it.
- **New capability arrives as a new tool**, not a new code path, so the routing logic does not change when the tool list does. This holds up to the point the model can choose among tools reliably; each tool still needs a description it can act on.
- **Absorbs the small judgement calls** that would otherwise interrupt a person once per step.
- **Degrades to partial progress** rather than a hard failure, provided every action it takes is recoverable.

### Cons
<!--meta polarity=con-->

- **Non-deterministic**. The same goal can take a different route on each run, so a bug reproduces only on some runs. Regression testing needs an evaluation suite rather than assertions.
- **Cost grows faster than the work does**, because every turn re-sends the whole transcript before it. A cache on the unchanged prefix lowers the price of the re-read but not the context length, so instructions still fade as the transcript grows.
- **Reports success on its own authority**. Without an external check, "done" means the model stopped, not that the goal was met.
- **Tool results are untrusted input**. Every one lands in the same context as your instructions, so a hostile document or web page can redirect the loop.
- **Quality falls as the transcript lengthens**: instructions given early compete with accumulated tool output, so the model may follow them less as it fills.
- **The damage a misled loop can do equals everything its tools can do**. It acts at machine speed and without hesitating.
- **Latency is a multi-turn sum** of model calls and tool calls, which puts an interactive budget of a few hundred milliseconds permanently out of reach.
- **Can loop without progress**. A model that retries the same failing call burns the whole budget, so the runtime needs repeat detection as well as a turn cap.
- **Per-step error compounds**. A step that is right 95% of the time succeeds on 20 steps only about 36% of the time, so long runs need checkpoints.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The number and order** of steps depend on what the earlier steps find.
- **The environment answers back**, so the loop has something real to correct itself against.
- **A person would otherwise** sit between the steps making routine calls that are obvious in context.
- **The task tolerates minutes rather than milliseconds**, and a partial result is still worth having.

### Avoid when
<!--meta polarity=avoid-->

- **The steps are known and fixed**. A [workflow](../distributed/coordination/workflow-orchestration.md) is cheaper, faster and reproducible, and the extra cost of an agent gives no benefit.
- **A wrong action cannot be undone** and you are not willing to gate it behind a human.
- **The request has a hard** latency budget in the hundreds of milliseconds.
- **You cannot state a stop condition**. Without one, the loop ends only on the model's own claim or on a turn or token limit, if you set one.
- **Your only stop is the model saying it is done**. Add an outside check to the loop, or use a workflow if no check is possible.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A build-fixing loop that stops on a green build** — Run \`make test\` whenever the agent claims success. While the build is red, send it back with a 200-token summary of the failures. Keep the full output in a file. The call and the summary take about 300 tokens a turn, so 10 such turns read 33,500 tokens instead of 87,500. Text the model asks to read goes in uncut and costs more. Cap the run at 15 turns.

  ```typescript
  async function fixBuild(goal: string) {
    const transcript = [goal];
    for (let turn = 1; turn <= 15; turn++) {
      const step = await model.next(transcript);
      transcript.push(step.message); // the model's own call or claim
      const done = step.kind === "done";
      const out = done ? await run("make test") : await runTool(step.call);
      if (done && out.exitCode === 0) return "fixed";
      const file = await save(`turn-${turn}.log`, out.output);
      const read = step.call?.kind === "read"; // the model needs the text itself
      transcript.push(read ? out.output : `${summarise(out.output, 200)}\nfull output: ${file}`);
    }
    return "budget exhausted";
  }
  ```

- **An approval gate on the one irreversible call** — Let the loop read, edit and test unattended, if each can be undone. Keep the edits in version control. Pause the runtime on the call that cannot, such as a deploy, until a person approves it.

- **Workers that report to a supervisor, checked from outside** — A library upgrade touches 40 services. The supervisor gives each service its own child loop with its own transcript, and the child returns a summary. The parent's context stays bounded, and the services run in parallel. Count a service as done when its own test suite passes, not when the child's summary says so.

- **Repeat detection beside the turn cap** — The runtime counts failures by tool and arguments, and resets the counts when any call succeeds. It stops the loop when the model asks for a call that has already failed twice. A turn cap alone lets one stuck call burn the whole budget.

### Bad
<!--meta polarity=bad-->

- **An agent for a fixed sequence of steps** — A nightly job always runs the same four steps in the same order. Letting a model decide that order gives no benefit. You pay for a transcript re-sent every turn, and a bug reproduces only statistically. A workflow runs it cheaper, faster and the same way each time.
- **The model's own "done" as the only stop** — The loop ends when the model says the goal is met. Here "done" means the model stopped, not that the work is right. A step right 95% of the time succeeds on 20 steps about 36% of the time. End on an outside check, such as a passing test run, and add checkpoints on long runs.
- **An agent inside a request with a latency budget** — A checkout service calls an agent to decide each request. Latency is the sum of several model and tool calls, so a budget of a few hundred milliseconds is out of reach. Use a fixed path there, and keep the loop for tasks that tolerate minutes.
- **Broad tools fed with untrusted pages** — An agent reads web pages and also holds a tool that deletes records. Every page lands in the same context as your instructions, so a hostile page can redirect the loop to delete at machine speed. Limit what each tool can do, and put irreversible actions behind a person.

## Use cases
<!--meta block=usecases-->

- **Repairing code against a compiler or test suite** — You want a change made until the build passes. The compiler and the tests answer each turn, so the loop corrects itself from real failures instead of guesses.
- **Tracing a fault whose next step depends on the last** — A nightly job fails. Each log you read decides which one to read next. No fixed workflow can list those branches in advance.
- **Working a failing build without a person at each step** — Today someone reads each failure and picks the next file to open. The loop makes those calls against the test run, so the person reviews the green build instead of every step.
- **Driving software that has no API** — The only way into a system is its screen. A loop whose tools are a screenshot, a pointer and a keyboard reaches it. Each step costs a screenshot and a model turn, and a wrong click may not be undone.
- **Answering when the needed documents are unknown up front** — A fixed retrieve-then-answer pipeline fetches before it knows the gap. Make retrieval one more tool, so the model fetches when it notices what it lacks, and check answers that matter.
- **An overnight job that nobody waits for** — A framework upgrade breaks hundreds of call sites. The loop repairs them against the test suite at night, when minutes per fix do not matter. If a turn limit ends the run early, the edits stay on a branch for a person to keep or revert.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the loop, its budget, the repeat check, the guard in front of every call and the outside check on done"
// run must throw when the work fails, such as on a non-zero exit code: a failure returned as text counts as a success.
type Tool = { name: string; schema: object; run(args: unknown, signal: AbortSignal): Promise<string> };

// The time limit stops the wait, not the work: a tool must stop itself when the signal aborts.
async function callTool(tool: Tool, args: unknown, ms: number) {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ ok: boolean; text: string }>(settle => {
    timer = setTimeout(() => {
      settle({ ok: false, text: `timed out after ${ms} ms and may still have taken effect: check before a retry` });
      abort.abort();
    }, ms);
  });
  const work = async () => ({ ok: true, text: await tool.run(args, abort.signal) });
  try { return await Promise.race([work(), late]); }
  catch (e) { return { ok: false, text: `tool failed: ${(e as Error).message}` }; }
  finally { clearTimeout(timer); }
}

// verify runs the outside check, such as a test suite: null when it passes, else what failed.
async function runAgent(goal: string, tools: Tool[], verify: () => Promise<string | null>, limits: { turns: number; tokens: number; toolMs: number }) {
  const transcript: Message[] = [{ role: "user", content: goal }];
  let spent = 0;
  const failures = new Map<string, number>(); // failed calls since the last success

  for (let turn = 1; turn <= limits.turns; turn++) {
    const reply = await model.complete({ messages: transcript, tools: tools.map(t => t.schema) });
    spent += reply.usage.total;
    transcript.push(reply.message);

    // Checked after the call, so a run can overshoot the budget by one model call. Compaction and model retries are omitted.
    if (spent > limits.tokens) return { status: "budget-exhausted", transcript, turns: turn, spent };
    if (!reply.toolCall) {
      // The model saying it is done is a claim; the outside check decides, and a failure goes back as an observation.
      const failure = await verify();
      if (failure === null) return { status: "done", answer: reply.text, transcript, turns: turn, spent };
      transcript.push({ role: "user", content: `not done yet: ${failure}` });
      continue;
    }
    const callKey = reply.toolCall.name + JSON.stringify(reply.toolCall.args);
    // The same call failed twice and nothing has succeeded since. Polling that succeeds never counts.
    if ((failures.get(callKey) ?? 0) >= 2) return { status: "stuck", transcript, turns: turn, spent };

    const tool = tools.find(t => t.name === reply.toolCall.name);
    // A refusal is an observation, not an exception: the model has to see it to change course.
    const result = !tool
      ? { ok: false, text: `no such tool: ${reply.toolCall.name}` }
      : (await guard(tool, reply.toolCall.args))
        ? await callTool(tool, reply.toolCall.args, limits.toolMs)
        : { ok: false, text: `refused: ${tool.name} is not permitted here` };
    if (result.ok) failures.clear();
    else failures.set(callKey, (failures.get(callKey) ?? 0) + 1);

    transcript.push({ role: "tool", callId: reply.toolCall.id, content: result.text });
  }
  return { status: "turn-limit", transcript, turns: limits.turns, spent };
}
```

## In the wild
<!--meta block=wild-->

- **LangGraph** — 1.0 in 2025; runs the loop as a graph with checkpointed state, so a run can pause, be inspected and resume. {#wild-langgraph}
- **Claude Agent SDK** — 2025, the loop behind Claude Code; ships file and shell tools, permission modes, and allow and deny rules per tool. {#wild-claude-agent-sdk}
- **Pydantic AI** — 1.0 in 2025; validates model-supplied tool arguments against a schema, so a malformed call becomes an observation, not an exception. {#wild-pydantic-ai}
- **smolagents** — Hugging Face, 2024; the code-as-action form, where the agent writes Python that calls the tools instead of one structured call per turn. {#wild-smolagents}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Turn limit** — The hard ceiling on iterations. Enforce it in the runtime, never in the prompt, since a model asked to stop after ten turns may not. Set it just past the p95 of turns per completed task.
- **Token budget per run** — A second ceiling that catches the case a turn limit misses: few turns, each enormous. Set it just past the p95 of tokens per task for successful runs.
- **Per-tool timeout** — One slow tool otherwise holds the whole run open past any caller deadline. Take the caller's deadline, subtract the expected model time, and divide the rest by the expected tool calls per run.
- **Compaction threshold** — The fraction of the context window at which the transcript is summarised. Too low and you discard what the task needs; too high and the last turns have no room. Pin the goal and constraints outside the summarised span.
- **Sub-agent fan-out** — How many child loops a supervisor may run at once. This multiplies spend, so cap it.
- **Model retry policy** — Attempts and backoff for provider errors. Keep them out of the loop’s turn count, so a retried call is not counted as progress.
- **Sub-agent spawn depth** — Maximum levels of children, enforced in the runtime, with one spend cap shared across the whole tree.

### Signals to watch
<!--meta polarity=signal-->

- **Turns per completed task** — The distribution, not the mean. A long tail is the loop failing to converge rather than the work being hard.
- **Tokens per task** — Track alongside turns: the two diverge when the transcript is growing faster than the work.
- **Stop-reason mix** — Shares of done, turn-limit, budget-exhausted, stuck and error. Turn-limit rising is the earliest sign of trouble.
- **Tool error rate, per tool** — Rejected arguments often mean that the tool's description or schema is unclear. Timeouts and runtime errors point to the tool or to a service it depends on.
- **Externally verified success rate** — What a build, a test run or a reviewer says. It is the only success number that does not come from the model itself.
- **Repeated failing calls per run** — The same call with the same arguments fails again and nothing succeeds in between. That is the loop stuck. Counting it needs only the logged calls and results.

### Failure modes under load
<!--meta polarity=failure-->

- **Stuck loop** — The model repeats one failing call until the turn limit, spending the whole budget on no progress. The count of repeated failing calls names the cause.
- **Context exhaustion mid-task** — The transcript reaches the window and compaction drops the goal along with the noise. The loop answers a different question.
- **Tool timeout cascade** — A dependency slows down and every turn now waits on it. Concurrent runs pile up until the runtime has no free worker.
- **Rate-limit thrash** — Provider throttling turns model calls into retries, so wall-clock time climbs while the turn count barely moves.
- **Sub-agent explosion** — A supervisor spawns children that spawn children. Spend multiplies, and no single run looks abnormal.
- **Injected redirection** — A tool returns text carrying instructions, and the loop follows them. The audit trail shows a well-formed run that did the wrong thing.

### Readiness checklist
<!--meta polarity=check-->

- Turn limit and token budget are enforced by the runtime, not requested in the prompt.
- Every tool is reversible, or gated behind a confirmation the loop cannot give itself.
- Any tool that executes code runs inside a filesystem and network boundary.
- Transcripts are persisted with their stop reason, so a bad run can be read afterwards.
- Completion is gated on an external check the loop cannot fake.
- An evaluation suite runs before any prompt, tool or model change ships.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Harness Engineering](../../themes/harness-engineering.md) — The loop the harness is built around {#fluency-harness-engineering}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Model Context Protocol](../distributed/routing/mcp.md) — Where the loop's tools come from when they are not hard-coded
- [Context Engineering](../ml/context-engineering.md) — What keeps the transcript from crowding out the work as turns accumulate
- [Agent Sandboxing](../security/agent-sandboxing.md) — The boundary that makes an execution tool safe to hand over
- [Retrieval-Augmented Generation](../ml/rag.md) — Retrieval demoted from a fixed pre-step to a call the loop makes when it notices a gap
- [Agent Memory](../ml/agent-memory.md) — Keeps facts between sessions, so the loop does not work them out again
- [Evaluation](../ml/evaluation.md) — Offline suite that catches regressions before a prompt, tool or model change ships

**Alternative to**

- [Workflow Orchestration](../distributed/coordination/workflow-orchestration.md) — Pick the workflow when the steps are known; the loop only pays where they are not

**Enables**

- [Agent2Agent](../distributed/coordination/a2a.md) — Delegating a task to an agent built by someone else
- [Agent Client Protocol](../distributed/routing/acp.md) — How the agent reaches a human-facing host without a plug-in per editor

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — Each cloud sells the hosting loop, so you write the tools and the instructions.

<!-- relationships:end -->
