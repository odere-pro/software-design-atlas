---
title: Harmful Content
description: "Catching harmful posts before they're seen, without over-censoring"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [machine-learning, latency]
status: stable
aliases: [content moderation, trust and safety, nsfw detection, harmful content detection, toxic content classifier, abuse detection, hate speech detection, social media moderation]
asks: [How do I automatically take down violent or nude posts on a social network without removing innocent ones?, "Which approach scores each new post and then removes it, sends it to a human reviewer or shows it less?", How do big social apps find and hide bad pictures and nasty messages so quickly?, How do we set removal thresholds for a calibrated multimodal classifier on user posts with a 95 percent precision floor?]
---

# Harmful Content

Moderating a billion social-network posts a day, from an objective that minimises harmful views to a transformer, a precision guardrail and an action system.

## The question
<!--meta block=description-->

A social network wants to catch harmful text and images, from nudity and violence to terrorism. It gets about a billion posts a day, under 1% of them harmful. Actions come in bands: remove, human review, demote. The objective is to minimise views of harmful content under a precision guardrail: a floor on the share of removed posts that are truly harmful. So speed matters, and missing a widely seen post costs more.

## Explained
<!--meta block=explain-->

Harmful-content detection scores each new post for harm, and again when reports or a jump in views arrive. The goal is to cut views of harmful content, not to remove the most posts. The heavy model reads text, image and behaviour together. At a billion posts a day, it runs only on posts that a cheap filter scores highly and on re-scores. Calibration, fitted on labelled posts with the real share of harmful ones, turns scores into probabilities. Set the removal threshold at the lowest score where precision over removed posts still meets the business-agreed 95 percent. Re-estimate it on fresh labels, because posts and tactics change (drift) and old scores lose their meaning. Remove above it. Send a band just below to human review, no wider than the small team can read, and demote each post while it waits. Demote a lower band too, and leave the rest. To see what the model misses, label live posts from every score range, and weight each by the inverse of its sampling chance.

**Example.** Under 1 percent of a billion posts is under 10 million harmful posts a day. With calibrated scores, a 0.95 cut-off is the conservative choice. Every removed post is then at least 95 percent likely harmful, so expected precision over removals is 95 percent or better. Posts from 0.85 to 0.95 go to the human team. A post at 0.80 is only demoted. Later users report it, it is re-scored with that new signal, and it crosses the bar.

## How the system is built
<!--meta block=architecture-->

A post is classified when it is created and **re-classified** as new signals arrive: reports, a jump in views, negative comments. A **cheap distilled filter**, trained to copy the heavy model, screens out the easy cases. Anything it scores highly escalates to a **multi-modal transformer**. That model scores text, image, and behavioural and user features jointly with cross-attention, where each modality reads the others. A re-score goes straight to the heavy model, which reuses any stored encodings of text and image. A **calibration layer** turns scores into probabilities, and an **action system** applies the bands: remove, human review or demote.

The multi-modal transformer is too expensive to run on all billion daily posts. The cascade, caching of encoder outputs for repeated images and text, and quantization (fewer bits per weight) cut that cost. A higher filter threshold saves compute but misses more, so measure the recall lost on a labelled sample. Known images need no model: first match uploads against hashes of them, such as the industry's shared hashes of terrorist content. Perceptual hashes also catch similar copies. Your policy decides the action.

```mermaid caption="Which posts reach the heavy model, and what makes a post get scored again?"
flowchart LR
    P["New post: text + image"] -->|"on create"| H["Known-image hash match?"]
    H -->|"yes: your policy"| A
    H -->|"no: score"| L["Lightweight distilled filter"]
    L -->|"high score escalates"| MM["Multi-modal transformer: ViT + text + user/behavioral"]
    L -->|"low score"| N["No action: post stays up"]
    MM -->|"joint risk score"| Cal["Calibration: score to probability"]
    Cal -->|"calibrated verdict"| A["Action by band: remove / human review / demote"]
    B["Behavioral signals accrue"] -.->|"reports / views trigger re-score"| MM
```

## The trade-space
<!--meta block=tradespace-->

The **objective** ladder climbs from "maximise content removed" (invites false positives) and "maximise accuracy" (meaningless under 1% prevalence) up through a precision-guardrailed removal count. Two framings are strong: minimise user reports of harmful content, or minimise views of it, subject to precision. Reports are cheaper to count but miss harm that nobody reports. Views count all exposure but need regular labelling. For the view-based objective, weight each post's training loss by the logarithm of its views. Missing a high-view post then costs more, but a viral outlier does not dominate training.

There are three **model** designs to choose from. Separate unimodal models for text and images cannot see that a benign image plus a caption is harmful together. Facebook AI's Hateful Memes benchmark of 2020 was built to test that case. Late fusion adds some cross-modal signal, but only at the final layers. A multi-modal transformer attends across text, image and tabular features jointly. Multi-task learning adds a second head predicting user reports, an abundant but noisy signal that can also regularise the primary task.

```mermaid caption="Which objective should the model serve?"
flowchart LR
    CR["Maximise content removed"] -->|"invites false positives"| ACC["Maximise accuracy"]
    ACC -->|"meaningless under ~1% prevalence"| PG["Removal count under a precision guardrail"]
    PG -->|"count reports, not removals"| RPT["Minimise user reports"]
    PG -->|"count exposure (chosen)"| VW["Minimise harmful views, subject to precision"]
```

## Concepts it builds on
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Embeddings](../patterns/ml/embeddings.md) {#tour-embeddings}

Creator risk is captured by a user embedding trained from the social graph. An inductive approach (GraphSAGE) computes a vector for a new user without retraining, once that user has profile features or connections.

**Runs as:** CLIP, YouTube recommendations, sentence-transformers, ByteDance Monolith.

### [Feature Engineering](../patterns/ml/feature-engineering.md) {#tour-feature-engineering}

Text and image are available at once. Behavioural counts, such as negative reactions, grow with a post's age, so use ratios per view. A fresh post has few views, and Bayesian averaging steadies its ratios by pulling them towards a prior. Creator risk pairs a slow embedding with fast real-time tallies.

**Runs as:** Stripe Radar, Airbnb Chronon, Feast.

### [Evaluation](../patterns/ml/evaluation.md) {#tour-evaluation}

Offline, use the area under the precision-recall curve (PR-AUC) and Recall@Precision95: the share of harmful posts caught at the cut-off where precision is 95%. Weight both by impressions to match the view-based objective. Online, importance sampling labels more posts where scores are informative and reweights them, so measuring a sub-1% class stays affordable. Check that offline gains also appear online.

**Runs as:** scikit-learn sklearn.metrics, TensorFlow Model Analysis, MLflow mlflow.genai.evaluate, Inspect, Spotify Confidence.

### [Generalization](../patterns/ml/generalization.md) {#tour-generalization}

A model trained on the raw mix can predict "benign" for everything and still be over 99% accurate. Balanced sampling plus loss weighting counters that but inflates scores, so calibrate afterwards on posts with the real share of harmful ones. Two risks stay: data drift, and positive suppression, where removed posts gather few reactions and the model learns that reactions mean benign. Harmful posts that the model missed keep their reactions, so label some and train on them too.

**Runs as:** Keras EarlyStopping, scikit-learn cross-validation, Azure Machine Learning model monitoring, Hugging Face PEFT.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Lean | Reach for |
| --- | --- | --- |
| To catch an image that's only harmful with its caption | Multi-modal | A transformer fusing text + image with cross-attention |
| To run a heavy model at a billion posts a day | Cascade | Distilled filter + caching + quantization |
| To hold an agreed 95% precision bar | Calibration | A calibration layer to set the cut-off, checked on fresh labels; Recall@Precision95 to compare models |
| To score creator history and sudden changes in it | Slow plus fast features | A slow [user embedding](../patterns/ml/embeddings.md) + fast real-time tallies |
| To moderate one modality | Unimodal | A unimodal classifier, behind a cheap filter at high volume |
| To moderate a low volume | No cascade | One model on every post, or a hosted moderation API |

## Related areas
<!--meta block=siblings-->

- [ML System Design](./ml-system-design.md) — The delivery framework that this case applies.
- [Bot Detection](./bot-detection.md) — The other trust-and-safety case: classifying accounts instead of content.
- [Video Recommendations](./video-recommendations.md) — Shares the cheap-filter-then-heavy-model cascade, aimed at ranking.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Specializes**

- [ML System Design](./ml-system-design.md) — Applies the ML design framework to moderation

**Often confused with**

- [Bot Detection](./bot-detection.md) — Harmful content classifies posts; bot detection classifies accounts

<!-- relationships:end -->
