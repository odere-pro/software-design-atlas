---
title: Bot Detection
description: "Telling bots from real users by scoring each account on its connections and its actions, behind a cheap filter"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [security, validation]
status: stable
aliases: [bot detection, fraud detection, abuse detection, fake account detection, spam account detection, sybil detection, coordinated inauthentic behaviour detection]
asks: [How do I find automated profiles on a social network without banning genuine people by mistake?, What is the approach where a small model screens out obvious humans and a bigger one judges the suspicious profiles?, How can a website tell if a person or a computer program is behind a profile?, How do we combine graph embeddings with action-sequence models to flag automated profiles with only a few thousand labels?]
---

# Bot Detection

Separating genuine users from automated, malicious accounts on a social platform where bots are rare, adapt to each defence and have few labels.

## The question
<!--meta block=description-->

Bots create fake accounts, send mass friend requests and messages, and spread harmful content. The task is to tell automated, malicious activity from genuine users among an assumed 500 million daily actives. Each account gets a bot score that drives enforcement. Three things make it hard. Bot behaviour shifts constantly, investigators can label only hundreds of accounts a week, and wrongly restricting a real user is expensive.

## Explained
<!--meta block=explain-->

Bot detection scores an account for the chance that it is automated and malicious, then acts on that score in steps. It scores at signup, on a regular rescore, and after a burst of activity or a user report. A cheap first model drops the obviously real accounts. This design assumes that it cuts the heavy model's work by 80 to 90 percent, at a threshold that still passes most bots on. The heavy model looks at two things. The account's connections can expose bots that act together, and its last 200 or so actions can expose inhuman rhythm. Both become vectors of numbers ([embeddings](../patterns/ml/embeddings.md)). Engineered measures ([features](../patterns/ml/feature-engineering.md)) describe each account in the graph. Judge the system by harm avoided, because a count of bots caught ignores real users wrongly restricted. Learn from unlabelled data first, then fine-tune on a few thousand trusted labels ([generalization](../patterns/ml/generalization.md)). Enforcement is graduated: remove an account only when confident, and limit or demote it below that, so an uncertain call stays cheap to reverse.

- **Recalibration.** A release can shift the scores, so recalibrate each time to keep the removal threshold at the same risk.
- **Hidden signal.** Enforcement hides the behaviour you learn from, so leave a small, capped random holdout of flagged accounts active. Its bots keep harming users.
- **Appeals.** A lower removal threshold catches more bots but wrongly restricts more real users, who appeal; set it inside the false-positive budget.

**Example.** Suppose 500 million accounts are each scored once in a day. The cheap filter sets aside 80 to 90 percent of them, so the heavy model scores only 50 to 100 million. Investigators review perhaps 500 accounts a week, about 0.0001 percent of 500 million, which is why training leans on unlabelled data. An account with a high score is removed; one with a middling score has its friend requests limited.

## How the system is built
<!--meta block=architecture-->

A cheap **lightweight filter** screens out the obviously legitimate accounts. It is a logistic-regression (LR) model over basic signals, trained to copy the heavy model's scores (distilled). The rest go to a **two-branch model**. The **graph branch** is a GraphSAGE graph neural network (GNN) over the account's two-hop neighbourhood, which can expose coordinated campaigns. The engineered features enter here, as account attributes. The **sequence branch** is a small bidirectional gated recurrent unit (GRU) over the account's last ~200 events, which can expose inhuman rhythms. A single cross-attention layer fuses the two, and a multilayer perceptron (MLP) emits a risk score. A **calibration** step turns that score into a probability, and enforcement acts on it.

Two data hazards affect the loop. Enforcement removes bots before they show full behaviour, so the model can learn that rich activity means a real user (positive suppression). The bots that survive grow more sophisticated (survivorship bias). Facebook's Deep Entity Classification (2021) is a production system for the same task. It classifies all accounts from features of their graph neighbourhood, and trains on a few precise human labels plus many cheaper automated ones.

```mermaid caption="How does an account move from a scoring trigger to an enforcement decision?"
flowchart TB
    T["Trigger: signup / regular rescore / activity spike / report"] -->|"account event"| F["Lightweight LR filter (distilled)"]
    F -->|"not clearly real (~10-20%)"| G["Graph branch (GraphSAGE, 2-hop, account features)"]
    F -->|"not clearly real (~10-20%)"| S["Sequence branch (BiGRU, ~200 events)"]
    F -->|"clearly real (~80-90%)"| N["No action until the next trigger"]
    G -->|"graph embedding"| X["Cross-attention fusion + MLP"]
    S -->|"sequence embedding"| X
    X -->|"risk score"| C["Calibration (Platt scaling)"]
    C -->|"calibrated probability"| E["Enforcement: ban / demote / limit"]
```

## The trade-space
<!--meta block=tradespace-->

Choose the **objective** with care: a raw count of detections ignores false positives, and accuracy says little when bots are under 1 percent of accounts. Constraining detection rate by a false-positive budget is workable. The strongest framing minimises the harm bots do to legitimate users, with a limit on wrongful restriction.

The **model** choice rejects a single content-heavy model. Behaviour separates bots better than content, which adversaries fake most easily. Each branch has a price: the graph branch must fetch neighbours, the sequence branch must store recent events. Both say little about a new account, so at signup rely on its metadata and rescore it later.

**Calibration** keeps one threshold meaning the same risk across model deployments. Platt scaling has two parameters, so it suits scarce labels. Isotonic regression corrects more kinds of distortion, but it can overfit below about 1,000 labels.

**Anomaly detection** uses isolation forests and autoencoders, and can catch bots that no labelled example covers. Run it beside the filter, which copies the heavy model's blind spots. Send its finds to investigators: an unusual account is not always a bot.

A user report triggers scoring, and some reports are false, so weigh each report by the reporter's past accuracy. The [CamelCamelCamel](../designs/camelcamelcamel.md) case study does this for prices that its users report: it halves a reporter's trust when a suspicious price proves wrong.

## Concepts it builds on
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Embeddings](../patterns/ml/embeddings.md) {#tour-embeddings}

The graph branch, GraphSAGE, embeds an account from its features and neighbourhood. A new account gets a vector without retraining, but a weak one until it has connections. It is pretrained self-supervised on the social graph by masking attributes and dropping edges. That teaches it to tell a tight community from a star-shaped follow-farm.

**Runs as:** CLIP, YouTube recommendations, sentence-transformers, ByteDance Monolith.

### [Feature Engineering](../patterns/ml/feature-engineering.md) {#tour-feature-engineering}

Signals span activity patterns (posting cadence, daily rhythm, bursts), content, network topology (follower ratios, clustering), account metadata, and real-time behaviour. Give content signals the least weight: they are the easiest for an adversary to fake. Temporal and network signals cost more to fake.

**Runs as:** Stripe Radar, Airbnb Chronon, Feast.

### [Generalization](../patterns/ml/generalization.md) {#tour-generalization}

Each branch is pretrained self-supervised on abundant unlabelled data, then fine-tuned on a few thousand trusted labels. Validate on accounts from a later period than the training data. That shows how fast the model decays as bots change, so you know when to retrain. It cannot show what removed bots would have done; the random holdout can.

**Runs as:** Keras EarlyStopping, scikit-learn cross-validation, Azure Machine Learning model monitoring, Hugging Face PEFT.

### [Evaluation](../patterns/ml/evaluation.md) {#tour-evaluation}

Offline, use Precision@Recall90 (precision where 90% of bots are caught), the area under the precision-recall curve (PR-AUC) and impact-weighted variants. Add a red-team set of evasion patterns. Online, a random sample of flagged accounts gives precision. Missed bots are rare, so estimate them by importance sampling. Label more accounts where the score is informative, and weight each by the inverse of its sampling probability.

**Runs as:** scikit-learn sklearn.metrics, TensorFlow Model Analysis, MLflow mlflow.genai.evaluate, Inspect, Spotify Confidence.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Lean | Reach for |
| --- | --- | --- |
| To catch a coordinated campaign, not one account | Graph | [Embeddings](../patterns/ml/embeddings.md) from an inductive GNN (GraphSAGE) over the neighbourhood |
| To catch inhuman individual behaviour | Sequence | [Embeddings](../patterns/ml/embeddings.md) from a GRU over the account's recent event stream |
| Signals that cost an adversary more to fake | Behaviour over content | [Feature engineering](../patterns/ml/feature-engineering.md) that weights cadence and network structure above content |
| A model that holds up as bots change, with few labels | Pretrain, fine-tune, then retrain | [Generalization](../patterns/ml/generalization.md), validated on accounts from a later period |
| To estimate missed bots when they are under 1 percent of accounts | Sample, then reweight | [Evaluation](../patterns/ml/evaluation.md) with importance-sampled labels |

## Related areas
<!--meta block=siblings-->

- [ML System Design](./ml-system-design.md) — The general method; this page applies it to one problem.
- [Harmful Content](./harmful-content.md) — Classifies posts instead of accounts.
- [Video Recommendations](./video-recommendations.md) — The same cheap-filter-then-heavy-model order, used for ranking.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Harmful Content](./harmful-content.md) — Harmful Content classifies posts; this theme classifies accounts

<!-- relationships:end -->
