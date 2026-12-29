---
title: Big Compute
description: "Burst thousands of cores onto one finite computation, then release them"
area: architecture
owner: Oleksandr Derechei
tags: [scalability, resource-management]
status: stable
aliases: [HPC, high-performance computing, embarrassingly parallel, batch computing, burst computing]
solves: [the simulation takes eleven days on our biggest server, we need 40000 frames rendered by Thursday and one machine does 200 a day, the model needs more memory than any single machine we can buy, we need a thousand machines for six hours a month and nothing the rest of the time, the overnight risk calculation no longer finishes by morning]
asks: [How do I split a heavy calculation over a large temporary cluster and shut it down afterwards?, "What is the approach where you rent a huge number of processors for one giant calculation, then return them?", My math job takes weeks on one computer; can I use many computers to finish it sooner?, "For CPU-bound Monte Carlo scenarios with small inputs, how should a scheduler size tasks across spot nodes and handle stragglers?"]
---

# Big Compute

Cuts one heavy job into tasks and runs them on hundreds or thousands of cores at once. You then give the capacity back, so a fortnight of calculation finishes in an afternoon.

## What it is
<!--meta block=description-->

Some arithmetic will not fit inside a deadline or inside one machine, such as a risk model or a frame sequence. Cut the job into independent tasks and run them on a pool of nodes. A failed task runs again, because each one starts from its own input.

## Explained
<!--meta block=explain-->

Big compute cuts one heavy calculation into many independent tasks. A scheduler hands them to a pool of machines, collects the results, and releases the pool when the job ends. You pay for the burst, not for a cluster that idles between runs. Choose it over [big data](big-data.md) when the bottleneck is arithmetic and the input is small. When the input is huge and the arithmetic light, moving the data costs more than the calculation, so take the work to the data instead.

- **Slow start.** A pool that needs forty minutes adds 7% to a 10-hour job and 67% to a one-hour one, so prebuild small machine images.
- **The slowest task sets the end.** Make tasks small so each node runs many, and rerun the slowest early.
- **Chatty tasks stop scaling.** Measure the best core count per workload, and checkpoint so a lost node does not cost the run.

**Example.** A risk model has 100,000 scenarios, and each takes 6 minutes on one core. That is 600,000 core-minutes, or 10,000 core-hours, which is about 417 days on one core. On 1,000 single-core nodes, each node runs 100 tasks, so the work takes 600 minutes, or 10 hours. A 40-minute wait for the pool makes it 10 hours 40 minutes. When a node dies at hour 5, you lose only the 6-minute task it was running, because each task reruns from its input alone. The cost is start-up overhead on every task. At an assumed 10 seconds, a 6-minute task loses under 3% of its time, while a 5-second task loses two thirds.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one job become many tasks on a pool that disappears? The scheduler cuts the work into small tasks. Every free node pulls the next one until the queue is empty. When all tasks are complete, step 5 hands the machines back, so you pay for the burst and not a standing cluster."
flowchart LR
    Client["Client — submits the job"]
    Sched["Scheduler"]
    Q[("Task queue")]
    subgraph Pool["Compute pool — provisioned for this job, released after"]
        N1["Node 1"]
        N2["Node 2"]
        Nn["Node N"]
    end
    Store[("Shared input and output store")]
    Client -->|"1 submit job + input"| Sched
    Sched -->|"2 split into discrete tasks"| Q
    Q -->|"3 each free node pulls the next task"| N1
    Q -->|"3"| N2
    Q -->|"3"| Nn
    N1 -->|"4 read input, write result"| Store
    N2 -->|"4"| Store
    Nn -->|"4"| Store
    Sched -->|"5 all tasks complete, release the pool"| Pool
```

```mermaid caption="How does the job survive a lost node? Each task is independent and repeatable, so another node runs it again. A slow ramp costs in proportion to the run: a pool that takes an hour to arrive doubles a one-hour job."
sequenceDiagram
    autonumber
    participant C as Client
    participant S as Scheduler
    participant P as Compute pool
    participant T as Task on a node
    C->>S: submit job, 40 000 tasks
    S->>P: request N nodes
    Note over S,P: the ramp is not free — capacity arrives over minutes
    P-->>S: nodes ready
    loop until every task has completed
        S->>T: dispatch the next task to a free node
        alt task completes
            T-->>S: result written to the shared store
        else node lost mid-task
            T--xS: no result
            Note over S,T: requeue that task only — the job does not restart
        end
    end
    S->>P: release every node
```

## Variations
<!--meta block=variations-->

- **Embarrassingly parallel** — Tasks never talk to each other: 40 000 frames, a million trials, one file per task. Throughput scales close to linearly with cores until the output store or input read becomes the limit (production-failure-5). Ordinary networking is enough, and a lost node costs only the tasks it was running. This is the case worth designing for whenever the problem allows it.
- **Tightly coupled** — Every step ends with the nodes exchanging intermediate results, so the whole pool moves at the speed of the slowest participant. Such jobs are usually written against the Message Passing Interface (MPI). They need a low-latency, high-bandwidth interconnect, and adding cores stops helping once the exchanges cost more than the compute they coordinate.
- **Task queue with [Competing Consumers](../messaging/competing-consumers.md)** — Put the tasks on a queue instead of assigning work up front. Each free node takes the next task. Fast nodes take more tasks, slow ones take fewer, and nothing has to predict how long any task will run.
- **Interruptible capacity** — Rent cores that can be reclaimed at short notice, such as spot capacity on AWS, Azure and Google Cloud. They cost less than guaranteed ones. Reclaimable cores suit repeatable tasks, because losing a node is only a requeue. Keep the coordinator on guaranteed capacity, and expect the job to run longer when reclamation is heavy.
- **Accelerators instead of more cores** — Some work runs many times faster on a graphics processing unit (GPU) or another accelerator than on general-purpose cores. Examples are dense linear algebra, ray tracing and model training. Measure before buying. Fewer, denser nodes also shorten the ramp and can cut the number of exchanges a coupled job has to make.
- **All-or-nothing placement** — A tightly coupled job cannot start until every process has a place to run. The scheduler holds the whole allocation back rather than starting half of it. That is why a large coupled job waits in a queue while small independent jobs stream past it.
- **Data-parallel cousin** — When the input is large rather than the arithmetic, move the work to the data. Partition the dataset, run the computation on the node that already holds each partition, and combine the results, as in [MapReduce](../distributed/coordination/mapreduce.md). Distributing a terabyte to a thousand nodes costs more than the calculation you were trying to speed up.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Independent tasks finish in close** to their total single-core time divided by the cores you can get, which turns a fortnight into an afternoon.
- **You pay for the burst**, not for a cluster that idles between runs, though the images, quotas and scheduler stay yours to run (con-3).
- **A lost node costs little** — only the tasks it was running, because every independent task can be rerun from its input alone.
- **Problems too large** for one machine's memory become tractable by splitting the state across nodes rather than buying a bigger machine. This is the coupled case, so the exchange and checkpoint costs in con-2 and con-5 apply.
- **Specialised hardware** — accelerators, high-speed interconnects — is available for the hours you need it rather than as a capital purchase.

### Cons
<!--meta polarity=con-->

- **Getting thousands of cores** in a timely manner is itself a bottleneck. The wait counts against the parallel run time, so an hour of it doubles a one-hour job but adds a tenth to a ten-hour one.
- **Coupled tasks hit diminishing returns**: past some core count, communication overhead grows faster than the compute shrinks, and more cores make the job slower.
- **The infrastructure is yours to run — images**, drivers, scheduling, quotas — and it is a standing cost even though the jobs are not.
- **A few slow tasks decide the finish time**. The job is not done until the last one is, so a straggler wastes every other node's remaining hour.
- **Coupled jobs do not survive** a lost node the way independent ones do, so they need checkpointing. A checkpoint of thousands of nodes is expensive to write and to restore.
- **The optimum core count** cannot be worked out from the code. Measure it per workload, and again when the input size or the hardware changes.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A computation takes too long** on one machine and divides into pieces that can run at the same time. Examples are simulation, rendering, risk modelling and parameter sweeps.
- **The same small computation** has to run thousands or millions of times over different inputs.
- **The problem needs more memory**, or more specialised hardware, than any single machine you can obtain.
- **The demand is intermittent**, so a standing cluster would sit idle for most of its life.

### Avoid when
<!--meta polarity=avoid-->

- **The work is sequential by nature** and each step needs the previous step's answer. More cores do not help.
- **The input is enormous** and the arithmetic is light. Use [Big Data](./big-data.md) instead.
- **The service has to answer continuously**. This style provisions, finishes and disappears.
- **Each task is so short** that scheduling and start-up dominate the work. Batch the tasks larger before adding nodes.

Big Compute replaces a cluster bought for a peak that happens twice a month. It adds one new risk, a pool nobody released, which is a [Resource Leak](../../hazards/resource-leak.md) measured in machine-hours.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A risk model cut into 100,000 scenario tasks** — Each scenario takes 6 minutes on one core and needs nothing from any other. On 1,000 single-core nodes, each node runs about 100 tasks, so 417 days of single-core work ends in 10 hours 40 minutes, pool wait included. Nodes pull tasks from one queue, so if a node dies, you rerun only the task it was running.
- **40,000 frames pulled from a task queue** — Put one task per frame on a queue and let each free node take the next one. Write each result under its task id, so a rerun overwrites the frame rather than duplicating it.
- **A parameter sweep on interruptible capacity** — A reclaimed node costs one requeue, because every trial is repeatable. Heavy reclamation lengthens the run, so the saving holds only while the extra time is acceptable.
- **Small tasks so a straggler cannot hold the job** — The job is not done until its last task is. One slow task at the end leaves every other node idle. Cut the work so each node runs many small tasks, and rerun the slowest early on spare nodes. A late task then holds the tail for one small task's length, at the cost of some duplicate work.

### Bad
<!--meta polarity=bad-->

- **Shipping a terabyte to a thousand nodes** — The input is huge and the arithmetic per record is light. Copying the data out costs more than the calculation you meant to speed up. The input read stays the limit however many nodes you add. Run the work on the node that already holds each piece instead.
- **Five-second tasks on a large pool** — Assume 10 seconds of start-up per task. A 5-second task then spends two thirds of its time starting. Every node you add loses the same two thirds, so you pay three times the core-hours for the useful work. Batch the tasks larger first: at 6 minutes, start-up costs under 3%.
- **More cores for a tightly coupled simulation** — Every step ends with the nodes exchanging results. The pool therefore moves at the speed of its slowest member. Past some core count the exchanges grow faster than the compute shrinks, and more cores make the job slower. Measure the best core count per workload, and measure again when the input or hardware changes.
- **A sequential calculation handed to the pool** — Each step needs the previous step's answer, so only one node can work at a time. You pay for a thousand cores and use one. More cores do not remove that order; speed up the single step or redesign the algorithm instead.

## Use cases
<!--meta block=usecases-->

- **A nightly calculation that outgrew its window** — The job takes too long on one machine, and its pieces can run at the same time. Split it into independent tasks so it finishes before the deadline instead of overlapping the next run.
- **The same small computation over millions of inputs** — Each input is one task with no link to the others. Throughput then grows close to linearly with cores, until the input read or the output store becomes the limit.
- **A model larger than any one machine's memory** — No machine you can obtain holds the state, so split it across nodes. This is the coupled case, so budget for the exchanges between steps and for checkpoints, because a lost node otherwise costs the whole run.
- **Accelerators needed for hours, not years** — Rent an accelerator for the hours a job needs it rather than buying one. Measure the speedup before you commit.
- **A cluster bought for a peak that comes twice a month** — A standing cluster sits idle between peaks and still costs money. Provision a pool per run and release it when the job ends, because a pool nobody releases keeps billing in machine-hours.

## Code sketch
<!--meta block=sketch-->

```python summary="Python — split, dispatch, release"
from functools import partial

# The job is a list of independent tasks. Each takes an input, produces an
# output, and can be rerun from scratch — which is what makes a lost node cheap.
def split(job, per_task=100):
    total = job.total_frames
    count = -(-total // per_task)     # round up, so a partial last task is kept
    return [{"id": i, "frames": range(i * per_task, min((i + 1) * per_task, total))}
            for i in range(count)]

def run_task(task, store):
    for frame in task["frames"]:                # keyed by frame, so a rerun overwrites
        store.write(f"out/{frame}.exr", render(store.read(frame)))
    return task["id"]

def run_job(job, pool, store):
    work = partial(run_task, store=store)
    try:
        pool.provision(nodes=job.nodes)         # the ramp: minutes, and part of the wall clock
        queue = split(job)
        for task in pool.map(work, queue, retries=2):   # a free node takes the next one
            job.record(task)
    finally:
        pool.release()                          # runs on failure too, also when only part of
                                                # the pool started; those nodes cost money
```

```python summary="Python — why more cores eventually make a coupled job slower"
# Tightly coupled work does not scale like the sketch above. Every step ends in
# an exchange, and the exchange gets more expensive as participants are added.
def step(local, peers):
    local = advance(local)          # compute
    return exchange(local, peers)   # communicate — everyone waits for the slowest

# Time to solution, roughly: the part that cannot be split, plus the part that
# can divided by the cores, plus communication that grows WITH the core count.
def wall_clock(cores, serial=0.05, work=1.0, per_exchange=0.002):
    return serial * work + (1 - serial) * work / cores + per_exchange * cores

#    8 cores -> 0.185      22 cores -> 0.137
#   64 cores -> 0.193     256 cores -> 0.566
#
# The optimum is around 22 here, and 256 cores is worse than 8. The constants
# are workload-specific, so measure the curve rather than assuming it rises.
```

## In the wild
<!--meta block=wild-->

- **Slurm** — open source, current on academic and national-lab clusters; an `sbatch` job queues until its whole allocation of nodes is free. {#wild-slurm}
- **AWS Batch** — since 2017; a managed compute environment launches EC2 or Spot instances for queued jobs and can scale to zero when idle. {#wild-aws-batch}
- **HTCondor** — since 1988; runs independent jobs on otherwise idle machines and reschedules a job when its machine is reclaimed. {#wild-htcondor}
- **BOINC (Berkeley Open Infrastructure for Network Computing)** — active volunteer computing. Independent tasks go to donated machines; a task past its deadline is sent again. {#wild-boinc}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Task granularity** — How much work goes in one task. Too small and scheduling and start-up dominate; too large and the tail of long tasks decides the finish time. Aim for enough tasks per node that one straggler is a small share of a node's work; the example runs 100. Keep each task far longer than its start-up cost.
- **Pool size** — How many nodes the job asks for. Independent work scales close to linearly. Coupled work has an optimum, and more nodes past it make the job slower.
- **Node type and interconnect** — General-purpose cores, or accelerators, and whether the nodes are placed close enough for low-latency exchanges. Independent tasks do not care; coupled ones are decided by this choice more than by core count.
- **Retries per task** — How many times a failed task is dispatched again before the job gives up. It is what converts an unreliable pool into a reliable job, and it is also how a genuinely broken task burns a node repeatedly.
- **Guaranteed against interruptible capacity** — The share of the pool rented on terms that allow reclamation. Cheaper cores in exchange for a longer and less predictable run — safe for independent tasks, hazardous for coupled ones.

### Signals to watch
<!--meta polarity=signal-->

- **Time to first task** — How long between submitting the job and the first node actually computing. It is the ramp, it is part of the wall clock, and it is the number most often left unmeasured.
- **Per-task duration distribution** — The median against the tail. A long tail means the finish time is set by a handful of tasks while the rest of the pool sits idle.
- **Core utilisation across the pool** — The share of provisioned cores actually busy. Sustained low utilisation late in a job is the straggler problem showing up as money.
- **Task failure and retry rate** — How often tasks come back to be rerun. A rising rate points at bad nodes or at reclamation, and both change how large a pool you should ask for.
- **Cost per completed job** — Node-hours consumed against jobs finished. Use it to compare node counts across runs, because a faster run on more nodes is not automatically a cheaper one.

### Failure modes under load
<!--meta polarity=failure-->

- **The ramp starves the job** — It weighs most on short jobs. If time to first task is close to the compute time, prebuild images or batch short jobs into longer ones.
- **Stragglers hold the finish line** — A few tasks run far longer than the rest. The whole pool waits for them, so the last few tasks can cost as much pool time as a large part of the job.
- **Communication overtakes computation** — On coupled work, wall clock rises as you add nodes past the optimum. Plot run time against core count to see it.
- **A lost node restarts a coupled job** — Independent tasks simply run again after a failure. A coupled run has to resume from its last checkpoint, so a job with no checkpoints loses everything since it started.
- **The shared store saturates on completion** — A thousand nodes finishing within the same minute write their results at once. The output store then becomes the bottleneck at the end of the job.

### Readiness checklist
<!--meta polarity=check-->

- Every task is repeatable from its input alone, and writes its output keyed by task or frame id so a rerun overwrites rather than duplicates
- Task duration is comfortably larger than the per-task scheduling and start-up cost
- The pool is released on failure as well as on success, also after a partial start. An alert fires if a pool still runs after the job ended
- The core count was measured against wall clock for this workload, not inherited from another one
- Coupled runs checkpoint often enough that losing a node costs less than restarting
- Time to first task is measured and counted as part of the job duration
- The output path has been tested with the whole pool finishing at once, not with one node

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Architecture Styles](../../themes/architecture-styles.md) — Split one problem across thousands of cores {#fluency-architecture-styles}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Scheduling](../concurrency/scheduling.md) — A coordinator decomposes the job and assigns tasks to cores, which is where the burst is actually managed.
- [Fan-In](../messaging/fan-in.md) — Thousands of independent task results have to converge into one answer before the job is done.
- [Competing Consumers](../messaging/competing-consumers.md) — Free nodes pull the next task from one queue, so no one predicts task length

**Often confused with**

- [Big Data](./big-data.md) — This one distributes a single computation across cores; the data is small next to the work.
- [MapReduce](../distributed/coordination/mapreduce.md) — Both split work across many machines; map-reduce splits a dataset and moves work to the data, this splits one computation over cores.

**Exposed to**

- [Resource Leak](../../hazards/resource-leak.md) — A pool nobody released keeps billing in machine-hours; release is part of the job's end.

**Implemented by**

- [Compute](../../capabilities/compute.md) — Batch and high-performance computing (HPC) schedulers acquire the cores, run the job and release them, which is the whole shape of this.

<!-- relationships:end -->
