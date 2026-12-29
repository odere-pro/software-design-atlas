# Case-study rewrite — execution plan

**Status: phases A and B done, pilot rewritten once, handed over 2026-11-10** (see [handover/case-study-rewrite.md](handover/case-study-rewrite.md); the loop in Phase C was replaced by one review followed by fix-and-verify on the open gaps). This is how [case-study-fix-spec.md](case-study-fix-spec.md)
(revision 2) is carried out. Fable 5.2 orchestrates and judges; **every subagent is Opus 5.5**.
State and resume steps live in [handover/case-study-review.md](handover/case-study-review.md).

## What a finished page is

One run of the design process, in order, each fact stated once, inside 20,000 characters:

problem → requirements → sizing → entities → interface → architecture → deep dives →
**Build it** → **How it grows** → tradeoffs → examples, use cases, levels (study aids).

It scores 5 on all eleven dimensions of rubric v2, which includes two tests: two agents given
only the page produce the same build with no open decision, and one agent can find on the page
why each component exists and what was rejected.

## Defaults taken from the spec's open decisions

Taken as proposed so work can start; each is cheap to change before the fleet.

- Blocks: `build` ("Build it") then `growth` ("How it grows"), after `deepdives`, both optional.
- Stack rule: AWS service first, one well-known open alternative, one line of reason; product
  names only in `build`.
- Length budget: 20,000 characters of CLI text a page.
- In-process designs: the stack is language and libraries; cost reads "nothing to run".
- Tradeoffs headings: "What it buys / What it gives up".

## The two new blocks, in the page dialect

```markdown
## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->
- **<component, as named on the board>** — <AWS service>, or <open alternative>. <Why, and what it is sized at.>

### Cost
<!--meta polarity=cost-->
- **About $<n> a month** — at <the stated load>; AWS list prices as of <yyyy-mm>, illustrative.
- **<driver>** — <its share, and the sizing figure it comes from.>

### Team and upkeep
<!--meta polarity=upkeep-->
- **Build** — <people and weeks to step 1.>
- **Run** — <people, on-call.>
- **Watch** — <the alarms.>
- **Pages someone** — <the three failures.>

## How it grows
<!--meta block=growth-->
- **Step 1 · <name>** — <the smallest design that meets the functional requirements at the stated load.>
- **Step 2 · <name>** — <what breaks, with the figure; what is added; what it costs.>
```

Stack 3 to 10 items, cost 3 to 5, upkeep 3 to 5, growth 3 to 5 steps; each item at most 60
words; `build` at most 300 words, `growth` at most 250. The last growth step is the board in
`architecture`.

## Phases

### Phase A — make the contract accept the blocks (one Opus lane)

Model: commits `e28f45d` and `ab767a5`, which added `examples` and `usecases`. The lane owns
`docs/data/content-model.json`, `docs/data/glossary.json`, the page rules, the kb-shape gate
and its shape modules, `kb-attrs.ts`, `dialect.md`, the `kb.mjs` reader and writer code, the
schema and golden files, `layout.css` and `.claude/rules/markdown-authoring.md`. It is the only
writer in the repo while it runs.

**Done:** a design page carrying both blocks passes `kb.mjs validate`; a page without them
still passes; `make gen && make validate` exit 0; each new shape rule has a clean and a
planted fixture.

**Staged, on purpose:** the truth gates of spec item 3 (recomputed sums, requirement
citations, product and price resolution) come after the pilot. Until then the eval checks
those things, and the pilot shows which facts are worth gating.

### Phase B — reference figures (one Opus lane, web search, writes only under `tmp/`)

- `tmp/case-study-review/ref/capacity.md` — capacity anchors with a comfort line, a ceiling,
  the assumption and a source URL.
- `tmp/case-study-review/ref/prices.md` — AWS list prices for the services the boards need,
  one region, each with its date and URL.

Promoted to `docs/data/` with gates after the pilot (spec item 2).

### Phase C — pilot: chatgpt, bitly, parking-lot

Per page, in a workflow:

1. **Rewrite (Opus).** Reads the page, its baseline findings, the reference figures and the
   page rules. Writes the decision ledger to `tmp/case-study-review/ledger/<id>.md`, then
   rewrites the whole page from it: every confirmed finding fixed, each fact once, both new
   blocks, unforced parts moved to a later growth step, inside the budget.
2. **Gates (orchestrator).** `make gen`, `kb.mjs validate <id>`, the style, vocabulary and
   link gates, the length count.
3. **Eval (Opus).** Lanes A, B, C under rubric v2; the blind refute pass; two builders; one
   follower.
4. **Judge (Fable).** 5 on every dimension, or the open findings go back to step 1.
   At most three loops.

**Done:** 3 of 3 pages at 5, or each miss recorded with what blocks it. The owner reads one.

### Phase D — the fleet: 37 pages

Waves of 4 pages through the Phase C loop, pages with a critical or high finding first. After
each wave: gates, a checkpoint, and a commit when the owner asks for one. The persona pair is
merged in its wave (retire v1, v2 takes the plain id).

### Phase E — close

Truth gates and data files (spec items 2 and 3), the eval moved into the repo (item 4), a
full re-score with fresh agents, results written into the spec.

## Size

- Phases A to C: about 25 agents, roughly 4M to 5M tokens.
- Phase D: about 10 agents a page on the first pass and 5 for each repeat, roughly 1M tokens
  a page. The pilot gives the real figure before the fleet starts.
- Every agent writes its result to a file as it ends, so a stopped wave loses only what was
  in flight.

## Rules for every lane

- One owner per file. A rewrite agent owns one page and nothing else.
- No agent commits, pushes or edits `docs/data/relations.json`.
- `solves` lines and the page's one-line description are left as they are.
- Generated regions (relationships and any stamped block) are never edited by hand.
- Product names appear only in `build`.
