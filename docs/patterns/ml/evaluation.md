---
title: Evaluation
description: "Measuring an ML system as a stack, with offline metrics that predict online results"
area: ml
owner: Oleksandr Derechei
tags: [machine-learning, validation, testability]
status: stable
aliases: [offline evaluation, model metrics, model evaluation, ML evaluation metrics, sliced evaluation]
solves: [accuracy is 99% but the model is useless because positives are rare, my offline metric improved but the A/B test did not move, I do not know which metric proves this recommender is actually better, how do I measure a system whose right answer is subjective, "my model only sees the outcomes of its own past choices, so the numbers may be flattering it"]
asks: [How do I choose metrics to decide whether a new machine learning model is good enough to release?, What is the practice of scoring a model per user segment and blocking launch when the worst one fails?, How can I tell if my AI is really doing a good job for everyone?, Should we gate model releases on per-segment recall and check that offline AUC gains correlate with live experiment results?]
---

# Evaluation

Measures whether a machine learning (ML) system works, as a stack: business objective, product metric, ML metric and methodology. An offline metric counts only if it predicts online results.

## What it is
<!--meta block=description-->

A team that optimises a number disconnected from the business ships noise or harm while the dashboard reports a win. Evaluation ties the business goal to a product metric, an ML metric and the method that produces it. One average also hides failures, so you break every metric down by segment, such as new users, tail queries and each language. You then gate a release on the worst segment.

## Explained
<!--meta block=explain-->

Evaluation tells you whether a machine learning (ML) system does its job, and by how much. You pick a metric at each layer of the chain. Then you check that a gain on the cheap offline metric shows up in the live product metric. Without that check, an offline gain may not appear in a live test, or the metric may climb while users leave. Choose it over one headline score when positives are rare or the system serves different groups. A single average hides the groups where the system fails. Break each metric down by segment and block a release when any segment drops below its floor.

- **Moving target** Offline metrics approximate live behaviour, so check them against online results.
- **Slow labels** Labels are slow and costly, so for rare positives sample by model score and weight each by the inverse of its sampling probability.
- **Self-confirming loop** A model that trains on its own decisions confirms itself, so keep a held-out set and some random traffic.
- **Human review** Generated text resists one number, so add a human review sample.

**Example.** A fraud model scores 100,000 transactions, of which 1,000 are fraud: 800 card-present and 200 online. It catches 760 card-present and 40 online, 800 in all, so overall recall is 80%. By segment, card-present recall is 760 of 800, 95%, and online recall is 40 of 200, 20%. With a floor of 70% per segment, the release is blocked on online fraud, which the 80% average hid. The cost is labelling: confirmed fraud arrives weeks later, so this check runs on last month's data.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a business goal become a number you can trust? Each layer ties back to the objective. The offline ML metric counts only if it predicts the online product metric (the dotted check). A release ships only when every segment clears its floor and the model then passes shadow mode and an A/B test."
flowchart TB
    BO["Business objective"] -->|"drives"| PM["Product metric (online, A/B test)"]
    PM -->|"proxied by"| MM["ML metric (offline: PR-AUC, NDCG, ...)"]
    ME["Methodology: splits, labels, sampling"] -->|"produces"| MM
    CH["Challenges: imbalance, slow labels, feedback loops"] -->|"complicate"| ME
    MM -.->|"must predict"| PM
    MM -->|"split by segment"| SG{"Every segment above its floor?"}
    SG -->|"yes"| LIVE{"Shadow mode, then A/B test: both pass?"}
    SG -->|"no"| BLOCK["Block the release"]
    LIVE -->|"yes"| SHIP["Release"]
    LIVE -->|"no"| BLOCK
```

## Variations
<!--meta block=variations-->

- **Classification** — Precision and recall at a chosen threshold, summarized by the precision-recall curve. The area under the curve (AUC) of that plot, PR-AUC, reflects precision on the rare class. The receiver operating characteristic (ROC) curve can look high for a weak model under class imbalance. Set the threshold from the cost of a false alarm against a miss, or from reviewer capacity.
- **Recommenders** — Ranking metrics: normalized discounted cumulative gain (NDCG), mean reciprocal rank (MRR) and Hit@K. Add catalogue coverage and calibration, and measure over whole sessions rather than single impressions. Interleaving shows two rankers to the same user, so it needs less traffic than an unpaired A/B test. It ranks two rankers against each other but does not measure absolute or long-term effects.
- **Search & information retrieval** — Rank-aware metrics at a cutoff k (NDCG@k, mean average precision (MAP), MRR) over a graded-relevance test set. Include head, torso and tail queries in that set. Click logs carry presentation bias, so debias click labels with inverse-propensity weighting, or compare rankers online by interleaving, which sidesteps position bias.
- **Generative** — No single scalar. Combine word-overlap scores, such as bilingual evaluation understudy (BLEU) and recall-oriented understudy for gisting evaluation (ROUGE), with semantic similarity (BERTScore) and fact-checkers. Add safety and toxicity classifiers, and periodic human preference ratings. Track how well the automated proxies agree with human judgement.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The stack forces every metric** to trace back to the business objective, catching the classic trap of optimizing a number users do not care about.
- **Choosing the right metric for the data** makes a useless model easier to spot, provided the split and slices are sound. Examples are PR-AUC over ROC-AUC under imbalance, and rank-aware metrics for ranking.
- **Offline evaluation gives a fast** iteration loop, and shadow mode lets a model be validated before it ever affects a user.
- **Interleaving and importance sampling** cut the traffic needed to compare rankers and the labels needed for rare classes. Measurement then stays affordable, but small lifts still need enough samples.

### Cons
<!--meta polarity=con-->

- **Offline metrics only approximate a moving target**, so validate them continually against online results. Divergence between a short-term metric (click-through rate) and a long-term one (retention) signals a trap.
- **High-quality labels are expensive** and slow, and under class imbalance random sampling wastes budget and inflates variance.
- **Feedback loops let a model train** on its own decisions and confirm itself. Evaluation therefore needs exploration traffic and a golden set unaffected by the model's own decisions.
- **Generative quality resists any single** number, so evaluation stays partly subjective and human-dependent.
- **Small slices** give noisy estimates, so report confidence intervals and set a minimum slice size before gating a release.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need to prove a new model** is actually better than the current one, not just different on an offline number.
- **The positive class is rare** and accuracy is misleading, so you need PR-AUC, recall at a precision threshold, or impact-weighted metrics.
- **Designing how a system will be judged** — a recommender, search, or generative system each needs its own metric family.
- **You must connect an offline metric** to a business outcome and show the two move together before trusting the offline loop.

### Avoid when
<!--meta polarity=avoid-->

- **The model is a low-stakes prototype**, such as an internal demo that decides nothing. A simple baseline and one metric are enough, and the full stack costs more than a wrong answer.
- **Labels and traffic are too few** to measure segments or run any online comparison, even interleaving. Per-segment floors then react to noise. Report one overall metric with its confidence interval, and review individual errors by hand.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Gate a fraud release on its worst segment** — Overall recall reads 80%, but online recall is 20% against 95% card-present. A 70% floor per segment blocks the release on online fraud, which the average hid.
- **Sample labels by model score when positives are rare** — Random sampling under imbalance spends your labelling budget on easy negatives and inflates variance. Sample more where the model scores high, then weight each label by the inverse of its sampling probability. The estimate stays unbiased while every case keeps some chance of selection.
- **Rule out regressions cheaply before an online test** — Run the new model against the offline proxy first. Then run it in shadow mode on copied live requests, where it affects no user. Only a candidate that passes both goes to an online experiment. Then check that the offline gain and the online result move together. An offline metric you have not validated can climb while users leave.
- **Score generated text with several signals and a human sample** — A summariser has no single number. Pair overlap scores such as BLEU or ROUGE with a periodic human preference sample. Track how well each automated score agrees with the humans, so you know which cheap proxy to trust between review rounds.

### Bad
<!--meta polarity=bad-->

- **Report one accuracy figure on a rare class** — A model that flags nothing scores 99% accuracy when 1% of cases are positive. You ship a useless detector behind a good-looking number. Report PR-AUC or recall at a chosen precision instead, and break it down by segment.
- **Optimise click-through rate while retention falls** — A recommender tuned only on clicks can lift the short-term metric while users leave over the following weeks. The dashboard reports a win and the business loses. Tie the product metric back to the business goal. Treat a short-term metric that diverges from a long-term one as a trap, not a success.
- **Evaluate on data the model itself selected** — A model that decides what users see also decides which labels you collect. Train and test on that data and the model confirms its own choices, so its blind spots stay out of the score. Keep a held-out golden set it never touched, and serve a small share of traffic at random to collect labels it did not choose.
- **Gate a release on a tiny slice** — A per-segment floor on a tiny slice turns noise into a decision. One unlucky week blocks a good model, and one lucky week passes a bad one. Report a confidence interval for every slice and set a minimum slice size before that slice can gate a release.

## Use cases
<!--meta block=usecases-->

- **Replacing a production model** — The candidate looks better on an offline number. It must still pass shadow mode and an online experiment before it ships.
- **A classifier for rare events** — Fraud, harmful content or bot traffic, where positives are a small fraction of cases. Accuracy misleads here, so you judge the model on PR-AUC or recall at a precision threshold. Set that threshold from reviewer capacity or the cost of a miss.
- **Comparing two rankers on limited traffic** — A recommender or search team has two candidate rankers and too little traffic for an unpaired A/B test. Interleaving shows both to the same user and picks a winner with less traffic.
- **Search judged from click logs** — Your relevance labels come from clicks, and users click what sits at the top. Debias the labels with inverse-propensity weighting, or compare rankers by interleaving them for the same user. Cover head, torso and tail queries, or the metric rewards whatever ranking you already ship.
- **A system that serves very different groups** — New users, tail queries and several languages share one model. Break every metric down by group. Set a floor, with a confidence interval, for each group large enough to measure. A release that helps the majority then does not fail a smaller group unseen.
- **Judging a generative feature** — No single score captures the output of a chat or summarisation feature. You pair automated scores with a recurring human review sample.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — precision, recall, and F1 from a confusion count, and why accuracy misleads"
interface Counts { tp: number; fp: number; fn: number; tn: number; }

const precision = (c: Counts) => c.tp / (c.tp + c.fp || 1); // of what we flagged, how much was right
const recall    = (c: Counts) => c.tp / (c.tp + c.fn || 1); // of all positives, how much we caught
const f1 = (c: Counts) => {
  const p = precision(c), r = recall(c);
  return (2 * p * r) / (p + r || 1);
};
const accuracy = (c: Counts) => (c.tp + c.tn) / (c.tp + c.fp + c.fn + c.tn || 1);

// A "detector" that flags nothing, on data with 1% positives:
const lazy: Counts = { tp: 0, fp: 0, fn: 100, tn: 9900 };
console.log("accuracy", accuracy(lazy).toFixed(3)); // 0.990 — looks great
console.log("recall",   recall(lazy).toFixed(3));   // 0.000 — catches nothing
// Accuracy reads 0.990 here while recall is 0.000: accuracy is fooled by imbalance.
```

## In the wild
<!--meta block=wild-->

- **scikit-learn `sklearn.metrics`** — Offline metric functions in every 1.x release, among them `roc_auc_score`, `precision_recall_curve` and `log_loss`. {#wild-sklearn-metrics}
- **TensorFlow Model Analysis** — Part of TensorFlow Extended, still released in 2026; computes metrics per data slice, so one segment's regression is visible. {#wild-tfma}
- **MLflow `mlflow.genai.evaluate`** — MLflow 3, 2025; scores a large language model (LLM) app's outputs with built-in and custom LLM judges over an evaluation dataset. {#wild-mlflow-genai-evaluate}
- **Inspect** — Open source since 2024 from the United Kingdom's AI Security Institute; runs a model or agent over a dataset and scores outputs. {#wild-inspect}
- **Spotify Confidence** — Spotify's experimentation platform, offered externally since a 2023 beta; runs the A/B tests that check an offline gain against live metrics. {#wild-spotify-confidence}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Metric and decision threshold** — Which metric the team optimises and where the cutoff sits. The threshold trades precision against recall and should follow the cost of each error type.
- **Evaluation set construction** — Time-based or random split, grouping by user or item, and slices to report. A random split on time-ordered data leaks the future. Group by user or item when the model must work on users or items it has not seen.
- **Offline to online link** — Which online metric the offline metric must predict, and how you check it against past experiments.
- **Refresh cadence** — How often the evaluation set is rebuilt from recent data. A frozen set stops matching production.

### Signals to watch
<!--meta polarity=signal-->

- **Offline metric per slice** — Area under the curve (AUC), precision at k or error per segment, not only the aggregate. A flat average can hide a slice that got worse.
- **Online business metric from experiments** — Click-through, conversion or retention compared between model versions, set against what offline predicted.
- **Calibration** — Whether about 80 percent of the cases scored 0.8 turn out positive. Poor calibration breaks a decision that reads the score as a probability, such as a cutoff computed from expected cost.
- **Input and prediction drift** — Distribution of features and scores in production against training. A shift is the early sign that offline numbers have stopped applying.

### Failure modes under load
<!--meta polarity=failure-->

- **Offline win, no online gain** — The offline metric was a weak proxy for the goal. You see a better score and an unchanged business number.
- **Leakage** — Information from after the prediction time inflates results. So does the same user in both splits, when the model must work on new users. You see a metric too good to be true that collapses in production.
- **Aggregate hides a regression** — A model improves on average and fails a segment that matters.
- **Stale evaluation set** — Production data has changed, and the fixed set still measures performance on the old data.

### Readiness checklist
<!--meta polarity=check-->

- The split is by time when the data is ordered in time
- Each user or item is on one side of the split when the model must work on unseen users or items
- A simple baseline is reported next to the model
- Metrics are reported per slice as well as overall
- The offline metric has been compared with past experiment outcomes
- A model metric or feature computed both offline and online has one shared definition

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Harness Engineering](../../themes/harness-engineering.md) — How you know a harness change improved anything {#fluency-harness-engineering}
- [ML System Design](../../themes/ml-system-design.md) — The inference-and-evaluation phase: offline metrics that predict online, tied to the objective {#fluency-ml-system-design}
- [Harmful Content](../../themes/harmful-content.md) — Area under the precision-recall curve (PR-AUC) and recall at 95% precision, weighted by impressions, when harmful posts are rare {#fluency-harmful-content}
- [Bot Detection](../../themes/bot-detection.md) — Precision at 90% recall, area under the precision-recall curve (PR-AUC), and importance sampling when bots are rare {#fluency-bot-detection}
- [Video Recommendations](../../themes/video-recommendations.md) — Per-head offline metrics plus NDCG/MAP, and A/B on session watch time {#fluency-video-recommendations}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Generalization](./generalization.md) — Overfitting and drift are the failure modes an evaluation strategy is built to catch
- [Embeddings](./embeddings.md) — Retrieval and ranking metrics are how embedding quality is actually measured
- [Feature Engineering](./feature-engineering.md) — An offline gain that dies online usually traces back to features
- [Retrieval-Augmented Generation](./rag.md) — A retrieval-augmented system has two stages to measure, and one score hides which broke
- [Shadow Traffic](../distributed/routing/shadow-traffic.md) — Shadow mode validates a new model on copied live requests before it affects users.
- [AI Agent](../architecture/ai-agent.md) — Agents are non-deterministic, so they need a scored suite instead of assertions

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — Each cloud sells hosted scoring runs, so you supply the test set and the metrics.

<!-- relationships:end -->
