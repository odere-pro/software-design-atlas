---
title: Retrieval-Augmented Generation
description: "Fetch the relevant passages first, then let the model answer from them and say so when they do not hold the answer"
area: ml
owner: Oleksandr Derechei
tags: [machine-learning, read-optimization, latency, data-access]
status: stable
aliases: [RAG, retrieval augmented generation, grounded generation, RAG pipeline, chat with your documents, vector search with an LLM]
solves: [the model answers confidently about things that are not in our documents, our assistant cannot tell us where an answer came from, our knowledge base changes weekly and retraining the model is not an option, the corpus is far too large to paste into the prompt, answers have to be limited to what this particular customer is allowed to see]
asks: [How do I make a chatbot reply from our company handbook and cite the page it used?, What is it called when an AI looks things up in your files before it writes a reply?, How can I get an AI to use my own papers and not make things up?, "Should we chunk, embed and rerank our policy documents at query time instead of fine-tuning the LLM on them?"]
---

# Retrieval-Augmented Generation

Splits knowledge in two: what the model learned during training, and an external index built from your own corpus. The index is searched on every request, so the answer rests on passages you can name. The corpus can change without the model changing.

## What it is
<!--meta block=description-->

A model that answers only from its trained weights cannot cite a source, and changing what it knows means training it again. Retrieval-augmented generation (RAG), named in a 2020 paper, splits documents into passages and searches them when a question arrives. The model then answers from the best matches. Each passage carries its source, and changing the corpus is an ingestion job. Retrieval quality caps answer quality.

## Explained
<!--meta block=explain-->

Retrieval-augmented generation searches your documents when a question arrives and puts the best passages into the prompt. The model then answers from current, citable text instead of only from what training stored in it. Each passage carries its source, so the answer can point to where it came from. You fix a wrong answer by editing the document, not by retraining. Ahead of time, you split documents into passages and turn each into a vector with an [embedding](embeddings.md) model. Fine-tuning means training the model further on your data. Choose retrieval instead when the knowledge changes often, must be cited, or must stay private to some users.

- **Silent misses** A miss gives a confident wrong answer, so fetch many passages, rerank them (re-score with a second model), and abstain when nothing fits.
- **Slower, longer requests** Each request pays a search and a longer prompt, so keep passages few.
- **Chunk size** Chunks too small lose context and too large blur, so split on document structure with some overlap.
- **Stale index** A stale index answers from withdrawn documents, so re-ingest or delete on every change.

**Example.** A handbook holds 10 million tokens. Splitting it into 400-token passages that overlap by 50 gives about 28,600 passages (10,000,000 divided by 350). A question searches the index and takes the top 40, and a reranker keeps 5. The prompt grows by 5 times 400, or 2,000 tokens, instead of an impossible 10 million. The answer cites passage 2. The cost shows up when a document changes. After the refund policy changes, the index still answers from the old text until that one document is re-ingested.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does this go wrong invisibly? Most often at steps 4 and 5: if the passage holding the answer is not kept, steps 6 and 7 still produce a fluent, confident, wrong answer. Step 7 can also assert what correct passages do not say, so retrieval and generation are measured separately."
flowchart LR
    subgraph ING["Ingestion — ahead of any question"]
        D["Documents"] -->|"1 split into passages"| P["Passages"]
        P -->|"2 embed"| V[("Vector index")]
    end
    Q["Question"] -->|"3 embed, search"| V
    V -->|"4 top-k candidates"| R["Reranker"]
    R -->|"5 best few + sources"| A["Prompt assembly"]
    Q -->|"raw question"| R
    Q -->|"raw question"| A
    A -->|"6 question + passages + 'answer from these'"| G["Generator"]
    G -->|"7 answer with citations"| U["Caller"]
    R -.->|"none above threshold: abstain"| U
```

## Variations
<!--meta block=variations-->

- **Hybrid retrieval** — Run a vector search and a keyword search, then fuse the two rankings. The standard production shape, because dense vectors are worst at exactly what users type most literally: identifiers, error codes, product names.
- **Retrieve then rerank** — Over-fetch cheaply, then score the candidates with a slower model that reads question and passage together. Often a large quality gain, since the first-stage ranking only has to get the answer into the candidate set. Cohere Rerank is one hosted reranker.
- **Query rewriting** — Have the model rephrase or decompose the question before searching, so retrieval is not held to the user's wording. A multi-part question becomes several retrievals rather than one that half-matches.
- **Metadata-filtered retrieval** — The model emits structured filters, such as date range or document type, alongside the semantic query. Retrieval is then scoped before ranking rather than trimmed afterwards. Permission and tenant filters belong in the same query, but your code sets them, not the model.
- **Graph-structured retrieval** — Extract entities and relationships during ingestion and traverse them, instead of ranking passages independently. Suits questions that join several documents through known entity relations, which independent top-k ranking reaches poorly. Ingestion costs more. Microsoft GraphRAG, open-sourced in 2024, ships this.
- **Agentic retrieval** — The model decides whether to retrieve at all, and can retrieve repeatedly as it reasons. Retrieval becomes a tool call in a loop rather than a fixed step. Better on hard questions, and unbounded in cost unless the loop is capped. LlamaIndex exposes a query engine as an agent tool for this.
- **Per-sequence and per-token conditioning** — Conditioning means which retrieved text the model reads while it writes. In the 2020 paper, RAG-Sequence uses the same passage for the whole answer, and RAG-Token can use a different one for each token. Both score the output against each passage separately and add up the probabilities. The code sketch on this page does neither: it puts all kept passages into one prompt.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Answers carry provenance**, because every retrieved passage brings its source reference with it.
- **Knowledge is updated by changing documents**, not by retraining, so a correction is live once re-ingestion finishes and the lag is measured.
- **Private and tenant-scoped corpora stay out** of model weights, so nothing is memorised that later has to be unlearned.
- **A corpus far larger** than any context window is usable, because only the selected passages are paid for per question.

### Cons
<!--meta polarity=con-->

- **Retrieval quality caps answer quality**, and a miss produces a confident wrong answer rather than an error.
- **Every request pays a retrieval** round trip plus a larger prompt, so both latency and token cost rise.
- **Chunk size is a two-sided error**: too small loses context, too large dilutes the vector.
- **An ingestion pipeline now has to be operated**, and a stale index answers confidently from withdrawn documents.
- **Changing embedding model means re-embedding the whole corpus** — a migration, not a configuration change.
- **Supplying passages reduces unsupported statements without removing them**; the model can still assert what the passages do not say.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Answers must come from a corpus** that changes faster than a model could be retrained.
- **The answer has to cite its source**, because someone will need to check it.
- **The corpus is private, tenant-scoped**, or far larger than a context window.

### Avoid when
<!--meta polarity=avoid-->

- **The whole corpus fits comfortably** in the context window — supplying it directly is simpler and cannot retrieve the wrong thing.
- **The question is a precise lookup** over structured data, where a query is exact and ranking is a guess.
- **What is missing is learned behaviour rather** than recalled facts — that is a fine-tuning problem, and retrieval will not fix it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A handbook answered from passages it cites** — Split a 10-million-token handbook into 400-token passages that overlap by 50, about 28,600 in all. Each question fetches the top 40, and a reranker keeps 5. The prompt grows by 2,000 tokens instead of 10 million per question. The answer cites the passage it used, so a reader can check it.
- **Hybrid retrieval for what users type literally** — Users search for error codes, identifiers and product names, which dense vectors match poorly. Run a keyword search beside the vector search and fuse the two rankings. The keyword side ranks the exact identifier high, so it reaches the candidate set and the reranker only has to order it.
- **A permission filter in the retrieval query** — Keep passages, their metadata and their permission rows in one database. The permission filter becomes an ordinary filter clause in the same query. A passage the user cannot read is not returned and does not enter the prompt. This holds only while the permission rows are kept current.
- **Re-ingestion driven by a change feed** — The refund policy changes on a Monday. A [change feed](../distributed/coordination/change-data-capture.md) re-embeds that one document and deletes its old passages, so the index stops citing the withdrawn text once re-ingestion finishes. Measure that lag, because until it closes the index answers confidently from the old policy.

### Bad
<!--meta polarity=bad-->

- **Retrieval over a corpus that fits the window** — A short manual fits comfortably in the context window, yet you chunk, embed and rank it. You now operate an ingestion pipeline, and every question risks fetching the wrong passage. Supply the whole manual directly instead, because it is simpler and cannot retrieve the wrong thing.
- **Ranking a precise lookup** — A user asks for the status of one order by its id, and the question goes through vector search. Ranking turns an exact query into a guess, so a near neighbour can come back as the answer. Query the structured data directly instead.
- **Indexing documents to change how the model behaves** — You index style guides so the model writes in the house style. The model keeps writing the old way, because what is missing is learned behaviour, not recalled facts. Retrieval will not fix that; it is a fine-tuning problem.
- **No path for a retrieval miss** — The top passages do not hold the answer, and the model answers anyway. A miss produces a confident wrong answer rather than an error, so nobody notices. Fetch many passages, rerank them, and reply that no document was found when nothing fits.

## Use cases
<!--meta block=usecases-->

- **Answers over documents that change weekly** — Your policies change faster than a model could be retrained. You fix a wrong answer by editing the document, and the correction is live once re-ingestion finishes.
- **Answers a reviewer has to check** — Someone will verify each answer against its source. Every retrieved passage brings its source reference, so the reviewer can open the cited text. The model can still assert what that text does not say.
- **Private, per-tenant documents** — Each customer may see only their own documents. Retrieval filtered by tenant returns only that customer's passages. The corpus stays out of model weights, so nothing is memorised that later has to be unlearned.
- **A corpus far larger than any context window** — The archive will never fit in one prompt. You pay only for the few passages each question selects, at the price of a search and a longer prompt per request.
- **Questions that join several documents** — A question links facts across documents through known entities. Extract entities and relationships during ingestion and traverse them, because independent top-k ranking reaches such joins poorly. Ingestion costs more.
- **An agent that looks things up mid-task** — An [agent](../architecture/ai-agent.md) decides when it needs facts as it works. It calls retrieval as a tool inside its loop, and you cap the loop, because each call adds a search and a longer prompt.

## Code sketch
<!--meta block=sketch-->

```python summary="Python — ingestion once, then retrieve, assemble, generate"
### ingestion — runs when documents change, not per request
def ingest(doc):
    passages = split_on_structure(doc.text, target_tokens=400, overlap=50)
    vectors = [embed(p) for p in passages]  # if this fails, the old passages stay
    # Remove the old passages, or an edited document keeps answering from them. Until
    # the last insert, a question can miss this document. If an insert fails, run
    # ingest again. Run one ingest per document at a time.
    withdraw(doc)
    for passage, vector in zip(passages, vectors):
        index.insert(
            vector=vector,
            payload={"text": passage, "source": doc.url, "acl": doc.acl},
        )

### withdrawal — runs when a document is deleted or replaced by another document,
### and inside every ingest
def withdraw(doc):
    index.delete(filter={"source": doc.url})

### request path
def answer(question, user):
    # Permissions filter INSIDE the query. Filtering after ranking drops the best
    # hits silently, degrading the answer instead of denying it. Check that the
    # store keeps searching until it has enough permitted hits.
    hits = index.search(
        vector=embed(question),
        filter={"acl": {"any_of": user.groups}},
        limit=40,                      # over-fetch: stage one only has to include it
    )
    hits = [h for h in rerank(question, hits) if h.score >= MIN_SCORE][:5]
    # slower model reads question + passage; MIN_SCORE is tuned on the labelled set, so weak matches drop and the abstention below can fire

    if not hits:
        return "I don't have a document covering that.", []

    context = "\n\n".join(f"[{i}] {h.payload['text']}" for i, h in enumerate(hits, 1))
    reply = generate(
        system="Answer only from the passages. Cite them as [n]. "
               "If they do not contain the answer, say so.",
        user=f"{context}\n\nQuestion: {question}",
    )
    return reply, [h.payload["source"] for h in hits]
```

## In the wild
<!--meta block=wild-->

- **Weaviate** — hybrid search since 1.17 (2022); fuses dense and BM25 rankings inside the store rather than in application code. {#wild-weaviate}
- **pgvector** — open-source PostgreSQL extension; vector columns and graph (HNSW) or list (IVFFlat) indexes beside the passages, metadata and permission rows. {#wild-pgvector}
- **Perplexity** — public answer engine; searches the internet, compiles the findings into an answer, and links numbered citations to the original sources. {#wild-perplexity}
- **Amazon Bedrock Knowledge Bases** — generally available since November 2023; managed ingestion, embedding, retrieval and generation, returning answers with citations to the source passages. {#wild-bedrock-knowledge-bases}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Chunk size and overlap** — How passages are split, and how much adjacent text each one repeats. Start at 400 tokens with 50 overlap, then sweep sizes and keep the one with the best recall at k on the labelled set.
- **Retrieval depth: fetch k and rerank k** — How many candidates the cheap first stage returns and how many survive reranking into the prompt. Start near 40 fetched and 5 kept. Raise fetch k until recall at k stops improving, then cut rerank k to fit the token budget. Trades tokens and latency against the chance the answer is present at all.
- **Hybrid fusion weighting** — How dense and lexical rankings are combined. Shifts behaviour between paraphrased questions and literal identifier lookups.
- **Embedding model and index parameters** — Which model produces the vectors, and the approximate-nearest-neighbour build settings that trade recall against query time. Changing the model means re-embedding the corpus.

### Signals to watch
<!--meta polarity=signal-->

- **Recall at k on a labelled question set** — How often the passage containing the answer appears in the retrieved set. The one metric that separates a retrieval problem from a generation problem.
- **End-to-end latency split by stage** — Time in embedding, vector search, reranking and generation. Tells you which stage to spend on rather than guessing.
- **Answer-with-no-citation rate** — How often an answer cites no retrieved passage. Rises when retrieval returns weak hits and the prompt does not force an abstention. This rate misses a citation whose passage does not support the claim, so also check a sample of cited answers against their passages.
- **Index freshness lag** — Time between a document changing and its passages being re-embedded. The measure of how long the system can cite a withdrawn document.

### Failure modes under load
<!--meta polarity=failure-->

- **Confident answer from a missed passage** — The relevant passage falls outside the top k. The model answers from the rest, with no error signal.
- **Literal lookups retrieve badly** — A part number, error code or person name matches nothing well under pure vector similarity. The most precise questions then fail while vague ones succeed.
- **Stale index cites withdrawn documents** — A document is deleted or superseded, but its passages remain in the index. The system keeps quoting a policy that no longer applies.
- **Permission leak through retrieval** — The permission filter is missing or bypassed, so the index returns passages the asker may not read.

### Readiness checklist
<!--meta polarity=check-->

- Retrieval is measured on its own, with recall at k against a labelled question set, so quality regressions are attributable to a stage.
- The permission filter is part of the query. It is not applied to the results after ranking, because that can leave too few permitted hits and silently degrade the answer.
- The prompt makes abstention an explicit option, so weak retrieval produces a refusal rather than an invention.
- Re-embedding is driven by document change rather than a periodic rebuild, and index freshness lag is measured.
- Chunking follows document structure — headings, sections, list boundaries — rather than a fixed character count.
- Retrieval combines dense and lexical search, so exact identifiers are still findable.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Harness Engineering](../../themes/harness-engineering.md) — Retrieve the relevant passages first and let the model answer only from them. {#fluency-harness-engineering}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Evaluation](./evaluation.md) — Retrieval and generation fail differently, so each needs its own metric
- [Materialized View](../distributed/coordination/materialized-view.md) — The passage index is a read model built from the corpus, and inherits exactly its staleness problem
- [Change Data Capture](../distributed/coordination/change-data-capture.md) — Driving re-embedding from a change feed is what keeps the index from citing withdrawn documents
- [AI Agent](../architecture/ai-agent.md) — The loop can call retrieval mid-task instead of only before answering
- [Context Engineering](./context-engineering.md) — The same retrieval discipline, aimed at the agent's own working corpus

**Requires**

- [Embeddings](./embeddings.md) — Passages and questions only become comparable once both are vectors from the same model

**Often confused with**

- [Agent Memory](./agent-memory.md) — This fetches passages from a corpus that already exists; that keeps what an agent learned and wrote down itself.

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — Each cloud sells the retrieval half ready-made, so you configure sources instead of building the pipeline.

<!-- relationships:end -->
