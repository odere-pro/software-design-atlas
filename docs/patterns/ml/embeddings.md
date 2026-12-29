---
title: Embeddings
description: Learned dense vectors that place similar entities close together
area: ml
owner: Oleksandr Derechei
tags: [machine-learning, transformation, read-optimization]
status: stable
aliases: [vector embeddings, embedding vectors, word embeddings, dense vectors, vector representations, two-tower model]
solves: [keyword search misses obvious near-matches because the words do not overlap, I have ten million product ids and one column per id blows up my model, I need the most similar items out of a huge catalogue in milliseconds, my model treats every id as unrelated and learns nothing from lookalikes, I want to group users by how alike they are without defining the categories first]
asks: [How do I turn products or words into short lists of numbers so similar ones end up near each other?, What is the machine learning technique that replaces one-hot encoding with compact learned coordinates for users and items?, How can a computer tell that two videos are alike when their titles share no words?, How many dimensions should I train for user and item representations before nearest-neighbour retrieval stops improving?]
---

# Embeddings

Represents entities as learned dense vectors in a shared space where nearness means similarity. A model then generalizes across related items, and nearest-neighbour search finds the closest candidates to a query fast.

## What it is
<!--meta block=description-->

One-hot encoding gives each of millions of users or items its own column, so the model learns each one alone and a new entity has nothing. An embedding replaces each with a short learned vector, typically 64 to 1024 numbers, so similar entities sit close together. The training objective decides what similar means, so knowledge carries across entities and nearest-neighbour lookup finds the closest ones fast.

## Explained
<!--meta block=explain-->

An embedding replaces an id, such as a user, a video or a word, with a short list of learned numbers (typically 64 to 1024). Things that behave alike get nearby lists. You train it by picking a notion of similarity, starting from random numbers and nudging pairs that should match closer and pairs that should not further apart. Enough nudges make the space settle into clusters without anyone naming categories. Choose it over one-hot encoding when you have millions of ids. Embeddings share structure between similar ids and let you find nearest neighbours fast.

- **Narrow meaning** Similar means only what your training pairs made it mean, so choose pairs that match the goal.
- **Cold start** A new item with no interactions has no useful vector, so start it from its title and attributes.
- **Width tuning** Too few numbers lose structure, too many cost storage and search time, so tune against a downstream metric.
- **Ageing vectors** Vectors age as behaviour shifts, so retrain or re-embed on a schedule.

**Example.** A video service has 10 million users. One-hot input gives each user a 10-million-wide vector with one 1 in it. A 64-number embedding stores 64 numbers at 4 bytes each, 256 bytes per user, so the whole table is 10,000,000 times 256 bytes, 2.56 gigabytes (GB). Two users who watch the same late-night videos end up near each other, so a model that learned from one can serve the other. The cost shows on launch day: a new video has no watch history, so its vector comes from its title and tags until about a week of watches arrives to retrain it.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a query find its nearest items without scoring the whole catalogue? Both towers output into one shared vector space, so a dot product between a query vector and an item vector is a match score. Item vectors are computed offline into an approximate nearest-neighbour (ANN) index, so at serve time only the query tower runs and the index returns the top-k."
flowchart LR
    U["User / query"] -->|"encode online"| UT["Query tower"]
    I["Item / candidate"] -->|"encode offline"| IT["Item tower"]
    IT -->|"item vectors, pre-indexed"| ANN["ANN index"]
    UT -->|"query vector"| ANN
    ANN -->|"top-k by dot product / cosine"| K["Top-k items"]
```

## Variations
<!--meta block=variations-->

- **Matrix factorization** — Factor an interaction matrix (users × items) into two thin matrices, users × k and items × k, so their product reconstructs the observed cells. Forcing each entity through only k numbers makes the decomposition discover shared behavioural patterns; the similarity comes from that low-rank compression, not from explicit pairwise nudges. Cheap, well-understood, and still a common retrieval baseline, trained with alternating least squares (ALS) or stochastic gradient descent (SGD).
- **Two-tower / contrastive learning** — Separate encoders for the query side and the candidate side output into the same space. You train on positive and negative pairs, using the other rows of a batch as free "in-batch negatives". Typical losses are triplet loss and InfoNCE. Candidates are pre-embedded into an index and only the query tower runs online. An approximate index such as Facebook AI Similarity Search (FAISS) over those vectors makes retrieval over billions of items fast.
- **Graph embeddings** — For relational data, such as who follows whom or what is bought together. Transductive methods (node2vec, DeepWalk) run random walks and a word2vec-style objective to learn one vector per node in the training graph, but a new node has no vector until you retrain. Inductive methods (GraphSAGE and most graph neural networks) learn a function that computes a node's vector from its features and neighbourhood, so new nodes get embeddings at inference. They need usable features or neighbours.
- **Pre-trained, then fine-tuned** — Start from a model already trained on a huge general corpus. Examples are an open text encoder such as E5 or BGE, Contrastive Language-Image Pre-training (CLIP) for images, or a hosted embedding API. Fine-tune it on task-specific data instead of training from scratch. The cheapest path to a usable space, and the first to try.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Compact per entity** — one short vector replaces a column per id, so the model input width stays fixed, though table storage still grows with entity count (2.56 GB for ten million at 64 floats).
- **Enables fast similarity search**: pre-index candidates once and retrieve nearest neighbours over huge catalogues with only the lightweight query encoder running online.
- **Transferable** — a vector trained for one task (say, recommendations) can be handed to a neighbouring team as a ready-made input feature.
- **Inductive and content-based setups** can represent a brand-new entity from its attributes, without waiting for a retrain.

### Cons
<!--meta polarity=con-->

- **"Similar" means only what the training objective** made it mean — co-watch closeness is not conceptual similarity.
- **Purely behavioural vectors are useless** for a new entity with no interactions until a content-based embedding is blended in.
- **Dimensionality is a real tradeoff** — higher costs more to train, store, and search; too low loses structure — so it has to be tuned per use case.
- **Hard to evaluate directly**; only downstream metrics judge quality. Mining hard negatives (wrong candidates that look close to the right one) and keeping vectors fresh adds infrastructure work.
- **Version lock** — a new model makes old vectors incomparable, so re-embed and re-index every candidate and roll the query side out with them.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need to represent high-cardinality categorical entities** — millions of user or item IDs — without a separate column per value.
- **You need the most similar items** to a query, fast, over a very large candidate set — retrieval, semantic search, or the retrieval step of a retrieval-augmented generation (RAG) pipeline.
- **You want to carry knowledge across tasks** by feeding a rich learned representation into a downstream model instead of hand-crafted features.
- **You want to cluster or segment entities** by proximity — user segmentation, topic discovery, near-duplicate detection.

### Avoid when
<!--meta polarity=avoid-->

- **The inputs are few in number** or already numeric — an embedding just adds cost.
- **You cannot define a meaningful notion** of similarity, or you lack the interaction or pair data to train one.
- **Matching must be exact, interpretable, and auditable** — a learned vector space is opaque, and at scale its nearest-neighbour search is approximate.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Embed ten million users in 64 numbers each** — A video service replaces a 10-million-wide one-hot input with a 64-number vector per user. The model input width stays fixed as users join, though the table grows by 256 bytes per user, 2.56 GB at ten million. Two users who watch the same late-night videos land close together, so what the model learned from one serves the other.
- **Pre-embed the catalogue and run only the query tower online** — Train a query encoder and a candidate encoder into one space, using the other rows of each batch as negatives. Embed every candidate once into an approximate nearest-neighbour index. At request time only the light query encoder runs, so retrieval over a huge catalogue skips a full scan. You pay twice: results are approximate, and a new model means re-embedding and re-indexing every candidate.
- **Start a new video from its title and tags** — A new video has no watch history, so a purely behavioural vector is useless on launch day. Blend in a content-based vector built from its title and tags. The video can be recommended on launch day, before anyone has watched it. Retrain its vector once about a week of watches arrives.
- **Fine-tune a pre-trained encoder before training from scratch** — When a model trained on a large general corpus already encodes most of the structure you need, start from it and fine-tune on your task data. You get a usable space for the least training cost. Judge it by a downstream metric such as recall@k, because the training loss alone does not show the space is useful.

### Bad
<!--meta polarity=bad-->

- **Treat co-watch closeness as shared meaning** — You train vectors on co-watch pairs, then use them to find videos on the same topic. Videos watched in the same session sit close even when their topics differ, so the results look wrong to anyone expecting topic matches. Similar means only what your training pairs made it mean. Pick pairs that match the goal.
- **Ship a new model without re-embedding the index** — You roll out a retrained query encoder but keep the candidate index built by the old model. The two sets of vectors are no longer comparable, so nearest-neighbour results turn to noise. If the vector width is unchanged, nothing raises an error. Re-embed and re-index every candidate, and roll the query side out with them.
- **Embed a handful of numeric inputs** — A model with a few inputs that are already numeric gains nothing from an embedding layer. You pay to train, store and tune the vectors. You get no shared structure back, because there is no large set of ids to share it across. Feed the numbers in directly.
- **Match by nearest neighbour where results must be exact and auditable** — A learned vector space is opaque, and at scale its nearest-neighbour search is approximate. You cannot explain to an auditor why two items sit close, and you cannot promise the true nearest one came back. Use an exact lookup or an explicit rule there instead.

## Use cases
<!--meta block=usecases-->

- **Candidate generation for recommendations** — Two-tower vectors place users and videos in one space, and an approximate nearest-neighbour index returns the closest videos for each user. You cut a huge catalogue to a short list before a heavier ranking model runs.
- **The retrieval step of a RAG pipeline** — Embed your documents once into an index and embed each question at request time. The nearest chunks go to the language model, so its answer draws on your own text.
- **Semantic search over text** — Encode queries and documents with a sentence encoder. A query then finds documents that mean the same thing even when they share no words.
- **User segmentation and topic discovery** — Cluster entities by distance in the vector space. You find segments or topics that no one named in advance.
- **Near-duplicate detection** — Train or pick vectors on item content, so closeness means sameness. Items whose vectors sit very close are then likely copies. You flag reposts or duplicate listings by distance instead of by exact text match.
- **New accounts in a follower graph** — An inductive graph embedding computes an account vector from its features and neighbours. A new account that arrives with a profile or its first follows is placed by its network position at once, with no retrain. An account with neither has nothing to place it by.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — two-tower retrieval: cosine similarity and top-k over a candidate set"
type Vec = number[];

const dot = (a: Vec, b: Vec) => a.reduce((s, x, i) => s + x * b[i], 0);
const cosine = (a: Vec, b: Vec) =>
  dot(a, b) / (Math.sqrt(dot(a, a)) * Math.sqrt(dot(b, b)) || 1);

// Item vectors come from the item tower, indexed offline.
const catalog = [
  { id: "sci-fi-epic", vec: [0.9, 0.1, 0.2] },
  { id: "true-crime",  vec: [0.2, 0.2, 0.9] },
];

// At serve time only the query tower runs.
const user: Vec = [0.85, 0.15, 0.25];

catalog
  .map((it) => ({ id: it.id, score: cosine(user, it.vec) }))
  .sort((a, b) => b.score - a.score)
  .slice(0, 1);   // → sci-fi-epic
// A real catalogue replaces this linear scan with an approximate index.
```

## In the wild
<!--meta block=wild-->

- **CLIP** — OpenAI, 2021; trains an image encoder and a text encoder into one shared space, and a common source of pre-trained vectors. {#wild-clip}
- **YouTube recommendations** — Described 2016; a deep candidate generator embeds users and videos, then nearest-neighbour search cuts millions of videos to hundreds. {#wild-youtube}
- **sentence-transformers** — Open-source library, actively maintained; ships pre-trained text encoders whose vectors work out of the box for semantic search and clustering. {#wild-sentence-transformers}
- **ByteDance Monolith** — Open-sourced 2022; real-time training whose collisionless embedding tables update online, so vectors track fresh behaviour; runs in BytePlus Recommend. {#wild-monolith}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Vector dimensionality** — The width of the learned vector. Sweep it per catalogue and task against the downstream metric and recall at k. The cost side is under Trade-offs.
- **Similarity metric** — Cosine, dot product or Euclidean distance. It has to match the objective the vectors were trained under, and the index must be built for the same metric.
- **Approximate index build and search parameters** — Graph-based indexes expose a build-time neighbour count and a query-time candidate breadth; partition-based ones expose how many partitions a query probes. Both trade recall against latency and memory. Sweep each parameter against exact search on a sampled query set and keep the cheapest setting that meets your target recall at k.
- **Refresh cadence** — How often changed and newly created entities are re-embedded, and whether the index is rebuilt wholesale or updated incrementally.
- **Encoder batch size and placement** — Batch size and hardware for the offline embedding job, and whether the query encoder runs in-process or as a separate service.

### Signals to watch
<!--meta polarity=signal-->

- **Approximate recall against exact search** — Recall at k for the served index measured against a brute-force scan on a sampled set of queries — the only direct read on how much the approximation costs. Set the floor from the downstream metric (the lowest recall where it stays flat) and alert on a drop from the launch baseline.
- **Nearest-neighbour query latency percentiles** — p50 and p99 for the retrieval step, separate from the encoder, so an index regression is not hidden by model time.
- **Index freshness lag** — Time between an entity changing and its new vector being searchable.
- **Share of requests with no vector** — Fraction of queries or candidates falling back because the entity has never been embedded.
- **Downstream task metric** — Click-through, conversion or retrieval hit rate — vector quality cannot be read off the vectors themselves, so the downstream number is the real signal.

### Failure modes under load
<!--meta polarity=failure-->

- **Rebuild outruns its window** — Index build time grows with the catalogue until rebuilds queue behind each other and served vectors drift steadily further out of date.
- **Memory exhaustion** — Dimensionality times entity count times index overhead exceeds resident memory; the index spills and query latency collapses.
- **Silent recall decay** — A search parameter tightened for latency degrades result quality while every latency dashboard stays green — nothing in the serving path notices worse neighbours.
- **Cold entities after a bulk import** — A launch adds entities faster than the embedding job runs, so they are invisible to retrieval until it catches up.
- **Mixed model versions in one index** — Vectors from an old and a retrained model share an index, and distances between them stop meaning anything.

### Readiness checklist
<!--meta polarity=check-->

- Measure recall at k against exact search before launch, and re-measure whenever index parameters change.
- Version the model and the index together: one index holds vectors from exactly one encoder version, and cutover is atomic.
- Define the cold-start path for entities with no interaction history — attribute-based vectors or an explicit fallback ranker.
- Know the full rebuild time and confirm it fits inside the freshness target with headroom for catalogue growth.
- Size resident memory from dimensionality, entity count and index overhead, with a plan for the next order of magnitude.
- Wire up a downstream metric, since quality cannot be judged from the vectors alone.
- Confirm the query-time similarity metric is the one the vectors were trained and indexed under.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [ML System Design](../../themes/ml-system-design.md) — The default representation for categorical, graph, and text signals {#fluency-ml-system-design}
- [Harmful Content](../../themes/harmful-content.md) — Inductive user embeddings capture creator risk, reusable across the platform {#fluency-harmful-content}
- [Bot Detection](../../themes/bot-detection.md) — Inductive graph embeddings place an account by its network position {#fluency-bot-detection}
- [Video Recommendations](../../themes/video-recommendations.md) — Two-tower embeddings drive candidate generation and approximate nearest neighbour (ANN) retrieval {#fluency-video-recommendations}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Feature Engineering](./feature-engineering.md) — Feature engineering decides which signals get embedded and how they are encoded
- [Evaluation](./evaluation.md) — Embeddings are judged by downstream metrics like recall@k, not their training loss alone
- [Generalization](./generalization.md) — Shared structure lets learning transfer to rare and unseen entities
- [Agent Memory](./agent-memory.md) — Indexing distilled facts is what lets recall scale past the window

**Enables**

- [Retrieval-Augmented Generation](./rag.md) — The retrieval step of a retrieval-augmented generation (RAG) pipeline is the most common reason to build an embedding index

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — Every cloud sells the vector index, so you do not run the similarity search yourself.
- [Search engines](../../comparisons/search-engines.md) — Which search engine can hold and query your embeddings.

<!-- relationships:end -->
