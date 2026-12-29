# Fixes from loop 1: `observability-platform` and `data-analytics`

## Two controls that cancel each other (CRITICAL)

- **Fault:** "Sample most traces at the head, and add tail-based sampling in the collector to keep every
  error trace." A trace that the head sampler drops never reaches the collector, so its errors are gone.
- **Change:** "To keep error traces, send every span to your collector, with no head sampler before it.
  Tail-based sampling there keeps the errors and a share of the rest."
- **Other places changed:** a cost bullet and the example in `explain`, two items in `examples`.
- **What the fix missed:** with more than one collector, all spans of a trace must reach the same one.
  New readers filed it. This is the scale test.

## A tool that does not fit the data (HIGH)

- **Fault:** an example sampled request **logs** and kept the errors with **trace** sampling.
- **Change:** "The start decision comes before you know a request fails, so also log every failed request."

## One provider's feature given to all (HIGH)

- **Fault:** "the experiment halts when your alarm fires". Only AWS documents this.
- **Change:** the use case names AWS, and says that on Azure and Google Cloud you stop the run yourself.
- **Other place changed:** the Fault Injection note in `docs/data/relations.json`.

## A renamed product (MEDIUM)

- **Fault:** "Dataproc", "Looker Studio", "Amazon SageMaker".
- **Change:** "Managed Service for Apache Spark, formerly Dataproc"; "Data Studio, formerly Looker Studio";
  "Amazon SageMaker AI". Each has the vendor's page and a date in the source list.

## A fix that made a new gap (MEDIUM)

- **Given fault:** Pub/Sub stood in the stream row as if it were a partitioned log.
- **Change:** "Pub/Sub, not a partitioned log: ordering is opt-in on each subscription".
- **New fault:** Google Cloud sells a managed Kafka, which is a partitioned log. The cell now lets the
  reader think that the cloud has none.
- **Better:** name both products in the cell, each with its limit.

## Advice with no product behind it (MEDIUM, found after the fix)

- **Fault:** three blocks advise "a bundled analytics platform", and no `mapping` row names one.
- **Fix:** a new row at the end of the table. This is the advice test.
