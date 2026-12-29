---
title: Video Recommendations
description: Ranking about a billion videos down to five per request with staged retrieval and a multi-task ranker
area: designs-advanced
owner: Oleksandr Derechei
tags: [machine-learning, read-optimization, latency]
status: stable
aliases: [recommendation system, recsys, up next, recommender system, recommendation engine, next video, autoplay, candidate generation]
asks: [How do I build a system that suggests which clip a viewer should watch after the current one?, Which machine learning design narrows a giant catalog of clips in steps to a handful picked for each viewer?, How does a site with so many clips know which ones I would like to see?, "How do I combine two-tower embedding retrieval, a light pre-ranker and a multi-objective heavy ranker within 250 ms?"]
---

# Video Recommendations

The "up next" slot walked end to end, for engineers designing a recommender.

## The question
<!--meta block=description-->

How does a video recommendation system pick what plays next? Scope it to the up-next slot on a YouTube-sized platform: about a billion videos, a billion daily users, five suggestions and a 250 millisecond window. You cannot score a billion videos in that time, so the system narrows aggressively before it ranks carefully.

## Explained
<!--meta block=explain-->

A video recommender picks the 5 videos to play next out of about a billion in roughly 250 ms, by narrowing in stages. Many candidate generators propose videos whose embedding (a learned list of numbers) is close to the viewer's. Others start from the video being watched, from popularity or from random exploration. A cheap model trims the pooled ten thousand or so to a few hundred. A heavy model then scores those, predicting several outcomes at once, such as watch time, like and share. A final step balances those predictions against variety, freshness and creator health (whether uploaders keep an audience). It costs three things. A video dropped early is lost for that request, so measure recall at each stage (the share of good videos kept). The system optimises the goal you set, so a goal of clicks promotes clickbait. The heavy model costs compute and its scores are hard to explain, so test it live.

**Example.** Scoring all 1 billion videos in 250 ms needs 4 billion scores a second for one viewer, so the funnel cuts first. Generators propose about 10,000 videos. The light model keeps 300. The heavy model scores those 300 and the final step picks 5. A brand-new video has no views, so a history-based generator never proposes it. A content-based generator, which reads the video's own text and visuals, puts it into the pool. The rankers may still score it low, so a small share of slots is reserved for exploration. The cost is that those slots go to unproven videos.

## How the system is built
<!--meta block=architecture-->

There can be hundreds of **candidate generators**. Many query a vector index built with a library such as ScaNN or Faiss. Some are universal, such as the most popular videos. Some follow the viewer's history, and some match a video's own content. A cheap **light ranker**, such as gradient-boosted trees tuned for recall, trims the pooled videos to a few hundred. A heavy **ranking model** then scores that short list with the full feature set, predicting several outcomes. A **re-ranking** layer applies a value model, a weighted sum of those predictions. It then adjusts for diversity, freshness and creator health, and fills the exploration slots with videos that skip the ranker scores.

```mermaid caption="How do a billion videos become five in 250 ms? Each stage passes on fewer videos, so the costly model scores only a few hundred."
flowchart LR
    Req["Request: user + context video"] -->|"seed"| CG["Candidate generation"]
    CG -->|"~10k candidates"| LR["Light ranker (recall-first)"]
    LR -->|"few hundred"| HR["Heavy ranker (multi-task)"]
    CG -->|"exploration videos, unranked"| RR
    HR -->|"scored shortlist"| RR["Re-ranking (value model, exploration slots)"]
    RR -->|"final slate"| Out["Top-5 up-next"]
```

## The trade-space
<!--meta block=tradespace-->

Two choices shape the design: the **objective** and the **model**. Maximising click-through rate rewards clickbait thumbnails that win the click and lose the viewer. Total watch time controls for that, but drifts toward addictive or merely-long content. Quality-adjusted watch time also counts ratings, completion and sharing, but still ignores creators. The final target is long-term satisfaction balanced across viewers, creators and the platform, since over-optimising any one can erode the others. It is slow to measure, so use proxies such as surveys and return rate.

A plain multilayer perceptron (MLP) on concatenated features is easy but learns feature interactions poorly and ignores watch order. A deep learning recommendation model (DLRM) embeds categories such as ids, passes numbers through an MLP and models interactions with pairwise dot products. It combines a list of watched ids into one vector, so their order is lost. A transformer sequence ranker can use that order if each action carries its position, as in Taobao's ranker (Alibaba, 2019). Test that order helps: Pinterest found that it did not (TransAct, 2023). A transformer costs more compute and is harder to debug.

Two-tower candidate generators can be trained with the other videos in a batch as negatives. Popular videos then appear as negatives too often, so YouTube corrects for that (Yi and colleagues, 2019).

The heavy ranker is multi-task, with one head per outcome, such as watch time, click, like or return visit. Outcomes can conflict. YouTube's ranker for this slot (Zhao and colleagues, 2019) therefore lets each outcome weight the shared layers differently. Logged engagement also reflects the slots the old ranker chose, so the heads learn position as well as appeal. Feed slot position as a training feature and fix it to one value at serving.

```mermaid caption="Which objective should the ranker serve? Each step right reduces a failure of the one before."
flowchart LR
    CTR["Maximise click-through rate"] -->|"rewards clickbait"| WT["Total watch time"]
    WT -->|"drifts to addictive / merely-long content"| QWT["Quality-adjusted watch time"]
    QWT -->|"ignores creators"| LTS["Long-term satisfaction: viewers, creators, platform"]
```

## Concepts it builds on
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Embeddings](../patterns/ml/embeddings.md) {#tour-embeddings}

Many candidate generators use two-tower embeddings: a user tower and a video tower trained so their dot product predicts engagement. Video vectors are computed ahead and put in an approximate nearest-neighbour index, so a request compares against a small part of the billion. The index misses some close videos, so check its recall against exact search.

**Runs as:** CLIP, YouTube recommendations, sentence-transformers, ByteDance Monolith.

### [Feature Engineering](../patterns/ml/feature-engineering.md) {#tour-feature-engineering}

Both the context video and each candidate contribute content and engagement features. User features split into slow profile signals and fast session behaviour. Raw engagement counts favour older videos, so normalise them for a video's age and add recent view velocity. Slow features can be cached, while session signals must be fresh.

**Runs as:** Stripe Radar, Airbnb Chronon, Feast.

### [Evaluation](../patterns/ml/evaluation.md) {#tour-evaluation}

Score each prediction head on its own. Score the final order with normalized discounted cumulative gain (NDCG) and mean average precision (MAP), which reward good videos near the top, and check diversity. The final check is an A/B test on watch time, return rate, viewer surveys and creator reach. A new model can win at first because it is different (the novelty effect), so plan a test long enough for that to fade.

**Runs as:** scikit-learn sklearn.metrics, TensorFlow Model Analysis, MLflow mlflow.genai.evaluate, Inspect, Spotify Confidence.

### [Generalization](../patterns/ml/generalization.md) {#tour-generalization}

The ranker must work on users and videos with little history, and on tastes that change. Validate on days later than the training data, score new users and new videos separately, and retrain as behaviour drifts. A ranker trained on its own choices keeps favouring popular videos, so reserve some exploration traffic to collect data on the rest.

**Runs as:** Keras EarlyStopping, scikit-learn cross-validation, Azure Machine Learning model monitoring, Hugging Face PEFT.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If your video recommender needs… | Lean | Reach for |
| --- | --- | --- |
| To search about a billion videos in 250 ms | Multi-stage | Candidate generation from [embeddings](../patterns/ml/embeddings.md) + light ranker before the heavy model |
| To use the order of recent watches | Sequence model | Transformer sequence ranker with positions, if you accept its compute and debugging cost |
| One model to serve several engagement signals | Multi-task | Shared layers with a head per signal; if signals conflict, let each head weight those layers |
| A new video with no views to get a fair chance | Cold start | Content-based candidate generation + slots reserved for exploration |
| To know whether a new ranker is better | Live test | Offline [evaluation](../patterns/ml/evaluation.md), then an A/B test |

## Related areas
<!--meta block=siblings-->

- [ML System Design](./ml-system-design.md) — The delivery framework this case study is an application of.
- [Bot Detection](./bot-detection.md) — Another machine learning system walked end to end, against accounts that try to evade it.
- [Harmful Content](./harmful-content.md) — Also puts a cheap model before a heavy one, to enforce policy.
- [GenAI at Scale](./genai-scale.md) — How to spread the training and serving of large generative models over many machines.
