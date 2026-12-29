---
description: "The reasons and the measurements behind the hybrid ranking: the gate, the slot, the lift and the reranker."
tags: [design, tools, rag]
timestamp: 2026-12-29T17:00:00Z
---

# Ranking of the hybrid lane

**Bottom line:** `hybrid.ts` keeps the keyword order when the keyword lane is sure, and it fuses the two lanes when it is not. Measure with `make rag-eval` before you move a value here.

## One pipeline, `lanes.ts`

- The eval, the benchmark and the live lane call `rankLanes`. The ranking that the eval judges is thus the ranking that a client gets.
- The live lane passes `candidates`, so a page outside the filters never reaches the fusion. The eval ranks each stored page.
- The keyword lane keeps each page that it matches, because the fusion needs the whole ranking.

## The query, `queryText`

- The scorer gets lower-case text. The embedder gets the words as the person wrote them, because a model reads case as meaning (`CAP` the theorem, `cap` a limit).

## The fusion

- `fuse` reads ranks and never scores, so the points of the scorer and a cosine never meet on one scale.
- A page scores the sum of weight / (k + rank) over the rankings that hold it. A larger `k` makes the curve flatter, and two middle ranks then win over one first place.
- The first ranking breaks each tie, so a run repeats.
- `DEFAULT_K` is 30 and not the 60 of the paper. With `ollama:nomic-embed-text`, 30 held more cases with the two lanes at weight 1. No value from 0 to 1,000 held all 41 cases of the oracle.
- `weighted` at 1.5 and k=10 held 39 of the 41 cases. No weight up to 5 held all.

## The confidence gate

- The gate reads the ratio of the first score to the second. It is the only step that reads the points of the scorer, and it reads them inside one query.
- Fusion loses cases where the vector lane lifts a near page above a page that the scorer put first by a clear margin. It wins paraphrases where the first two pages of the scorer are almost equal.
- A lookup of one or two words is a name, a shelf or a tag. The scorer answers it by design, so a lookup that matched is confident. A lookup that matched nothing is a word that the scorer does not know.
- `STRATEGY_DEFAULTS` comes from the oracle and the tune half of the golden set. Under a weight of 0.85, a page that only the vector lane likes pushes better pages out of the first three.
- The words of a short question are the words of the page, and an embedder has little to read. A question of `SHORT_MAX_TERMS` words or fewer uses `SHORT_GATE` where that trusts the keyword lane more. Each limit from 5 to 8 held the same cases; 4 lost one.
- `EMBEDDER_KNOBS` has a row for each embedder that needs other values:

| Embedder | Reason | Measured |
|---|---|---|
| `qwen3-embedding:8b` | It puts the correct page first more often than the scorer does on a described problem | A threshold from 1.15 to 1.25 with a weight from 0.25 to 0.6 held each floor; 1.3 lost one case |
| `nomic-embed-text` | The scorer reads `asks` and is better than this embedder on the words of a person | A weight of 2 held each floor; 0.95 to 1.6 lost a blind set, and 2.5 or more lost first answers |

- `settingsOf` refuses a threshold below 1. The margin is never below 1, so such a threshold is always met.

## The case-study slot

- The scorer damps each case study on a description whose best page is not a case study. The margin of the gate says nothing about that. The vector lane has no damp.
- The slot opens when the first page of the scorer is not a case study and the first page of the vector lane is one. The two lanes must also not agree on the first page of the scorer within `AGREE_DEPTH`.
- The slot puts in one page and does not fuse. The question also needs the patterns, and the scorer orders them well.
- When the gate fused, it already did not trust the first page. The slot then opens without the agreement test. `slotWhenFused: false` brings the test back.
- The damp is about equal for each case study, so the order of the case studies among themselves is still evidence. The slot thus opens on a trusted first page too, when the two lanes put the same case study first.
- A slot at rank 2 keeps the first page of the scorer. Rank 3 held the same cases, and rank 1 lost one.

Two systems that are alike embed near each other. The first case study of the vector lane is thus often a neighbour of the correct one. `slotCandidate` takes the first rule that applies:

1. The two lanes put the same case study first: take that one.
2. Take the first of the `AGREE_DEPTH` best case studies of the vector lane that the keyword lane ranks within `SLOT_KEYWORD_DEPTH`.
3. Take the second case study of the vector lane when its keyword score beats the first by the threshold. It must be among the `AGREE_DEPTH` best case studies of the keyword lane.
4. In all other cases, take the first case study of the vector lane.

`SLOT_KEYWORD_DEPTH` is the depth that the oracle judges. With `ollama:nomic-embed-text`, each depth from 5 to 20 held the same cases. The first case study of the vector lane alone held one fewer.

## The agreement lift

- The gate judges a whole ranking by its first two pages. A correct page at rank 5 or 7 stays there, also when the vector lane puts it first. `agreementLift` moves such a page to `LIFT_RANK`.
- Two lanes that read a question in different ways and both rank a page high are better evidence than one lane. A page that one lane alone likes does not move.
- `LIFT_RANK` is 2, so the first page stays. The measurement used the pages of 2026-12-27 and the two embedders above. Rank 2 held each floor at a vector depth of 2 or 3 and a keyword depth of 8 or 10. Rank 3 held one case fewer. A keyword depth of 20 lost one case.

## The pages of the vector lane

- `vectorPages` scores a page by its best document, or by the sum of its three best with `top3`. A hit cites the one best document in the two forms.
- The sort is stable, so equal scores keep the order of the store, which is the order of the ids.
- A stored vector of another width throws `VectorWidthError`. A store from another embedder is the usual cause.

## The reranker, `rerank.ts`

- The lanes score each page alone. A model that sees the first pages side by side can tell the correct answer from its neighbours.
- The model gives one letter. The probability of that letter says how sure it is, and under `BAR` nothing moves. Only the picked page moves, so a question with more than one answer keeps them all.
- It is off until `ATLAS_RAG_RERANK` names a model. A call takes less than a second, and the model takes gigabytes of memory.
- A call is tried one time, because a search waits for it and already has a ranking.
- `RERANK_DEPTH` is 6. A depth of 5 to 7 held each floor, and 8 lost a core case. More pages give a neighbour more chances to win.
- `pickOf` reads a letter with a space and one without. The more likely one counts.
- `promptOf` states the question two times, because the cards are longer than the question.
- `cardOf` adds the solved problems of a page. Without them, the model takes the page that names the symptom, not the page that answers it.
- The tune half and the oracle gave the depth, the bar and the prompt. The figures are in [retrieval-quality.md](../../../plans/retrieval-quality.md).
