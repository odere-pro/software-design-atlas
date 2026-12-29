# RAG corpus from the KB — design

Status: built and measured. The corpus, its gate, the sync tool with its stores and embedders, the recall eval, the writers, the batch workflow and the MCP server are in, and every non-theme page carries both authored blocks; the measured numbers are under [Measured](#measured). Scope: every kind (patterns, hazards, designs, themes,
principles, capabilities, comparisons), 448 pages.

## Goal

An LLM agent with tool calling grounds software and system design decisions in this KB.
The agent retrieves small, self-contained markdown documents from a vector store, each one
citable back to a page element, and the store updates page by page without a rebuild. The
corpus is built from `docs/` by a generator, the way every other output of this repo is, and
ships beside the site under `site/dist/`.

## Decisions

- **The corpus is generated, never hand-kept.** `make rag` builds it from the page records
  (`kb.mjs record --all`, contract `kb-record/1`), and the site's `postbuild` runs the same
  builder so `site/dist/rag/` is published with the pages. Tracked in git: nothing, like the
  rest of `site/dist/` (the `build-untracked` gate already says so).
- **One document is one chunk.** No splitter runs over prose. A block of a page is a document;
  a polarity or requirement group is a document of its own; a `###` of a design's deep dives is
  a document of its own. `make rag` reports the count (6,346 on the real tree; the number moves with the pages, so no page here pins it), a few above 1,200 tokens (sizing blocks and long deep dives). An embedding model with
  an 8k window takes every one whole, so document ids stay positional and stable.
- **The path is the taxonomy.** `rag/<kind>/<band>/<group>/<page>/<block>/<part>.md` mirrors
  `docs/`, so a folder listing is a browse and a metadata filter is a path prefix.
- **The document id is `<page>/<block>[/<part>]`,** unique because page ids are unique across
  the KB. Moving a page (kb-move) changes its path and leaves its id, so a sync after a move
  updates metadata and re-embeds nothing.
- **Every document opens with its context.** The title, the block, the area and the page's
  one-line description sit above the body, so a chunk embeds and reads on its own, outside its
  page. The frontmatter carries the same facts as data.
- **Incremental sync is a manifest diff.** The manifest holds one row per document with a
  content hash. The sync tool compares it with what the store holds, embeds only new and
  changed documents, deletes the gone ones and skips the rest. No full rebuild, ever.
- **New examples and use cases are page content, not a sidecar.** They become two optional
  blocks in the content model, written and gated like every other block, rendered on the
  site, carried by the record and split into one document per example. A sidecar folder
  would sit outside every gate and outside the record.

## Corpus layout

```text
site/dist/rag/
  rag.json                        # kb-rag/1 header: counts, kinds, fingerprint, schema
  docs.jsonl                      # one row per document, in path order
  patterns/distributed/resilience/circuit-breaker/
    card.md                          # identity, solves, aliases, tags, relations, themes, prerequisites
    description.md
    explain.md                       # the paragraph and the costs list
    explain/example.md               # the **Example.** paragraph (or the sketch) of the explain block
    structure.md                     # the figure's caption and source
    variations.md
    tradeoffs/pro.md
    tradeoffs/con.md
    usage.md                         # prose before the first group, written only when there is some
    usage/when.md
    usage/avoid.md
    examples/good-1.md … bad-N.md    # one per item, once a page carries an examples block
    usecases/item-1.md …             # one per item, once a page carries a usecases block
    sketch.md
    wild.md
    production/knob.md
    production/signal.md
    production/failure.md
    production/check.md
    selfcheck.md
  designs/.../bitly/
    card.md
    description.md
    requirements/fr.md
    requirements/nfr.md
    sizing.md
    entities.md
    interface.md
    architecture.md
    deepdives/dive-1.md … dive-6.md  # one per ### of the deep dives block
    tradeoffs/pro.md, tradeoffs/con.md
    levels.md
```

Which block becomes what, by node shape (the record tells; no block is special-cased by name
beyond these):

| In the record | Documents |
| --- | --- |
| a block with no groups and no `###` | one: `<block>.md` |
| a block of polarity or requirement groups (`tradeoffs`, `usage`, `production`, `requirements`) | one per group: `<block>/<value>.md` |
| the `examples` and `usecases` blocks | one per top-level item: `<block>/<part>.md` named by the item's id (`examples/good-1.md`, `usecases/item-3.md`); their groups write no document of their own |
| a block whose content is `###` sections (`deepdives`, `tour`, `levels`, parts of `architecture`, `entities`, `interface`, `sizing`) | one per `###`: `<block>/<element>.md`, the element id with its block prefix dropped (`deepdives-dive-2` → `deepdives/dive-2.md`); a `###` with no id is numbered by position, `<block>/section-2.md`; prose before the first `###` goes to `<block>.md` |
| the explain block's closing example | `explain/example.md`, beside `explain.md` |
| `relationships` | folded into `card.md` as one line per edge: verb, target, note; no document of its own |
| `fluency` | dropped: a copy of the theme tour the page sits in |
| the intro and frontmatter | `card.md` |

Figures keep their caption as the first line and their mermaid source in a fence; a sketch
keeps its caption and its fence whole. Tables render as markdown tables. Relative page links
become absolute site URLs in the body, and the linked page ids go to `links` in the frontmatter.

## The document contract

Every key is present on every document; a key that does not apply holds `null` or `[]`, in
the order below (the order of `RagMeta` in `tools/src/rag/rag.ts` and of the schema's
`frontmatter` definition), as the record does. The file carries no `contract` key: the
`kb-rag/1` id sits in `rag.json`. A string that YAML would misread is quoted, as `url` and
`page_sha256` are in the example.

```markdown
---
doc: circuit-breaker/tradeoffs/con
page: circuit-breaker
title: Circuit Breaker
kind: pattern
band: distributed
group: distributed-resilience
area: [Patterns, Network, Resilience]
block: tradeoffs
part: con
fact: polarity
heading: Cons
element: null
tags: [resilience, isolation, latency]
status: stable
url: https://odere-pro.github.io/software-design-atlas/patterns/distributed/resilience/circuit-breaker.html#tradeoffs
cite: [circuit-breaker#tradeoffs-con-1@7c1e02aa, circuit-breaker#tradeoffs-con-2@92eb7069, …]
links: [health-endpoint]
tokens: 185
sha256: 3f9c…
page_sha256: 5120a0ab…
---
# Circuit Breaker · Trade-offs · Cons

> Pattern · Patterns › Network › Resilience · Stops calling a service that's already failing

- **Thresholds to tune.** …
- **An open breaker can mask a dependency** that's only mildly degraded — pair it with
  [health checks](https://odere-pro.github.io/software-design-atlas/patterns/distributed/resilience/health-endpoint.html), …
```

The body opens with a title line, `# <title> · <block> · <part heading>`, then a blockquote
context line, `> <kind> · <area joined with ›> · <the page's description>`, then the content
and one newline. `cite` lists the element citations the document carries, in the contract's `id#element@fp`
form, so an answer built from a document cites what `kb.mjs resolve` can check later.
`sha256` hashes the body below the frontmatter; `page_sha256` is the record's `source.sha256`.
`tokens` is an estimate (characters over four) for budgeting, not a tokenizer's count.

`card.md` is the page's front door and the only document that lists `solves`, `aliases`,
relations (`verb → target: note`, one line each), the themes the page sits in with its role
there, and `prerequisites`. An agent that lands on any document reads the card next.

## Manifest and header

`docs.jsonl`, one object per line in path order, every key present:

```json
{"doc":"circuit-breaker/tradeoffs/con","path":"patterns/distributed/resilience/circuit-breaker/tradeoffs/con.md","page":"circuit-breaker","title":"Circuit Breaker","kind":"pattern","band":"distributed","group":"distributed-resilience","block":"tradeoffs","part":"con","fact":"polarity","element":null,"tags":["resilience","isolation","latency"],"tokens":185,"sha256":"3f9c…","page_sha256":"5120a0ab…"}
```

`rag.json`:

```json
{
  "$schema": "https://odere-pro.github.io/software-design-atlas/schema/kb-rag-1.json",
  "contract": "kb-rag/1",
  "pages": 448,
  "documents": 6346,
  "kinds": { "pattern": 255, "hazard": 45, "theme": 51, "principle": 36, "design": 41, "capability": 10, "comparison": 10 },
  "fingerprint": "<sha256 of every row's sha256, in path order>"
}
```

(The file is written pretty-printed, one key to a line, `kinds` too, in the content model's order.)

No clock and no commit hash in either file: the same pages give the same bytes, and
`fingerprint` changes exactly when a document does. The schema `kb-rag-1.json` joins the
four published schemas under `tools/src/contract/schema/` and `schema/` on the site, and
`CONTRACTS` in `tools/src/contract/contract.ts` gains `rag: 'kb-rag/1'`. The same
evolution rule holds: a new key stays in `/1`, a rename or removal makes `/2`.

## Incremental sync

`make rag-sync STORE=<adapter> EMBED=<model>`, which runs `tools/src/rag/sync.ts`
through tsx (the corpus is read from `site/dist/rag`):

1. Read `docs.jsonl`. Ask the store for its state: every `doc` it holds with the `sha256`
   it was embedded from (the store keeps both as metadata, so no side file is needed).
2. Diff. New: in the manifest, not in the store. Changed: both, different hash. Gone: in the
   store, not in the manifest. Same: skip.
3. Embed new and changed documents, in batches, body text only; upsert each with its manifest
   row as metadata. Delete the gone ids. Print the four counts and exit 0; exit 1 if any
   batch failed, leaving the rest done, so a rerun finishes the job.

A store adapter is three functions, so the store choice stays open and swappable:

```ts
interface CorpusStore {
  state(): Promise<Map<string, string>>;                 // doc id → sha256 held
  upsert(docs: { row: ManifestRow; body: string; vector: number[] }[]): Promise<void>;
  remove(ids: string[]): Promise<void>;
}
```

The first adapter is `file` (a JSON file, for tests and for a local run); the second is the
store you pick. The embedder is one function, `embed(texts: string[]): Promise<number[][]>`,
with the model name recorded in `rag.json`'s sibling `store.json` so a model change forces
a full re-embed on purpose, never by accident.

Why a hash and not a date: a date says a page was touched, a hash says a document changed.
Regenerating a relationships block, or reformatting, touches many pages and changes few
documents.

## The agent's tool surface

Four tools, all returning small JSON. Documents average about 210 tokens, so a `k` of 8
costs under 2k tokens of context.

| Tool | Input | Returns | Backed by |
| --- | --- | --- | --- |
| `kb_search` | `query`, optional `kind`, `block`, `tags`, `k` | ranked rows: `doc`, `page`, `title`, `block`, `part`, `score`, `url`, `text` | the vector store, metadata-filtered |
| `kb_page` | `page`, optional `blocks` | the page's documents, card first | the store by metadata, or `rag/` on disk or the site |
| `kb_related` | `page`, optional `verbs` | the card's relation lines and the prerequisites | `card.md` |
| `kb_resolve` | `refs` | ok / moved / changed / gone per citation | `kb.mjs resolve`, or the site's records |

A tool definition for the Claude API, with strict schemas (optional fields are nullable and
listed in `required`):

```json
{
  "name": "kb_search",
  "description": "Search the Software Design Atlas for the patterns, hazards, designs and principles that answer a design question. Ask it with a symptom or a decision, not a keyword. Filter by kind or block when you know what you need: block 'usage' for when to use something, 'tradeoffs' for what it costs, 'examples' for a worked case.",
  "strict": true,
  "input_schema": {
    "type": "object",
    "properties": {
      "query": { "type": "string" },
      "kind": { "type": ["string", "null"], "enum": ["pattern", "hazard", "design", "theme", "principle", "capability", "comparison", null] },
      "block": { "type": ["string", "null"] },
      "tags": { "type": "array", "items": { "type": "string" } },
      "k": { "type": "integer", "minimum": 1, "maximum": 20 }
    },
    "required": ["query", "kind", "block", "tags", "k"],
    "additionalProperties": false
  }
}
```

The retrieval eval comes for free: `docs/data/search-oracle.json` already pairs queries with
the pages they must find, so recall at k over the vector store is one script, and a change to
the chunking rules is measured, not argued.

## Build integration

New folder `tools/src/rag/`, each module with its sibling test, as `tools/CLAUDE.md` asks:

- `rag.ts`: records in, documents out. Pure: no clock, no environment, same bytes for the
  same pages.
- `tools/src/site/site-rag.ts`: the post-build writer (spec name `site-rag-pass`); writes the tree, `docs.jsonl` and `rag.json` under `<--dist>/rag`
  (default `site/dist`), replacing the folder whole.
- The row and header shapes, their serialisation and the fingerprint live in `rag.ts`.
- `sync.ts`, `adapters/file.ts`, `embed.ts`: the sync described above.

Wiring:

- `Makefile`: `rag` (build it) and `rag-sync` (sync it) targets.
- `site/package.json` `postbuild`: run `site-rag.ts` after `site-portable.ts`, so the
  published site carries `rag/`; `llms.txt` gains a line pointing at `rag/docs.jsonl`.
- A gate, `site-rag`, registered the five-piece way: every row holds `kb-rag-1.json`,
  every path exists, every `sha256` matches its file, ids are unique, every page of the KB
  has a card, and the tree holds no file the manifest does not list.
- `make rag-sync` runs `tools/src/rag/sync.ts`; no new program under `scripts/`.
- `docs/concepts/retrieval-contract.md`: a row for the corpus in the surfaces table, and a
  short section on how to read it.

## Phase 2: authored examples and use cases

The run has happened: every non-theme page now carries both blocks, and the corpus holds one document per item.

Today a page carries one example (the explain block's closing paragraph), the real products
in `wild`, and a code sketch. The request asks for several examples per page, good and bad,
and a list of use cases, each a document of its own. That is new content, and it goes where
content goes: two optional blocks in `docs/data/content-model.json`, after `usage` on a
pattern and in the matching slot on the other kinds.

- `examples`: two polarity groups, `### Good` (`<!--meta polarity=good-->`) and `### Bad`
  (`polarity=bad`), 2 to 4 items each. An item opens with a bold lead naming the situation,
  runs at most 80 words, and may close with one sketch fence of at most 15 lines. Element ids
  `examples-good-1`, `examples-bad-2`; one document per item: `examples/good-1.md`.
- `usecases`: one list, 3 to 6 items, each a bold lead (the situation) and at most 60 words
  on why the page's subject fits there. Element ids `usecases-item-1`…; one document per item.

Both stay inside `kb-record/1`: two block names and two polarity values are additions. The
`kb-shape` gate gains the bounds above; the site renders them as any block; `kb.mjs` gains
two writers, `kb.mjs examples` and `kb.mjs usecases`. Authoring runs as waves of the `kb-author` agent per band, each wave drafted,
reviewed by `kb-design-review` in the practitioner and sceptic roles, and held by the
vocabulary and tone gates before merge. The volume is about 3,600 documents of 60 to 80
tokens, a fifth of the corpus by count and a twentieth by tokens.

## Sizes

| | Today (phase 1) | With phase 2 |
| --- | --- | --- |
| pages | 448 | 448 |
| documents | 6,346 on the real tree (what `make rag` reports) | 11,541 on the real tree, 5,195 more |
| tokens | about 1.9M (estimate: characters over four) | a twentieth more |
| documents above 1,200 tokens | 94, the largest about 3,640 | the same |

A full embed of the corpus is one short batch job; a page edit re-embeds its changed
documents only, a handful.

## Measured

Measured on 2026-11-06, after the examples and use cases run, on the 41 cases of
`docs/data/search-oracle.json`. Every case is a query and the pages it must reach; the keyword
lane is `kb.mjs find` and the vector lane is cosine over a store that holds the whole corpus,
one embedding per document, with no fusion.

| Lane | Cases that hold |
| --- | --- |
| keyword, `make gate G=check-search-oracle` | 41 of 41 |
| vector, `ollama:nomic-embed-text` into `sqlite:tmp/rag-nomic.sqlite` | 23 of 41 |
| vector, `ollama:bge-m3` into `sqlite:tmp/rag-bge.sqlite` | 17 of 41 |
| vector, `ollama:nomic-embed-text` into `sqlite:tmp/rag.sqlite`, after the sceptic pass (2026-11-07) | 23 of 41, 4 of the 12 cli cases |

Measured on 2026-11-07 with `make rag-eval STORE=sqlite:tmp/rag.sqlite EMBED=ollama:nomic-embed-text`,
on 57 cases: the oracle's 41 and 16 `via: hybrid` paraphrases (5 patterns, 5 hazards, 6 case
studies), each a question that names no page and that `kb.mjs find` missed when it was added.
A hybrid row adds `LANE=hybrid STRATEGY=<strategy>`, with `K=`, `WEIGHT=` or `THRESHOLD=` where
the row moves a strategy off its default; a top-3 row runs `tools/src/rag/eval.ts` with
`--aggregate top3`, which the make target does not pass.

| Lane | The oracle's 41 | Its 12 cli cases | The 16 paraphrases |
| --- | --- | --- | --- |
| keyword, `kb.mjs find` | 41 | 12 | 0 |
| vector, best document per page | 23 | 4 | 9 |
| vector, top-3 sum per page | 21 | 2 | 9 |
| hybrid, `rrf`, k=30, best document | 35 | 8 | 7 |
| hybrid, `rrf`, k=60, best document | 33 | 6 | 7 |
| hybrid, `rrf`, k=60, top-3 sum | 33 | 6 | 7 |
| hybrid, `weighted`, keyword weight 1.5, k=10 | 39 | 11 | 5 |
| hybrid, `keyword-first`, vector pages appended | 41 | 12 | 0 |
| hybrid, `confidence-gated`, threshold 1.025, weight 0.5, k=10 (the default) | 41 | 12 | 6 |

A vector store alone retrieves worse than the scorer on these queries, because the oracle's
queries are symptom phrases the pages' `solves` fields were written for, which the keyword
lane matches by design, while an embedding spreads a page's meaning across its documents and
lets a case study with the same words outrank the pattern. So the store does not replace the
scorer; the hybrid lane combines the two, and its strategies are measured below.
The sync is incremental: a rerun over the changed corpus re-embedded 713 documents and left
10,828 in place. After the sceptic pass over all 397 non-theme pages (2026-11-07) `make rag`
wrote 11,541 documents for 448 pages again, a fresh `sqlite:tmp/rag.sqlite` took all 11,541,
and the eval held the same 23 of 41: the pass changed wording on 272 pages, not which page a
query lands on.

The hybrid lane ([hybrid.ts](../tools/src/rag/hybrid.ts)) combines the two rankings by one of
four strategies, `make rag-eval STRATEGY=<name>` measuring each, and `confidence-gated` is the
only one that holds all 41 of the oracle's cases and gains paraphrases. Plain reciprocal rank
fusion (`rrf`) holds 7 of the 16 but loses 6 of the 41, and no k from 0 to 1000 under either
aggregation held more than 35. The losses come from the vector ranking lifting a near page
above the right one: "one slow dependency blocks my threads" fuses to `synchronous-io` first,
ahead of `bulkhead`, and five `covers` cases drop below their `min`. A keyword weight
(`weighted`) trades paraphrases for old cases, and no weight up to 5 held all 41.

`keyword-first` keeps the keyword order and appends the vector pages the keyword lane did not
return, which by construction holds all 41. It gains nothing, because the scorer matches a
description on some word of nearly every page's prose: on the 16 paraphrases the keyword lane
returns 430 to 448 of the 448 pages, so at most 18 vector pages are left to append. Interleaving
those pages below the keyword head, measured in a scratch run, broke old cases at a head of 1
to 3 pages and gained no paraphrase at any head.

`confidence-gated` keeps the keyword ranking as it stands when the keyword lane is confident,
and fuses at keyword weight 0.5 and k=10 when it is not. Confident means the query is a lookup
(one or two words, which the scorer treats as a name) that matched a page, or the first page's
score is at least 1.025 times the second's. The margin is what separates the two sets: the 6
oracle cases `rrf` loses have margins from 1.028 to 1.26, and the 6 paraphrases the gate wins
have margins from 1.003 to 1.020, where the keyword lane picks among near-ties. Those are
`uber`, `google-docs`, `yelp`, `timeout-deadline`, `dual-write-inconsistency` and
`idempotency`. The gate holds all 41 for any threshold above 1.0204 and up to 1.0283, at any
keyword weight from 0 to 0.5 with k from 0 to 10. That window is narrow, and it was fitted on
these 57 cases: one more case with a margin inside it moves the bound.

The 10 paraphrases the gate misses fall in three groups. Three the vector lane alone holds,
`fb-news-feed`, `bitly` and `web-crawler`, carry margins of 1.06 to 1.28: the keyword lane is
wrong and sure. Three only `rrf` holds, `synchronous-io`, `busy-front-end` and
`leaky-abstraction`, at margins of 1.05 to 1.26, inside the range the gate must trust to keep
"one slow dependency blocks my threads". Four neither lane holds within 10 pages: `trie`,
`index-table`, `monolithic-persistence` and the `web-queue-worker` question.

### After the `solves` edits and the held-out set

Measured on 2026-11-07, after one `solves` phrase was added on each of 16 pages and 20 held-out
cases were added (cases 58 to 77 of the oracle, written blind; the eval counts them among its
`via: hybrid` cases, and the split below is by case number). Same store, re-synced each time.
The case-study slot row is `make rag-eval` at the default; `SLOT=0` gives the row without it.

| Lane | Old 41 | Paraphrases 16 | Held-out 20 |
| --- | --- | --- | --- |
| keyword, `kb.mjs find` | 41 | 16 | 11 |
| vector, block and card documents | 23 | 9 | 9 |
| vector, plus one summary document per page | 23 | 11 | 10 |
| hybrid, `rrf`, k=30, with summaries | 35 | 14 | 11 |
| hybrid, `weighted`, with summaries | 39 | 16 | 11 |
| hybrid, `keyword-first`, with summaries | 41 | 16 | 11 |
| hybrid, `confidence-gated`, no slot, no summaries | 41 | 16 | 11 |
| hybrid, `confidence-gated`, slot 2, no summaries | 41 | 16 | 14 |
| hybrid, `confidence-gated`, no slot, with summaries | 41 | 16 | 12 |
| hybrid, `confidence-gated`, slot 2, with summaries (the default) | 41 | 16 | 15 |

**The case-study slot.** Five of the keyword lane's nine held-out misses are case studies:
`ticketmaster`, `whatsapp`, `job-scheduler`, `ad-click-aggregator` and `dropbox`. The scorer
damps every case study by `CASE_STUDY_DAMP` on a description whose best page is not one, and by
`DESIGN_DAMP` again unless the query covers three quarters of one of its `solves` phrases, so on
those five queries the first case study of any kind sits 352 to 402 places down while the keyword
lane's margin looks sure (1.008 to 1.125). A confidence rule that hands such queries to fusion does not hold the old 41: the oracle
also holds system-shaped descriptions whose answer is patterns ("take a ten gigabyte upload",
"charge a card ten thousand times a second"), and fusion pushes those patterns out of their
window. Every variant of "the vector lane's first page is a case study, so fuse" lost 3 to 7 of
the 41. A per-term score floor separated the sets only between 6.1 (a held-out case) and 6.5 (an
old case), a bound fitted on the held-out set, so it was not taken.

The rule taken places one page instead of fusing: when the keyword lane's first page is not a
case study (so the scorer applied its damp), the vector lane's first page is one, and the vector
lane does not rank the keyword lane's first page among its own first three, that case study goes
to rank 2 and the keyword order holds around it. It holds the old 41 and the 16 at slot 2 or 3
and at an agreement depth of 2 to 7; at depth 0 or 1 it loses "deliver a chat message", where
both lanes put `websocket` and `fan-out` near the top and the vector lane names `whatsapp`. It
fires on 7 of the old cases, 1 paraphrase and 5 held-out cases, and wins `ticketmaster`,
`whatsapp`, `ad-click-aggregator` and `dropbox`. On the `job-scheduler` question the vector
lane's first page is not a case study, so it does not fire; on the leader-election question it
places `job-scheduler`, a near miss that costs nothing there, since neither lane holds that case.

**Summary documents.** One more document per page, `summary.md`: the title, the lead line (kind,
areas, description) and the `solves` list. The card already carries all of that, but also every
relation, theme and neighbour, so on a page with twenty relations the card's embedding is mostly
other pages' names. Weighting the card row instead, its cosine raised by 2, 5 or 10 percent, gave
the vector lane 23/10/9, 23/10/11 and 20/12/9: a knob with no stable setting. The summary lifts the
vector lane on the paraphrases and the held-out set and leaves it at 23 on the old 41; the plan's
done line, a rise on the old 41, is not met. It adds 448 documents, 11,989 in all.

The keyword lane still misses `hedged-request` under the gate: its margin, 1.010, sends it to
fusion, which loses it. A threshold of 1.0 would hold it and every other case here, but that
would be a choice made on the held-out set, so the threshold stays at 1.025 until a second blind
set says otherwise.

### After the system-request rule and the agreed slot

Measured on 2026-11-08, on the same store re-synced from a fresh `make rag` (11,989 documents),
after the second blind set (cases 78 to 97) had been judged and a third was written (cases 98 to
117, 6 patterns, 4 hazards, 7 case studies, 3 principles, by a Sonnet agent told the target ids
to avoid, the vocabulary rule and never to run `find`, before the rules below existed). The
"before" rows are the committed code; the "after" rows carry two rules, both in
`tools/src/lib/search-score.ts` and `tools/src/rag/hybrid.ts`.

| Lane | Old 41 | Paraphrases 16 | Blind 1 | Blind 2 | Blind 3 |
| --- | --- | --- | --- | --- | --- |
| keyword, before | 41 | 16 | 11 | 9 | 13 |
| keyword, after | 41 | 16 | 11 | 15 | 15 |
| vector, nomic-embed-text, with summaries | 23 | 11 | 10 | 14 | 17 |
| hybrid, `confidence-gated`, slot 2, before (the default as committed) | 41 | 16 | 15 | 14 | 16 |
| hybrid, after (the new default) | 41 | 16 | 15 | 16 | 16 |

**The system-request rule** (`SYSTEM_VERBS`, `asksForSystem`). A description whose first scored
word is `design` asks for a whole system, and no case study is damped on it: neither
`DESIGN_DAMP`, whose cover test a system request never passes because `solves` phrases name the
system's design problems and not the request, nor `CASE_STUDY_DAMP`, whose own rule already
says that a query about a system damps nothing. On the nine such queries in the oracle the
keyword lane went from none held to six at rank 1 (`instagram`, `strava`, `google-docs`,
`tinder`, `robinhood`, `online-auction`); `youtube` sits at 19, `payment-system` at 5,
`job-scheduler` at 53. The first scored word only: "design for evolution" or "API design" inside
a symptom names a principle or a theme. The two blind-3 system requests that open with `design`
(`top-k`, `elevator`) are the keyword lane's two gains there; the ones that open with "build",
"how would you architect" or "we need a service" (`fb-live-comments`, `online-chess`,
`camelcamelcamel`) still miss, and widening the verb set to them is a choice that would now be
made on blind 3, so it waits for a fourth set.

**The agreed slot** (`slotCandidate`, `SLOT_KEYWORD_DEPTH`). The slot used to place the vector
lane's first case study. Neighbouring systems embed close together: on the payment backend the
vector lane names `online-auction`, `payment-system`, `robinhood` in that order, on the swipe app
`whatsapp` then `tinder`. Now, among the vector lane's three best case studies, the first that
the keyword lane ranks within its first 10 takes the slot, else the vector lane's first. That
wins `payment-system` (keyword rank 5 once undamped) and costs nothing on any set; any keyword
depth from 5 to 20 and a vector depth of 2 or 3 held the same cases, a vector depth of 4 or 5
loses `youtube`, and picking the case study with the best keyword rank regardless of depth
loses `dropbox` (two case studies both ranked in the hundreds).

**Rejected, measured.** Three families of rules were swept on all four sets before the third
was opened. Replacing the margin gate by lane agreement (confident when the vector lane ranks
the keyword lane's first page within 3, 5 or 10) lost 1 to 7 of the old 41 at every threshold
and weight. Placing the vector lane's first page at rank 2 or 3 whenever the lanes disagree won
`deadlock` (vector rank 1, keyword margin 1.117) but lost as many blind-1 cases
(`hot-partition`, `unbounded-queue`, `postels-law`) at every setting. Stripping the punctuation
off query words (`out,` and `buyers,` reach no page because the scorer splits the query on
whitespace while the prose index splits on non-letters) is right in principle and wins
`chatty-io` and lifts `conways-law` from 19 to 7 in the keyword lane, but it also matches
`requests` and `footprint` on the HyperLogLog question and drops that page from 1 to 6, and
the margins it moves flip the gate on `conways-law`: hybrid 15 / 14 became 13 / 17 on the two
blind sets, keyword 11 / 9 became 10 / 16. Splitting on every non-letter as well loses the `n+1`
lookup. Neither is taken. A corpus change was judged for `cache-stampede` (the page says "time
to live runs out", "TTL" and "rebuild"; the query says "time-to-live" and "recompute"),
`payment-system` and `tinder`: a `recompute → rebuild` synonym lifts the first from 85 to 32 in
the keyword lane, not into the window, and the other two are the damps, not vocabulary, so no
corpus change was made.

**Still missed by the hybrid lane.** Blind 1: `leader-election` (keyword 14, vector 66),
`hedged-request` (keyword 1, margin 1.010, lost in fusion), `claim-check` (12 and 4),
`backpressure` (9 and 1), `job-scheduler` (53 and 6). Blind 2: `cache-stampede` (both lanes
absent), `deadlock` (keyword wrong and sure at 1.117, vector 1), `chatty-io` (keyword 6, vector
2, lanes agree on `n-plus-1-query` first), `fail-fast` (keyword 3, margin 1.019, fusion puts it
4th). Blind 3: `god-object` (keyword 9, vector 4), `camelcamelcamel` (fused to 4),
`fb-live-comments` (both lanes absent), `thundering-herd` (keyword 4, vector absent).

### After the widened verb set

Measured on 2026-11-08 on a store synced from a fresh `make rag` (12,102 documents) with
`ollama:nomic-embed-text`, after a fourth blind set (cases 118 to 137, 6 patterns, 4 hazards,
7 case studies, 3 principles, the openings of its system requests varied) was written and
measured with the committed code. The "after" rows widen `SYSTEM_VERBS` in
`tools/src/lib/search-score.ts` from `design` to `design`, `build`, `architect` and `sketch`:
openings of the blind sets' system requests as the stopwords leave them ("how would you
architect" scores first on `architect`).

| Lane | Old 41 | Paraphrases 16 | Blind 1 | Blind 2 | Blind 3 | Blind 4 |
| --- | --- | --- | --- | --- | --- | --- |
| keyword, before | 41 | 16 | 11 | 15 | 15 | 14 |
| keyword, after | 41 | 16 | 12 | 15 | 17 | 18 |
| vector, nomic-embed-text, with summaries | 23 | 11 | 10 | 14 | 17 | 17 |
| hybrid, `confidence-gated`, slot 2, before | 41 | 16 | 15 | 16 | 16 | 19 |
| hybrid, after (the default) | 41 | 16 | 15 | 16 | 17 | 20 |

Each verb was swept alone on the keyword lane: `build` and `architect` together take the lane
to 12 / 15 / 17 / 17 on the four blind sets, `sketch` adds one on blind 4 (`gopuff`), `need`
would add one on blind 3 (`camelcamelcamel`) and one on blind 4 (`google-news`), and `put`
the last blind-4 case (`logging-service`, "I have to put together"). Neither of the last two
is taken. With `need` in the set the relevance fixture (`tools/src/kb/relevance.test.ts`), which
runs every pattern's own `solves` phrases as queries, found a case study in the first five on
0.98% of them against a cap of 0.5%: 68 of the 1,845 phrases open with "I need" ("I need one
thread inside this block of code at a time"), so the word reads a symptom as a request. `put`
is as loose, and the fourth set is the only one that uses the opening, so the choice would be
judged by nothing. No set loses a case on any row.

**Still missed by the hybrid lane.** Blind 1: `leader-election` (absent), `hedged-request` (6),
`claim-check` (absent), `backpressure` (9), `job-scheduler` (8). Blind 2: `cache-stampede`
(absent), `deadlock` (absent), `chatty-io` (6), `fail-fast` (4). Blind 3: `god-object` (9),
`thundering-herd` (4), `camelcamelcamel` (fused to 4). Blind 4: none. The keyword lane's blind-4
misses are `google-news` and `logging-service`.

### After the weight and the fused slot

Measured on 2026-11-08 on the same store, after the fourth blind set and the widened verb set,
by three agents in parallel, each in its own worktree: one swept the hybrid lane's settings,
one designed fusion rules, one diagnosed the misses both lanes share. Every candidate was judged
on all six sets and taken only where no set lost a case.

| Lane | Old 41 | Paraphrases 16 | Blind 1 | Blind 2 | Blind 3 | Blind 4 |
| --- | --- | --- | --- | --- | --- | --- |
| hybrid, before (weight 0.5, slot guarded by agreement) | 41 | 16 | 15 | 16 | 17 | 20 |
| hybrid, weight 0.6 alone | 41 | 16 | 16 | 17 | 17 | 20 |
| hybrid, fused slot alone | 41 | 16 | 15 | 16 | 18 | 20 |
| hybrid, after (weight 0.6 and the fused slot, the default) | 41 | 16 | 16 | 17 | 18 | 20 |

**The weight.** Sweeping threshold 1.010 to 1.040, slot 0 to 3, weight 0.3 to 0.7, k 5 to 60 and
the three other strategies: weight 0.6 or 0.7 wins `hedged-request` (blind 1) and `fail-fast`
(blind 2) and loses nothing; threshold 1.010 to 1.015 and k 20 to 60 win `fail-fast` alone;
weight 0.3 to 0.4 and k 5 win `camelcamelcamel` alone and the gains do not stack; threshold 1.030
and above loses an old case (`one slow dependency blocks my threads`); slot 0 loses six; `rrf`,
`weighted` and `keyword-first` lose many. 0.6, the smaller move, is the default; threshold and k
on top of it add nothing.

**The fused slot** (`slotWhenFused`, `hybrid.ts`). The slot's agreement test exists to protect a
first page the gate trusts. When the gate fuses it has already judged the keyword lane's first
page no surer than its second, and `CASE_STUDY_DAMP` and `DESIGN_DAMP` still hold every case
study down, so agreement on a non-case-study first page says nothing about the case study the
vector lane names first: on the fused branch the slot opens whatever the agreement, the fused
first page keeps rank 1, and the candidate is chosen as before. `camelcamelcamel` holds; nothing
moves elsewhere.

**Rejected, measured.** Ordering the pages both lanes rank within N first when the gate fuses:
N=10 wins `fail-fast` (vector rank exactly 10), N=11 to 15 trades it for `conways-law`, and the
same rule on kept keyword orders loses 1 to 7 old cases. Holding the keyword lane's first page at
rank 3 or better when the gate fuses: wins `hedged-request` only while the vector lane ranks that
page within 30 (it sits at 21; `conways-law`'s wrong first page at 56), a window, not a rule. An
adverb stem rule (`-ically` at nine letters, `-ly` at seven): the keyword lane gains
`thundering-herd` ("normally" reaches "normal") and the fixture stays green, but the hybrid lane
loses `write-behind` ("instantly" reaches "instant" on other pages, the margin falls under the
threshold and fusion puts the page 7th), so the hybrid lane ends at 16 / 16 / 19 / 20, a trade.
A hyphenated query token also matching by its parts moved nothing: "time" and "live" are too
common to lift `cache-stampede`.

**The misses both lanes share, diagnosed.** `leader-election`: only "automatically", "crash"
and "step" reach the page, through prose; its `solves` say "replicas", "scheduler dies", "in
charge". `claim-check`: "video", "reference", "stored" reach it; the page says "payload", "size
limit", "blob". `cache-stampede` sits near rank 90: the page says "expires", "herd", "TTL", never
"recompute" or "report". `deadlock`: "freezes" reaches it whole; `distributed-lock` wins on
"holds", "resource", "process" and its tags. `backpressure` at 9 behind pages that match
"receiving", "side", "sender" in titles. Each is a vocabulary gap a synonym aimed at the case
would close, which the blind rule forbids; the hosted embedder is the honest remedy.

**Still missed by the hybrid lane.** Blind 1: `leader-election` (absent), `claim-check`
(absent), `backpressure` (9), `job-scheduler` (9). Blind 2: `cache-stampede` (absent),
`deadlock` (absent), `chatty-io` (6). Blind 3: `god-object` (9), `thundering-herd` (4). Blind
4: none. The keyword lane misses `google-news` and `logging-service` on blind 4.

### After the blind-5 round

Measured on 2026-11-09 on the nomic store (`sqlite:tmp/rag.sqlite`, `ollama:nomic-embed-text`),
after the bake-off; the rescue rule and the expansion were confirmed on the
`qwen3-embedding:4b` and `embeddinggemma` stores under `tmp/bake/`. Every candidate was judged on all seven sets, the six older sets to hold exactly
and the fifth blind set to decide. One change is kept; the hybrid lane does not move.

| Lane | Old 41 | Paraphrases 16 | Blind 1 | Blind 2 | Blind 3 | Blind 4 | Blind 5 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| keyword, before and after | 41 | 16 | 12 | 15 | 17 | 18 | 15 |
| vector, nomic-embed-text | 23 | 11 | 10 | 14 | 17 | 17 | 15 |
| hybrid, before and after (the default) | 41 | 16 | 16 | 17 | 18 | 20 | 17 |
| hybrid, rescue on the vector top 3 at N=3 | 41 | 16 | 14 | 16 | 18 | 19 | 16 |
| hybrid, rescue on the keyword top 3 at N=5 | 41 | 16 | 15 | 17 | 18 | 20 | 17 |
| hybrid, rescue on the vector top 3 at N=3, also when kept | 35 | 11 | 10 | 14 | 17 | 17 | 15 |
| hybrid, one document per `solves` phrase | 41 | 16 | 15 | 17 | 18 | 20 | 17 |
| hybrid, reranked by `qwen3:4b` | 34 | 15 | 18 | 18 | 18 | 19 | 15 |

**The generic synonyms, kept.** Forty `curated` rows in `docs/data/search-synonyms.json` (81
keys in the table), written from a general symptom thesaurus against the pages' `solves`
vocabulary by an agent that read no blind query. No set moves on either lane; the synonyms
gate, the relevance fixture's crowding cap and the search-oracle gate hold. They serve
phrasings outside the oracle: "balloons" reaches `unbounded-queue`, "takeover" `failover`,
"massive class" `god-object`.

**Rejected, measured: the rescue rule.** A rank floor after fusion, in four forms: a page in
the vector lane's top 3 never below N (N=3 or 5), the mirror for the keyword lane's top 3
within 5, both, and each also on the confident path. Vector at N=3 loses `hedged-request`,
`conways-law`, `fail-fast`, `two-phase-commit` and `stale-cache` and wins none; vector at N=5
moves no case on any store; keyword at N=5 and both combinations lose `conways-law`. On the
confident path, vector at N=3 wins `backpressure`, `deadlock`, `chatty-io`,
`distributed-rate-limiter` and `design-distributed-cache` and loses six core cases ("one slow
dependency blocks my threads", `materialized-view` among them) and about twenty blind ones;
vector and keyword at N=5 there score 37 / 16 / 15 / 17 / 18 / 20 / 17. The other two stores
show the same pattern. The misses sit on the confident path, where the gate keeps the keyword
ranking: a fused-only floor cannot reach them, and a confident-path floor costs core cases.

**Rejected, measured: one document per `solves` phrase.** The page's title line plus the
phrase, no written text: 12,102 to 14,013 documents, fingerprint `9cd9bccaafd1` to
`95d779f5b3db`, `+1911 ~0 -0` on each store, the nomic store 47.9 to 55.4 MB. Nomic loses
`ticketmaster` (vector 24 / 16 / 9 / 13 / 16 / 17 / 16); `qwen3-embedding:4b` goes from 40 / 16
/ 17 / 17 / 18 / 20 / 18 to 41 / 16 / 17 / 17 / 18 / 20 / 17, winning `load-shedding` and
losing `resource-leak`; `embeddinggemma` goes from 41 / 16 / 15 / 16 / 18 / 19 / 18 to 40 / 16
/ 13 / 15 / 18 / 18 / 18, losing `dropbox`, `fail-fast`, `load-shedding`, `logging-service` and
`ticketmaster` (vector 17 / 15 / 7 / 12 / 15 / 17 / 14). On symptom queries the phrase
documents crowd the block documents out.

**Rejected, measured: the reranker.** `qwen3:4b` over the hybrid top 10 through `/api/chat`,
JSON schema format, temperature 0, seed 0, 256 tokens at most; 154 calls, no parse failure. It
wins `backpressure`, `job-scheduler`, `chatty-io` and `thundering-herd` and loses twelve:
seven core cases that want several pages, `interface-segregation` and `sweeper` on blind 5. A
call takes 2,812 ms at p50 and 4,005 ms at p95, against a hybrid p95 budget of 55 ms. The code
is deleted. None of the three rejected diffs is in the tree; this record and
`plans/retrieval-quality.md` keep what each measured.

**Still missed by the hybrid lane.** Blind 1: `leader-election` (absent), `claim-check`
(absent), `backpressure` (9), `job-scheduler` (9). Blind 2: `cache-stampede` (absent),
`deadlock` (absent), `chatty-io` (6). Blind 3: `god-object` (9), `thundering-herd`. Blind 4:
none. Blind 5: `resource-leak`, `distributed-rate-limiter`, `design-distributed-cache`. The
remedy is a stronger embedder the nightly can afford, or vocabulary on the pages written
without the blind queries.

### The 8b row

Measured on 2026-11-10 with the committed code (7e2e48b) on
`sqlite:tmp/bake/rag-qwen3-embedding-8b-9cd9bccaafd1.sqlite`, `ollama:qwen3-embedding:8b`:
12,102 vectors at 4096 dims, embedder digest `64b933495768`, Ollama 0.24.0 on a GPU box behind
the `spark-ollama` SSH tunnel. It passes the bake-off rule and does not replace the default.

| Lane | Old 41 | Paraphrases 16 | Blind 1 | Blind 2 | Blind 3 | Blind 4 | Blind 5 | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| keyword (the control, unchanged) | 41 | 16 | 12 | 15 | 17 | 18 | 15 | |
| vector, `qwen3-embedding:8b` | 19 | 14 | 17 | 19 | 19 | 20 | 19 | |
| vector, `nomic-embed-text` | 23 | 11 | 10 | 14 | 17 | 17 | 15 | |
| hybrid, `qwen3-embedding:8b` | 41 | 16 | 17 | 18 | 18 | 20 | 18 | 148 |
| hybrid, `nomic-embed-text` (the nightly's) | 41 | 16 | 16 | 17 | 18 | 20 | 17 | 145 |

| Measure, `make rag-bench MCP=1`, Ollama idle | Value | Budget |
| --- | --- | --- |
| Keyword p50 / p95 | 6.9 / 9.4 ms | |
| Embed round trip p50 / p95 | 110.2 / 148.8 ms | |
| Vector p50 / p95 | 35.9 / 38.9 ms | |
| Hybrid p50 / p95 | 43.0 / 48.0 ms | 55 ms, 100 ms since the switch |
| MCP RSS after five finds (vectors alone 198 MB) | 910.3 MB | 2,100 MB |
| Store | 207,044,608 bytes, 197.4 MB | 110,000,000 bytes: over; 420,000,000 since the switch |
| Sync, last 710 documents, server idle | 74.2 s, 9.6 docs/s (about 21 minutes for the corpus) | |

**The three misses it wins.** `job-scheduler` (blind 1), `cache-stampede` (blind 2) and
`resource-leak` (blind 5), and it loses none. The bake-off already named all three as nomic's
vocabulary, fixed by almost every other model. Still missed on it: `leader-election`,
`claim-check`, `backpressure`, `deadlock`, `chatty-io`, `god-object`, `thundering-herd`,
`distributed-rate-limiter` and `design-distributed-cache`, the same as on nomic.

**The decision.** `nomic-embed-text` stays the default (`RAG_EMBED`) and the nightly's
embedder. The 8b store is 4.1 times the default's and over the store ceiling, the model is
4.7 GB, its sync needs a GPU box that a CI runner does not have under the nightly's 25-minute
rule, and its hybrid p95 leaves 7 ms under the budget. It is the floored second embedder:
`hybrid@ollama:qwen3-embedding:8b` in `docs/data/rag-floors.json` holds 40 / 15 / 16 / 17 / 17 /
19 / 17, judged on the owner's machine with `make rag-eval
STORE=sqlite:tmp/bake/rag-qwen3-embedding-8b-9cd9bccaafd1.sqlite EMBED=ollama:qwen3-embedding:8b`
plus `--floors` through `tools/src/rag/eval.ts`. Switching the default is the owner's call.

**Re-decided 2026-11-10.** The owner switched the default to `qwen3-embedding:8b` and accepted
the costs above; the store, latency and memory budgets were raised on this row's measurement,
and the nightly keeps `nomic-embed-text` (`NIGHTLY_EMBED`) and the plain `hybrid` floors. The
record is row 11 of the Results table in `plans/retrieval-quality.md`.

### Local embedder bake-off

Nine Ollama models over the same corpus, all seven sets, one store each (2026-11-09, the
`qwen3-embedding:8b` row 2026-11-10). The table and the rule are in
`plans/retrieval-quality.md`, "Local embedder bake-off". Outcome: `qwen3-embedding:8b` is the
one model that passes the rule (148 against 145, no set lost) and the default since 2026-11-10,
with `nomic-embed-text` kept as the nightly's embedder for the costs under "The 8b row";
`qwen3-embedding:4b` totals 146 but loses one core case and syncs in 58 minutes;
`embeddinggemma` is the only faster model and loses blind-1. The keyword lane carries the
hybrid result on every model.

## Open decisions

1. **What Jev is.** It decides the shape of the tool results and whether `kb_resolve` runs
   `kb.mjs` on a machine with the repo or reads the site's records over HTTP.
2. **The vector store and the embedding model.** The adapter and the embedder are one file
   each; the design does not depend on the choice. Candidates: a local store (LanceDB,
   sqlite-vec) for a single-machine agent; pgvector or Qdrant for a service. Settled: the
   store is `sqlite:<path>`, the Makefile's `RAG_STORE` and the published store of release
   0.1.0 (2026-11-08). Re-settled 2026-11-10: the default embedder (`RAG_EMBED`) is
   `ollama:qwen3-embedding:8b`, the one bake-off model that holds more cases (148 against 145)
   and loses none, the owner taking its 4.7 GB model, 207 MB store and GPU-bound sync as the
   price. `ollama:nomic-embed-text` stays the nightly's (`NIGHTLY_EMBED`) and the published
   store's, since no CI runner syncs 8b inside 25 minutes, and plain `hybrid` keeps its floors.
3. **LLM-drafted phase 2 content.** The waves above assume an agent drafts and a review gate
   holds; say so if the examples must be hand-written. Settled 2026-11-06: agents drafted
   the examples and use cases on every non-theme page, and the `kb-examples` gate keeps each
   on its own page.
4. **Whether the hybrid lane ships as the default.** Narrowed: the `confidence-gated`
   strategy holds all 41 of the oracle's cases and 6 of its 16 paraphrases, so `atlas_find`
   takes the hybrid lane by default when the server runs with `ATLAS_RAG_STORE` set, and the
   keyword lane otherwise. With the case-study slot and summary documents it holds 41, 16 and
   15 of the 20 held-out cases. Open: whether the threshold, 1.025, and the slot hold on a
   second blind set; and whether a stronger local embedder (one `ollama:` or
   `openai-compatible:` run of a larger model, measured the same way) wins the three paraphrases the vector lane misses
   and the keyword lane answers wrongly and surely. Settled 2026-11-09: the hybrid lane is
   the default, the threshold and the slot held on four more blind sets (cases 78 to 157),
   and the bake-off found no local embedder that raises the total without losing a set.

## Delivery

1. Corpus builder, manifest, `kb-rag/1` schema, `site-rag` gate, `make rag`,
   postbuild wiring, contract page row. One pull request; phase 1 is done when
   `make site-build` publishes `site/dist/rag/` and the gate is green.
2. Sync tool with the `file` adapter, then the adapter for the chosen store; the
   search-oracle recall script as the acceptance test.
3. Content model: `examples` and `usecases` blocks, `kb-shape` rules, site rendering, a
   worked page as the reference.
4. Authoring waves per band, through `kb-author`, each its own pull request.
5. The four tool definitions and a smoke run of the agent against the store.

## Progress

- [x] S0 — Prepare: rename the design, add `## Progress`, enable hooks
- [x] S1 — Contract: `kb-rag-1.json`, `CONTRACTS.rag`, golden
- [x] S2 — Builder core `tools/src/rag/rag.ts` with tests
- [x] S3 — Writer and wiring: `site-rag.ts`, postbuild, `make rag`, portability exemption, llms.txt links
- [x] S4 — Gate `site-rag` and its registration (registry, workflow, triage, gates.md)
- [x] S5 — Docs and counts: retrieval contract, testing-the-site, hosting, tools layer, design doc
- [x] S6 — Sync tool: store and embedder interfaces, file adapter, hash embedder, `make rag-sync`
- [x] S7 — Recall eval over `search-oracle.json`, `make rag-eval`
- [x] S8 — Content model: `examples` and `usecases` blocks (data, constants, schemas, KB-017/018, CSS)
- [x] S9 — Writers `kb.mjs examples` / `kb.mjs usecases`, briefs and counts, the reference page
- [x] S10 — Batch authoring workflow `.claude/workflows/kb-examples-batch.mjs`
- [x] Embedders beyond `hash`: `ollama:<model>` and `openai-compatible:<model>` in `tools/src/rag/embed.ts`, checked by `make rag-probe`
- [x] A `sqlite:<path>` store beside `file:<path>` in `tools/src/rag/store.ts`
- [x] MCP server `tools/src/mcp/server.ts`: eight read-only tools, `make mcp` and `.mcp.json`
- [x] The examples and use cases run: every non-theme page carries both blocks
- [x] The `kb-examples` gate against cross-page contamination, in `make validate` and CI
- [x] The sceptic pass: every band reviewed with `reviewer: "sceptic"`, `redraft: false`; 272 pages changed
- [x] The hybrid lane: 16 `via: hybrid` paraphrases in the oracle, reciprocal rank fusion in `tools/src/rag/hybrid.ts`, three lanes in `make rag-eval`, `lane: "hybrid"` on `atlas_find`; 35 of 41 and 7 of 16
- [x] Hybrid strategies: `rrf`, `weighted`, `keyword-first` and `confidence-gated` in `tools/src/rag/hybrid.ts`, `make rag-eval STRATEGY=` with `K`, `WEIGHT` and `THRESHOLD`; `confidence-gated` holds 41 of 41 and 6 of 16 and is the hybrid lane's default, and `atlas_find`'s default lane when `ATLAS_RAG_STORE` is set
- [x] The case-study slot in `confidence-gated` (`SLOT=`, 2 by default) and one `summary.md` per page in the corpus; hybrid 41 / 16 / 15 on old, paraphrases and held-out
