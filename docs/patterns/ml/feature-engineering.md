---
title: Feature Engineering
description: "Choosing which signals a model sees, how to encode them, and how to keep them fresh"
area: ml
owner: Oleksandr Derechei
tags: [machine-learning, transformation, data-access]
status: stable
aliases: [feature design, feature selection, feature store, train-serve skew]
solves: [my model looks great offline but falls apart in production, a new user has no history so half of my features are blank, engagement rate is meaningless for an item with only a handful of views, the signal my model relies on keeps drifting and it goes stale, I do not know what else to feed the model beyond the obvious fields about the item]
asks: [How do I choose and prepare the inputs for a churn prediction model from raw customer activity?, What is the machine learning step where you turn raw data into useful input columns for training?, What facts about a person should I give a computer so that it can guess what they will like?, How do I build training inputs with point-in-time joins so that post-prediction information does not leak into offline AUC?]
---

# Feature Engineering

Decide which signals a model sees and how they reach it. List the sources, encode each one for the model, and keep them fresh and consistent between training and serving.

## What it is
<!--meta block=description-->

A common cause of a model not learning what you want is a missing, stale or inconsistently computed input, not the architecture. Feature engineering chooses which inputs the model sees and shapes them so it can learn from them. It asks four questions. What are the sources of signal? How is each encoded? How fresh does it stay? How do training and serving stay in sync?

## Explained
<!--meta block=explain-->

List the sources of signal first: the item itself, the user, their behaviour, their connections, and the context of the request. Stopping at the item alone is the common miss. Then you decide how each is encoded and how fresh it must be: fixed, recomputed in batches, streamed, or read at request time. Choose it over a bigger model when the model misses what you want.

- **Two definitions.** Behaviour signals age fast and get computed one way in training and another in serving, so define each once for both.
- **Streaming pipeline.** A fast signal can quietly demand streaming, so price the freshness before you build it.
- **Leaked features.** A feature holding post-prediction information looks great offline and fails live, so compute each as it was at prediction time.
- **Position bias.** Top slots draw clicks on placement alone, so train with the logged slot as a feature and score at one default slot.

**Example.** A churn model for 100,000 customers uses the feature tickets in the last 30 days. Of these customers, 5,000 cancelled in the 30 days before the export. Training counted tickets up to the export day, so their window includes the cancellation, when many contact support to leave. Offline the model scores 0.95 area under the curve (AUC). Live, a customer has not yet cancelled, so the spike is absent and the score drops to 0.70. The fix takes one prediction date for all customers, 30 days before the export. Tickets count before it, cancellations after it, and the honest offline score is 0.72. The cost is a point-in-time join that makes the training query slower.

## How it works
<!--meta block=structure-->

```mermaid caption="How does each source reach the model in training and in serving? Each signal has one definition for both. Stored signals reach training through a point-in-time join and serving at their own cadence. Request-time values go straight to the model and are logged for training. Encoders trained with the model sit inside it."
flowchart LR
    C["Content / item"] -->|"text, images"| E["Feature definitions<br/>one per signal"]
    A["Actor / user"] -->|"IDs"| E
    B["Behaviour"] -->|"event sequences"| E
    N["Network / graph"] -->|"graph edges"| E
    X["Context / request"] -->|"request values"| E
    E -->|"1 store fixed, batch and streamed signals"| F[("Feature store")]
    F -->|"2 point-in-time join"| T[("Training set")]
    T -->|"3 train"| M["Model"]
    F -->|"4 serve stored signals"| M
    E -->|"5 serve request-time values"| M
    E -.->|"6 log request-time values"| T
```

## Variations
<!--meta block=variations-->

- **Raw text and images** — Tokenize text through an encoder and patch-encode images through a vision backbone. Train them jointly with the model, or fine-tune a pretrained backbone. Manual extraction (bag-of-words counts, colour histograms) is now rare.
- **Sparse categoricals** — Item IDs, user IDs, and enums become an embedding table — one learned vector per category, looked up by ID. For very high cardinality, the hashing trick maps IDs into a fixed bucket count, so colliding IDs share a vector. Collisions fall on heavy and rare IDs alike. A heavy ID dominates the training signal of any bucket it shares, so its vector barely suffers. Raising the bucket count limits the damage to rare IDs.
- **Sequences** — Lists such as recent watches or clicks are either mean-aggregated or fed as tokens through a transformer. Mean-aggregation is cheap and order-free, for light rankers filtering millions of candidates. A transformer learns temporal structure, for heavy rankers maximising quality.
- **Numeric scalars** — Hand-made features are still worth the work here. Take the log of a value spanning orders of magnitude, and bucket one whose effect rises and then falls. Pull a rate measured over three views toward a prior.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Enumerating sources before individual features** gives broad, structured coverage instead of a blank page or an unordered list of thirty features.
- **Good signal selection often outweighs model choice** when current inputs are missing, stale or inconsistent. The right sources with a modest model can beat a sophisticated model that lacks signal.
- **Narrating serving cadence** (static → batch → streaming → request-time) surfaces the infrastructure cost of each signal before it is built.
- **Naming the pitfalls a problem is exposed to** (leakage, cold start, drift, adversarial evasion) shows which failures to design against.

### Cons
<!--meta polarity=con-->

- **Behaviour signals cause most pain** — they age fast and are easy to compute two different ways.
- **Leaked features look excellent offline** and fail online, and the leak is often hard to spot.
- **Hand-crafted numeric features can add little** where learned embeddings already carry most of the signal. Time spent on many of them then brings a small gain and more to maintain.
- **Position bias needs handling, not omission** — train with the logged slot and score at one default slot. Leave out features such as an item's average past position. They repeat the old ranker's choices, and the model would learn those as quality.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You are designing a machine learning (ML) system** and must decide which inputs, encodings and cadences the model gets before any training.
- **A model performs worse in production** than offline and you suspect a missing, stale, or inconsistently-computed signal rather than the architecture.
- **A rate feature** (negatives per view, click rate) is unstable or undefined at low counts and needs smoothing or a prior.
- **A new entity has no history**, so history-dependent features are blank and need an explicit missing-value strategy.

### Avoid when
<!--meta polarity=avoid-->

- **The problem is a raw-content** task a foundation model handles end to end, where hand-crafting features adds maintenance and little else.
- **You would spend interview** or engineering time enumerating features exhaustively rather than picking the highest-impact few and moving on.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **List the sources before any single feature** — Walk the item, the user, their behaviour, their connections and the request context in turn. Stopping at the item alone is the common miss, and it starves the model of the signals that tell users apart.

- **Pull a low-count rate toward a prior** — A click rate measured over three views swings between 0 and 1 on noise. Blend it with a prior so the rate moves far only after many views. A new item then no longer ranks first or last by accident.

  ```typescript
  // Blend a click rate with a prior until views pile up
  const PRIOR_RATE = 0.02;  // average rate across all items
  const PRIOR_VIEWS = 50;   // how many views the prior is worth

  function smoothedRate(clicks: number, views: number): number {
    return (clicks + PRIOR_RATE * PRIOR_VIEWS) / (views + PRIOR_VIEWS);
  }

  // 1 click in 3 views: raw 0.33, smoothed 0.038
  ```

- **Price each signal's cadence before you build it** — Place every signal on the ladder: fixed, batch, streaming or read at request time. A fast-moving signal can quietly demand a whole streaming pipeline. Keep it in batch unless its freshness moves the model enough to pay for that pipeline.

- **Define a behaviour signal once for training and serving** — Behaviour signals age fast and drift when two code paths compute them. Share one definition through a feature store, which many [data and analytics](../../capabilities/data-analytics.md) platforms provide, so both sides read the same value. Keep monitoring skew anyway, because the shared definition reduces drift but does not rule it out.

### Bad
<!--meta polarity=bad-->

- **Computing a churn feature on the day of export** — Many customers who cancelled in the last 30 days contacted support to do so. A count of tickets in the last 30 days, taken at export, includes that spike. Offline the model scores 0.95 AUC; live it drops to 0.70, because the spike has not happened yet. Computing the feature at a prediction date 30 days before the export gives an honest 0.72. The price is a slower point-in-time join.
- **Dropping the slot each item was shown in** — Items in the top slots draw clicks on placement alone. Leave the logged slot out of training and the model credits that lift to the items, so it learns position bias as relevance. Train with the slot as a feature, or in a separate shallow bias tower. Score every candidate at one default slot, since this request’s ordering does not exist yet.
- **Computing one signal two ways** — Training computes a behaviour signal in a batch query while serving computes it again in application code. The two values drift apart, so offline metrics look fine and drop once the model runs live. You then blame the architecture for an input problem.
- **Hand-crafting features for raw content** — A foundation model handles the task end to end, and you still extract bag-of-words counts or colour histograms. That adds maintenance and little else. Feed the text or image through an encoder instead, and spend the effort on numeric scalars, where hand work still pays.

## Use cases
<!--meta block=usecases-->

- **Planning a ranking model before any training** — Fix the inputs, encodings and cadences first. You then know the infrastructure cost of each signal, such as one that needs streaming, before you build it.
- **A model that scores worse live than offline** — Check for a missing, stale or inconsistently computed input before you reach for a bigger model. Leakage inflates the offline score. Train/serve skew leaves the offline score as it was and lowers the live one.
- **A new item or user with no history** — History-dependent features come back blank on day one. Pick an explicit missing-value strategy so the model does not read blank as zero.
- **Item IDs and user IDs by the million** — Turn each ID into a learned vector in an [embedding](embeddings.md) table. For very high cardinality, hash IDs into a fixed bucket count, and raise the count if rare IDs collide too often.
- **A list of recent clicks or watches** — Mean-aggregate it for a light ranker filtering millions of candidates, where cost matters most. Feed it as tokens through a transformer for a heavy ranker that needs the order.
- **A numeric value spanning orders of magnitude** — Take its log so large values stop dominating. Bucket a value whose effect rises and then falls, so the model can learn the peak.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — Bayesian smoothing stabilizes a low-denominator rate feature"
// A raw rate over few observations is noise. Smooth it toward a prior:
//   smoothed = (events + alpha * C) / (trials + C)
// alpha = prior rate, C = pseudo-count the evidence has to outweigh.
function smoothedRate(events: number, trials: number, alpha = 0.02, C = 50): number {
  return (events + alpha * C) / (trials + C);
}

// 4 negatives on 8 views: raw rate 0.500, the worst in the catalogue.
smoothedRate(4, 8);        // 0.086: eight views cannot outweigh the prior
// 1800 on 9000 views: raw rate 0.200, backed by evidence.
smoothedRate(1800, 9000);  // 0.199: the evidence is there, so it stands
```

## In the wild
<!--meta block=wild-->

- **Stripe Radar** — since 2016; scores over 1,000 signals per payment, leaning on network-level features because most cards were already seen on Stripe. {#wild-stripe-radar}
- **Airbnb Chronon** — open source since 2024; one feature definition drives point-in-time training backfills and online serving. {#wild-airbnb-chronon}
- **Feast** — open source since 2019; builds training sets with point-in-time joins and serves the same features from an online store. {#wild-feast}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Serving cadence per signal** — Static, batch-recomputed, streaming, or computed at request time. It is the single decision that fixes how much infrastructure a signal costs and how fresh it can be.
- **Freshness window or time to live (TTL)** — How stale a stored value may be before it is recomputed. Decide also whether a value past that age is refreshed, served anyway, or treated as missing. To set the age, compare score quality against input age on logged data. Alert at a fraction of that age.
- **Smoothing prior on rate signals** — The pseudo-count added to a ratio. With it, one click on two views does not read as a fifty percent rate. The prior strength decides how many observations it takes to move away from the population average.
- **Missing-value policy** — Per signal: an explicit default, an imputed value, or a dedicated missing indicator the model can learn from. Chosen deliberately rather than inherited from whatever the pipeline emits.
- **Backfill window** — How much history a new or changed signal is recomputed over before training can use it. The history that the source data retains is the limit.

### Signals to watch
<!--meta polarity=signal-->

- **Training and serving skew per signal** — The distribution of a value computed in training against the same value logged at serving. It reads directly whether the two code paths agree.
- **Null and default rate** — Share of scoring requests where a signal is missing or falls back to its default. Split it by new and established entities.
- **Freshness lag** — Time between the source event and the computed value being readable at serving, measured per pipeline rather than in aggregate.
- **Distribution drift against the training window** — Mean, quantiles and category mix compared with the data the live model was trained on.
- **Pipeline failure and late-arrival rate** — Failed or delayed runs per source, since a silently stalled pipeline degrades scores without raising an error.

### Failure modes under load
<!--meta polarity=failure-->

- **Stale reads under a lagging pipeline** — A batch or streaming job falls behind and serving keeps reading the last written values. The model keeps scoring on old inputs, and no error is raised.
- **Train and serve computed twice** — The same value is computed by two code paths that diverge under load or on edge cases. Offline metrics stay strong while online quality drops.
- **Leakage from post-outcome data** — A value encodes the label, or something known only after the outcome. Offline results look excellent and online results collapse.
- **Cold-start cliff** — A launch or import produces a wave of entities with no history. Every history-dependent value defaults at once, and scores bunch together.
- **Request-time computation under pressure** — On-demand derivation adds latency at peak, and its timeouts turn into silently defaulted inputs rather than visible failures.

### Readiness checklist
<!--meta polarity=check-->

- Produce each signal from one transformation code path in training and serving, or reconcile the two with a standing skew check.
- Give every signal a documented cadence and freshness target, and alert when the lag exceeds it.
- Smooth rate signals with an explicit prior and test the low-count behaviour.
- Declare a missing-value policy per signal and exercise the cold-start path before launch.
- Enforce point-in-time correctness when assembling training sets, so no value from after the prediction time leaks in.
- Record an owner and a source lineage per signal, so a broken upstream can be traced quickly.
- Connect drift monitoring to the retraining decision, not only to a dashboard.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [ML System Design](../../themes/ml-system-design.md) — The data-and-features phase: enumerate sources, encode, keep train and serve in sync {#fluency-ml-system-design}
- [Harmful Content](../../themes/harmful-content.md) — Content, behavioural (age-corrected), and creator signals {#fluency-harmful-content}
- [Bot Detection](../../themes/bot-detection.md) — Activity, content, network-topology, metadata, and real-time signals {#fluency-bot-detection}
- [Video Recommendations](../../themes/video-recommendations.md) — Video and user signals, engagement normalised for age and velocity {#fluency-video-recommendations}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Embeddings](./embeddings.md) — Embeddings are the default representation for the high-cardinality and sequence signals you engineer
- [Generalization](./generalization.md) — Leakage, cold start, and drift are feature problems that wreck generalization
- [Evaluation](./evaluation.md) — Leakage inflates the offline score and train/serve skew lowers the live one, so compare the two scores

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — Feature stores help keep training and serving values consistent by sharing one definition, but you still monitor skew.

<!-- relationships:end -->
