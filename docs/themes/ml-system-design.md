---
title: ML System Design
description: "Structuring the applied-ML interview — from business objective to model, evaluation, and deep dives"
area: themes-starting
owner: Oleksandr Derechei
tags: [machine-learning, validation]
status: stable
aliases: [ML system design, applied ML interview, ML design framework, machine learning system design interview, ML interview framework, ML design interview]
asks: [How do I split 45 minutes when an interviewer asks me to design a fraud detector or recommender?, Is there a step-by-step structure for answering open-ended machine learning design questions in a job interview?, "I have a job interview about building a smart prediction system, so what should I talk about first?", "In a machine learning onsite, how do I go from business goal to objective, features, baseline model and A/B test?"]
---

# ML System Design

The delivery framework for the applied machine learning (ML) system design interview. Turn an ambiguous business goal into an ML system design across a handful of phases in about forty-five minutes.

## The question
<!--meta block=description-->

The ML system design interview gives you a vague prompt, such as a recommendation system or a fraud detector. You have about 45 minutes to turn it into a design. The goal is a structured walk with sound tradeoffs, not a perfect design. Frame the business goal before the ML objective, choose data, design the model, and evaluate against the business.

## Explained
<!--meta block=explain-->

The method is an ordered walk with a time budget per phase, so you do not spend the whole time on a model. First frame the problem: state the business goal, then the ML objective it becomes, such as classifying a payment as fraud or ranking items. Goal and objective differ: a fraud model must weigh a $5,000 payment far above a $5 one. Then sketch the flow, choose data signals with a reason for each, and start with a simple baseline before a complex model. Offline metrics (scores on past data) are cheap but do not always predict real results. Confirm on a business measure with an A/B test, where part of the live traffic gets the new model.

- **Complexity price.** A complex model costs training, serving time and upkeep. Adopt it only when its gain over the baseline, confirmed live, outweighs that cost.
- **Offline gap.** Offline scores can overstate live results when a feature leaks the answer or training and serving compute it differently. Check both before retraining.

**Example.** For a fraud detector, a 45-minute plan runs: framing 6 minutes, sketch 3, data 10, model 10, evaluation 7. That leaves 9 for deep dives. The business goal is cutting fraud losses while declining at most 1 in 200 good payments. The ML objective is a fraud probability, with errors weighted by amount. The baseline is logistic regression on amount, country and device age. Boosted trees, which cost more to serve, come next. Offline, check amount-weighted recall (share of fraud value caught) at the 1-in-200 limit. An A/B test measures money lost. Declined payments never show whether they were good. To check the limit, approve a small random sample of them, which lets some fraud through, and await reports.

## The trade-space
<!--meta block=tradespace-->

The phases and times below come from Hello Interview, an interview-prep site. **Problem framing** (5–7&nbsp;min) clarifies scope and scale, establishes a business objective, and translates it into a concrete ML objective — classification, ranking, regression. Naming where the two diverge shows senior judgement. **High-level design** (2–3&nbsp;min) sketches inputs, components, and the action taken on outputs — a communication aid, not a graded artifact.

**Data and features** (~10&nbsp;min) works from raw sources through selected features to their representation. When labels are scarce, add semi-supervised (few labels, much unlabelled data) or self-supervised (labels made from the data itself) learning. Embeddings (learned vectors) carry text and IDs with many distinct values into the model, at the cost of training and storing them. Retrieval by nearest vector also needs a vector index at scale. Split by time, and compute each feature as of prediction time, to limit leakage of later data.

**Modeling** (~10&nbsp;min) surveys candidate architectures after the baseline. Size the model to the data: more capacity fits more patterns but can overfit a small set (memorise its noise). High capacity needs a held-out check and regularisation, which in excess leaves the model too simple.

**Inference and evaluation** (~7&nbsp;min) covers offline metrics, A/B testing on business metrics, and serving concerns. Those include caching (which can serve stale scores), quantization (storing weights in fewer bits), and distillation (training a small model to copy a large one). The last two can lose accuracy. For live tests, interleaving mixes two models' ranked results in one list, and shadow mode runs the new model without acting on its output. Neither measures the business effect. State the latency budget and whether scores are computed in batch or online. Batch allows a larger model, but its scores go stale and an input outside the batch has none. Online serving can score new inputs, but the latency budget limits the model's size. Leftover time goes to **deep dives** (cold start, scaling, and monitoring of input drift and the business metric), following the interviewer's lead.

```mermaid caption="What does each phase hand to the next? Phases before evaluation hand over one artifact. If leakage or a feature gap makes an offline gain disappear online, go back to data and features."
flowchart LR
    PF["Problem framing · 5–7 min"] -->|"ML objective"| HL["High-level design · 2–3 min"]
    HL -->|"component sketch"| DF["Data and features · ~10 min"]
    DF -->|"feature representation"| MO["Modeling · ~10 min"]
    MO -->|"chosen architecture"| IE["Inference and evaluation · ~7 min"]
    IE -->|"remaining time"| DD["Deep dives"]
    IE -.->|"offline gain lost online: leakage or feature gap"| DF
```

## The concepts each phase leans on
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Feature Engineering](../patterns/ml/feature-engineering.md) {#tour-feature-engineering}

The data-and-features phase often decides the interview. Enumerate signal sources before individual features, choose an encoding per source, and compute each feature the same way in training and serving. Then name the pitfalls this problem is most exposed to, such as leakage (a feature holds data from after the prediction). Others are cold start (a new user or item with no history) and drift (live data moves away from the training data).

**Runs as:** Stripe Radar, Airbnb Chronon, Feast.

### [Embeddings](../patterns/ml/embeddings.md) {#tour-embeddings}

Learned vectors are a common way to feed text, graphs and categories with many distinct values into a model. Systems that retrieve items by nearest vector also depend on them. Name the training loss, the negatives (examples the model must score low) and the dimensionality (numbers per vector): specifics like these suggest production experience. A new item has no trained vector, so start it from its text or attributes.

**Runs as:** CLIP, YouTube recommendations, sentence-transformers, ByteDance Monolith.

### [Generalization](../patterns/ml/generalization.md) {#tour-generalization}

Match model capacity to the data you have, add regularisation (limits on training that discourage overfitting), and watch for drift after launch. On little data, fine-tune a pretrained model (adapt one already trained on a large set) rather than train a huge one from scratch.

**Runs as:** Keras EarlyStopping, scikit-learn cross-validation, Azure Machine Learning model monitoring, Hugging Face PEFT.

### [Evaluation](../patterns/ml/evaluation.md) {#tour-evaluation}

Choose offline metrics that you expect to predict online results, tie them to the business objective, and confirm them in a live test. For a classifier, use precision and recall: the share of its flags that are right, and the share of real cases it finds. For search and recommenders, use NDCG, which rewards relevant items near the top; for generated output, pair automated scores with a sample of human ratings.

**Runs as:** scikit-learn sklearn.metrics, TensorFlow Model Analysis, MLflow mlflow.genai.evaluate, Inspect, Spotify Confidence.

<!-- tour:end -->

## Reading the signal at each phase
<!--meta block=decide-->

| If you need… | Lean | Reach for |
| --- | --- | --- |
| An ML objective that serves the business goal | State the business goal, then the ML objective, and name where they diverge | [Evaluation](../patterns/ml/evaluation.md) for the business measure; no pattern on this page covers framing |
| Inputs for the model, each with a reason | List signal sources before features, add semi- or self-supervised learning when labels are scarce, split by time, and compute each feature as of prediction time to limit leakage | [Feature Engineering](../patterns/ml/feature-engineering.md), [Embeddings](../patterns/ml/embeddings.md) |
| A model that holds up on the data you have | Start with a simple baseline and add complexity only when the gain outweighs its cost | [Generalization](../patterns/ml/generalization.md) |
| An offline metric that predicts online results | Tie it to the business objective, then confirm it against an A/B result | [Evaluation](../patterns/ml/evaluation.md) |
| To find why an offline gain is lost online | Before you retrain, check for leakage, then the training and serving feature gap, then whether the offline metric tracks the business measure | [Feature Engineering](../patterns/ml/feature-engineering.md), [Evaluation](../patterns/ml/evaluation.md) |
| To test a new model on live traffic | Shadow mode for serving risk, interleaving for ranking, an A/B test for the effect on the business measure | [Evaluation](../patterns/ml/evaluation.md) |
| To score users or items with no history | Start from known attributes, such as item text or device, and cover the rest in a deep dive | [Feature Engineering](../patterns/ml/feature-engineering.md), [Embeddings](../patterns/ml/embeddings.md) |

## Related areas
<!--meta block=siblings-->

- [System Design Interview](./system-design-interview.md) — The same interview for non-ML software systems.
- [Harmful Content](./harmful-content.md) — The framework applied to a multi-modal content-moderation problem.
- [Bot Detection](./bot-detection.md) — The framework applied to adversarial account classification.
- [Video Recommendations](./video-recommendations.md) — The framework applied to a large-scale ranking problem.
- [GenAI at Scale](./genai-scale.md) — Scale-out patterns for the serving side of large models.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Variant of**

- [System Design Interview](./system-design-interview.md) — Same phased interview walk, applied to ML prompts

**Generalizes**

- [Harmful Content](./harmful-content.md) — Worked case: harmful-content moderation

<!-- relationships:end -->
