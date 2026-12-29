# Retrieval and content quality after the sceptic pass — plan

Status: items 1, 3 and 4 done and measured, item 2 done with `qwen3-embedding:8b` as the default embedder (Results row 11, 2026-11-10), and the second blind set's misses are worked through below (two rules taken, judged on a third blind set). Written 2026-11-07 after the hybrid lane landed (`5b5bd68`) and the
sceptic pass was audited (`dc8c875`). Each item names its measure, its baseline and its done
line; the results table at the end is filled as the items land.

## Baseline

Measured with `make rag-eval STORE=sqlite:tmp/rag.sqlite EMBED=ollama:nomic-embed-text` on the
41 oracle cases and the 16 paraphrases marked `via: "hybrid"` in `docs/data/search-oracle.json`.

| Lane | Old 41 | Paraphrases 16 |
| --- | --- | --- |
| keyword | 41 | 0 |
| vector, nomic-embed-text | 23 | 9 |
| hybrid, confidence-gated | 41 | 6 |

Content quality: a 30-page sample of the sceptic fixes (48 items) judged 30 improvements, 10
neutral, 8 regressions; the dropped-link kind is repaired on all 32 affected pages, the hedge
kind ("can serve", "may" where the page is definite) is not yet measured.

## Items, in order

1. **The keyword lane's own misses.** For each paraphrase, read the wanted pages' `solves`
   (KB-013: 3 to 5 phrases of at most 20 words, the symptoms a reader types before knowing the
   page) and add or replace the symptom the paraphrase voices, in the page's own words, never
   the oracle query copied; where a single word is the gap, a search synonym through the
   kb-vocab rules instead. Measure: `make gate G=check-search-oracle` stays 41 of 41, `make
   rag-eval` keyword on the 16 rises; then re-sweep the hybrid threshold
   (`THRESHOLD=` runs) since the keyword margins move. Done: keyword holds at least 10 of 16
   and the old 41, hybrid holds no fewer than keyword on both.
2. **A better embedder**, when a stronger local model is pulled into Ollama, or served by
   llama.cpp or LM Studio as `openai-compatible:<model>`, with the owner's go-ahead. Measure: the same three rows. Done: `qwen3-embedding:8b` became the default on 2026-11-10 (Results row 11).
3. **Page-level summary documents.** One more document per page in the corpus (its description
   and `solves`, as one row) so the vector lane can rank by the page's own summary rather than
   its best block. Measure: vector and hybrid rows before and after, over a re-synced store.
   Done: the vector lane rises on the old 41 without the keyword lane changing.
4. **The hedge regressions.** Over every item the 17 sceptic commits changed, flag a new text
   that gained a hedge ("can", "may", "might", "often", "tend to", "likely", "usually") its old
   text did not carry; a reviewer judges each flag against the page's own prose (definite in
   `explain` or `tradeoffs` means the hedge is a regression); an author restores the definite
   claim with the reviewer's other fixes kept. Measure: flagged, judged regressions, fixed. The
   judged verdicts are kept as `plans/handover/quality-golden.json`, so a later fix pass is
   scored on the same items by the same rubric.

## Results

Filled as each item lands.

| Item | Before | After | What changed |
| --- | --- | --- | --- |
| 1. Keyword misses | keyword 41 / 0, vector 23 / 9, hybrid 41 / 6 | keyword 41 / 16, vector 23 / 9 (store not re-synced), hybrid 41 / 16 | One `solves` phrase added or replaced on each of 16 pages (`crdt` for the editing case), no synonym needed. Threshold re-swept 1.015 to 1.035: 41 / 16 from 1.015 to 1.0275, 40 / 16 from 1.03, so 1.025 stays. The 16 now shaped the `solves` they test, so they no longer measure out-of-sample recall. |

| 3. Summary documents, and the case-study slot (old 41 / paraphrases 16 / held-out 20) | keyword 41 / 16 / 11, vector 23 / 9 / 9, hybrid 41 / 16 / 11 | keyword 41 / 16 / 11, vector 23 / 11 / 10, hybrid 41 / 16 / 15 | One `summary.md` per page (title, lead, `solves`), 448 more documents, synced incrementally. The vector lane rises on the paraphrases and the held-out set but stays at 23 on the old 41, so the done line is not met. The gate gains a case-study slot: where the scorer damped every case study and the vector lane names one first, without also ranking the keyword lane's first page in its top 3, that case study goes to rank 2. Slot alone: hybrid 41 / 16 / 14; summaries alone: 41 / 16 / 12. A confidence rule that fuses on those queries loses 3 to 7 of the old 41. Details under "After the `solves` edits and the held-out set" in `plans/rag-corpus.md`. |

| 5. The second blind set's misses (old 41 / 16 / blind 1 / blind 2 / blind 3) | keyword 41 / 16 / 11 / 9 / 13, hybrid 41 / 16 / 15 / 14 / 16 | keyword 41 / 16 / 11 / 15 / 15, hybrid 41 / 16 / 15 / 16 / 16 | Two rules. A description whose first scored word is `design` asks for a system, so the scorer damps no case study on it (`SYSTEM_VERBS` in `search-score.ts`): the keyword lane answers six of the nine such oracle queries at rank 1 where it answered none. The case-study slot takes, among the vector lane's three best case studies, the first the keyword lane ranks within 10 (`slotCandidate` in `hybrid.ts`): `payment-system` over its neighbour `online-auction`. Both judged on a third blind set written before they existed: keyword 13 → 15, hybrid 16 → 16, nothing lost. Rejected after measuring: every agreement-based gate (loses old cases), the disagreement insert (wins `deadlock`, loses three blind-1 cases), and stripping punctuation off query words (right in principle, net −1 on the hybrid lane). Details under "After the system-request rule and the agreed slot" in `plans/rag-corpus.md`. |

| 6. Widening `SYSTEM_VERBS`, judged on a fourth blind set (old 41 / 16 / blind 1 / blind 2 / blind 3 / blind 4) | keyword 41 / 16 / 11 / 15 / 15 / 14, hybrid 41 / 16 / 15 / 16 / 16 / 19 | keyword 41 / 16 / 12 / 15 / 17 / 18, hybrid 41 / 16 / 15 / 16 / 17 / 20 | A description whose first scored word is `build`, `architect` or `sketch` asks for a system as one opening with `design` does, so no case study is damped on it. The three were openings of the blind sets' system requests before the fourth set was written ("build", "how would you architect", "I'm asked to sketch"); the fourth set, written before the change, judges them: the keyword lane gains seven cases over three sets (`whatsapp` on blind 1; `fb-live-comments`, `online-chess` on blind 3; `amazon-locker`, `bookmyshow`, `connect-four`, `gopuff` on blind 4) and the hybrid lane two (`fb-live-comments`, `gopuff`), nothing lost on any set. Two openings are left out after measuring. `need` ("we need a service that") would win `camelcamelcamel` and `google-news` too, but 68 pattern symptoms open with "I need" ("I need one thread inside this block of code at a time"), and the relevance fixture's case-study crowding rate doubled past its cap (0.0098 against 0.005). `put` ("I have to put together") would win `logging-service`, but only the judging set uses it and the word is as loose. The floors rose to the new counts minus one. Details under "After the widened verb set" in `plans/rag-corpus.md`. |

| 7. The remaining blind misses, three agents in parallel (old 41 / 16 / blind 1 / blind 2 / blind 3 / blind 4) | hybrid 41 / 16 / 15 / 16 / 17 / 20 | hybrid 41 / 16 / 16 / 17 / 18 / 20, keyword unchanged | Two changes to the hybrid lane, each lossless on every set. The keyword weight of the fusion rises from 0.5 to 0.6 (a sweep of threshold, slot, weight, k and the other three strategies on the new baseline; 0.6 and 0.7 tie, threshold and k add nothing on top): `hedged-request` and `fail-fast` hold, blind 3 and blind 4 unchanged. The case-study slot opens on a fused ranking whatever the agreement on the keyword lane's first page, since the gate has already judged that page no surer than its second and the damps still hold every case study down (`slotWhenFused` in `hybrid.ts`): `camelcamelcamel` holds. Rejected after measuring: ordering the pages both lanes rank within 10 first when the gate fuses (wins `fail-fast` at depth 10 only, trades it for `conways-law` at 11 to 15); holding the keyword lane's first page at rank 3 when the gate fuses (wins `hedged-request` only inside a vector-rank window of 21 to 55); an adverb stem rule, `-ly` and `-ically` (wins `thundering-herd` in both lanes, loses `write-behind` in the hybrid lane: "instantly" reaches "instant" on other pages and the margin flips the gate). The five both-lane misses (`leader-election`, `claim-check`, `cache-stampede`, `deadlock`, `backpressure`) are vocabulary gaps: the page never uses the query's words ("recompute" against "rebuild", "ease off" against "falls behind"), and a hyphen-splitting rule moved nothing. No corpus change was made. Details under "After the weight and the fused slot" in `plans/rag-corpus.md`. |
| 8. Local embedder bake-off, nine Ollama models on all seven sets (2026-11-09) | hybrid 41 / 16 / 16 / 17 / 18 / 20 / 17 with `nomic-embed-text` | unchanged | No model replaces the default under the rule "highest hybrid total that loses no set versus nomic; ties to the smaller model". `qwen3-embedding:4b` totals 146 against 145 but loses a core case ("a retry storm takes down the service" falls to rank 7), syncs eleven times slower (3,471 s against 310 s) and triples the store; `embeddinggemma` syncs fastest (204 s) and totals 143 but loses blind-1; every other model loses at least one set. The keyword lane carries the hybrid result, so the embedder moves it little. Details under "Local embedder bake-off" below and "Measured" in `plans/rag-corpus.md`. |
| 9. The nine misses judged on blind-5 (2026-11-09) | hybrid 41 / 16 / 16 / 17 / 18 / 20 / 17 with `nomic-embed-text` | unchanged | One change kept, three rejected, and no hybrid case moved. Each change was measured on the nomic store; the rescue rule and the expansion were confirmed on the `qwen3-embedding:4b` and `embeddinggemma` stores. Kept: 40 generic `curated` synonym rows, written by an agent that read no query; no set moves, and they help phrasings outside the oracle ("balloons" reaches `unbounded-queue`). Rejected: the rescue rule, because the misses sit on the confident path, where a fused-only floor cannot reach them and a confident-path floor costs core cases; one document per `solves` phrase, because it loses `ticketmaster` on nomic and five cases on `embeddinggemma`; the reranker, because it wins four older blind misses but loses seven core cases and two on blind-5, at 2.8 s a call. The three rejected diffs are not in the tree. Details under "The nine misses, four rules judged on blind-5" below and "After the blind-5 round" in `plans/rag-corpus.md`. |
| 10. `qwen3-embedding:8b` measured, the second embedder floored (2026-11-10) | hybrid 41 / 16 / 16 / 17 / 18 / 20 / 17 with `nomic-embed-text` | hybrid 41 / 16 / 17 / 18 / 18 / 20 / 18 with `qwen3-embedding:8b`; the default unchanged | The bake-off's missing row passes its rule: total 148 against 145, no set lost, wins `job-scheduler`, `cache-stampede` and `resource-leak`. It stays the second embedder, not the default: its store is 207,044,608 bytes against the 110,000,000 ceiling, the model is 4.7 GB, its sync takes about 21 minutes on a GPU box, which a CI runner cannot afford, and its hybrid p95 is 48.0 ms against a 55 ms budget. Its floors, the counts minus one, are under `hybrid@ollama:qwen3-embedding:8b` in `docs/data/rag-floors.json`. Details under "Local embedder bake-off" below and "The 8b row" in `plans/rag-corpus.md`. |
| 11. The default embedder switched to `qwen3-embedding:8b` (2026-11-10) | hybrid 41 / 16 / 16 / 17 / 18 / 20 / 17 with `nomic-embed-text` as the default | hybrid 41 / 16 / 17 / 18 / 18 / 20 / 18 with `qwen3-embedding:8b` as the default | The owner's decision: three more cases and none lost are worth the costs row 10 named. `RAG_EMBED` is `ollama:qwen3-embedding:8b` for every rag target, `make rag-ready`, `make mcp` and `make http`; the user pulls a 4.7 GB model, and the first sync takes about 21 minutes on a GPU and hours on a CPU. The budgets in `docs/data/rag-budgets.json` were raised on the new measurement: hybrid p95 100 ms (48.04 measured), store 420,000,000 bytes (207,044,608), MCP RSS 2,100 MB (910.3), keyword 25 ms (9.44). Two embedders now run side by side: `NIGHTLY_EMBED`, `ollama:nomic-embed-text`, syncs, judges and publishes the nightly's store, since no CI runner syncs 8b inside the 25-minute rule, and it is `make rag-fetch`'s default. Plain `hybrid` in `docs/data/rag-floors.json` keeps nomic's floors and `hybrid@ollama:qwen3-embedding:8b` the default's, by which `make rag-ready` is judged. A fetched nomic store serves under the default without a resync, because the lane takes the embedder the store records. |
| 12. A description's rank held through a rewrite (2026-12-24) | keyword 41 / 16 / 11 / 14 / 17 / 17 / 15, hybrid 40 / 16 / 11 / 15 / 19 / 19 / 17 with `nomic-embed-text` | keyword 41 / 16 / 11 / 14 / 17 / 18 / 15, hybrid 41 / 16 / 12 / 16 / 19 / 19 / 17 | Three rules, below. The keyword lane keeps its floors; on nomic, hybrid stands under its blind-1 floor (15), and stood there before the change, since the pages were rewritten after the floors were measured |
| 13. The hybrid lane back above its floors (2026-12-24) | hybrid 41 / 16 / 12 / 16 / 18 / 19 / 17 with `nomic-embed-text` | hybrid 41 / 16 / 15 / 17 / 19 / 19 / 19, keyword and vector unchanged; with all 45 hazard pages landed, 40 / 16 / 15 / 16 / 19 / 19 / 19 | Two rules for the case-study slot that read the case studies' order among themselves, and the fusion weight from 0.6 to 0.85. Details under "Case studies compared with case studies" below. With main `cc5218ad` merged in, 2026-12-26: keyword 41 / 16 / 11 / 14 / 17 / 18 / 14 and hybrid 40 / 16 / 15 / 16 / 19 / 19 / 18 with `nomic-embed-text`, every floor met. On `qwen3-embedding:8b`, measured 2026-12-26 on the pages of main `cc5218ad`: 41 / 16 / 15 / 16 / 19 / 20 / 17 against its floors 40 / 15 / 16 / 17 / 17 / 19 / 17, so `blind-1` and `blind-2` are each one case below their floor; the rules lose `ticketmaster` and win `design-distributed-cache`, and `blind-2` is at 16 without them. With main `f4074615` merged in, 2026-12-27: keyword 41 / 16 / 11 / 14 / 17 / 17 / 14 and hybrid 40 / 16 / 15 / 16 / 19 / 19 / 18 with `nomic-embed-text`, every floor met; on `qwen3-embedding:8b` 39 / 16 / 14 / 16 / 19 / 19 / 17, so core is one case, `blind-1` two cases and `blind-2` one case below its floor. Nothing is changed for it yet |
| 14. Pages both lanes rank high move up (2026-12-27) | on the final pages, main `943b9783`, both stores synced from nothing: hybrid 40 / 16 / 14 / 15 / 19 / 19 / 18 with `nomic-embed-text`, two sets below their floors, and 39 / 16 / 13 / 16 / 19 / 19 / 17 with `qwen3-embedding:8b`, three sets below | hybrid 40 / 16 / 15 / 16 / 19 / 19 / 18 with `nomic-embed-text` and 40 / 16 / 16 / 18 / 20 / 20 / 18 with `qwen3-embedding:8b`, every floor met; keyword 41 / 16 / 11 / 14 / 17 / 17 / 14 unchanged | One rule after the gate and the slot, for every embedder: a page that the vector lane ranks within its first three and the keyword lane within its first ten moves up to rank 2 (`agreementLift`). The 8b floor of `blind-3` rises from 17 to 19. Details under "Pages both lanes rank high" below |

### Held-out set, 2026-11-07

Twenty queries written blind (no `find` run, no `solves` word reused) by a reviewer who had
not seen the 16 paraphrases, cases 58 to 77 of the oracle, over pages no other case targets:
7 patterns, 5 hazards, 5 case studies, 3 principles. Measured once, on the corpus as of commit
`c9b8138` with the store re-synced, before any change aimed at them.

| Lane | Held-out 20 |
| --- | --- |
| keyword | 11 |
| vector, nomic-embed-text | 9 |
| hybrid, confidence-gated | 11 |

Where the keyword lane misses, 5 of its 9 misses are case studies (ticketmaster, whatsapp,
job-scheduler, ad-click-aggregator, dropbox) that the scorer damps unless the query nearly
quotes a `solves` phrase, and the vector lane holds 4 of those 5; the gate keeps the keyword
ranking because it is confident there. That is the gap item 3 and a kind-aware gate rule are
measured against. Both landed, and hybrid holds 15 of the 20 (row 3 above). The held-out set is never the target of a `solves` edit; a rule tuned on it
is judged on a second blind set.

### Second blind set, 2026-11-07

Twenty more queries written blind after the case-study slot was chosen on the first held-out
set (a Sonnet agent told the oracle's target ids to avoid, the vocabulary rule, and never to run
`find`), cases 78 to 97 of the oracle (6 patterns, 4 hazards, 7 case studies, 3 principles), over
pages no other case targets. Measured once, before any change aimed at them, with the summary
documents in the store; the slot is the only difference between the two hybrid rows.

| Lane | Second blind 20 |
| --- | --- |
| keyword | 9 |
| vector, nomic-embed-text, with summaries | 14 |
| hybrid, confidence-gated, slot off | 9 |
| hybrid, confidence-gated, slot on (default) | 14 |

The slot's gain carries to wording it never saw, so it stays the default. The six the hybrid
lane missed when this set was first measured: cache-stampede, deadlock, tinder and
payment-system absent, chatty-io at 6, fail-fast at 4; the vector lane held the same 14. The
old 41 and the 16 paraphrases hold on every row. Row 5 of the results wins `tinder` and
`payment-system`; the other four stay, each with its diagnosis in `plans/rag-corpus.md`.

### Third blind set, 2026-11-08

Twenty more queries, cases 98 to 117 (6 patterns, 4 hazards, 7 case studies, 3 principles),
written by a Sonnet agent under the same brief as the second set before the two rules of row 5
existed, with the openings of the system requests varied ("design", "build", "how would you
architect", "we need a service that", "I'm asked to sketch"). Measured once with the committed
code, then with the two rules.

| Lane | Third blind 20, before | after |
| --- | --- | --- |
| keyword | 13 | 15 |
| vector, nomic-embed-text, with summaries | 17 | 17 |
| hybrid, confidence-gated, slot on | 16 | 16 |

The keyword lane's two gains are the two system requests that open with `design` (`top-k`,
`elevator`); the ones that open otherwise (`fb-live-comments`, `online-chess`,
`camelcamelcamel`) still miss, so widening `SYSTEM_VERBS` is the next candidate, judged on a
fourth set. The hybrid lane neither gains nor loses: the slot already held the case studies the
vector lane names first. The brief for a blind set: tell the agent the oracle's target ids to
avoid, the vocabulary rule (no title word, no quoted prose, the reader's own words), never to
run `find` or open the oracle, the synonyms or the scorer, and to write one query of 12 to 25
words per page over a stated kind mix. Every blind case, 58 to 157, is never the target of a
`solves` edit.

### Fourth blind set, 2026-11-08

Twenty more queries, cases 118 to 137 (6 patterns, 4 hazards, 7 case studies, 3 principles),
written by a Sonnet agent under the same brief before `SYSTEM_VERBS` widened past `design`,
over pages no other case targets, with each of the seven system requests opening differently:
"build", "how would you architect", "architect a", "we need a service that", "sketch a system
for", "design", "I have to put together". Measured once with the committed code, then with the
widened verb set.

| Lane | Fourth blind 20, before | after |
| --- | --- | --- |
| keyword | 14 | 18 |
| vector, nomic-embed-text, with summaries | 17 | 17 |
| hybrid, confidence-gated, slot on | 19 | 20 |

The keyword lane's six misses before were the six system requests that do not open with
`design`, every one a case study the damps put hundreds of places down; four of them open with
a verb the widened set names and hold after, and `google-news` ("we need a service that") and
`logging-service` ("I have to put together") stay the lane's misses, since neither opening is a
verb that only a request uses. The hybrid lane held 19 before because the slot already placed the
vector lane's case study; after, `gopuff` is the gain. The same brief, with the openings of the
system requests varied, is the one to reuse for a fifth set.


### Fifth blind set, 2026-11-09

Twenty more queries, cases 138 to 157 (6 patterns, 4 hazards, 7 case studies, 3 principles),
written by a Sonnet agent under the same brief before any rule or vocabulary change aimed at the
nine remaining misses, over pages no other case targets, with the seven system requests opening
"design", "build", "how would you architect", "I'm asked to sketch", "we need a service that",
"plan the backend for" and "put together a system for". Measured once with the committed code
(`1d0d17e`); this set is the judge for the next round, so nothing below it is a target.

| Lane | Fifth blind 20 |
| --- | --- |
| keyword | 15 |
| vector, nomic-embed-text, with summaries | 15 |
| hybrid, confidence-gated, slot on, weight 0.6 | 17 |

The hybrid lane's three misses: `resource-leak` (absent in both lanes: "free database
connections drop by one every few hours" shares no term with the page, and the keyword lane
puts `connection-pool-exhaustion` second), `distributed-rate-limiter` (both lanes answer the
pattern pages `rate-limiter`, `token-bucket` and `leaky-bucket` first; the case study sits
behind them under the damps, and "we need a service that" is not a system verb) and
`design-distributed-cache` ("put together a system for" is not one either; the keyword lane
answers `key-value-stores`). The keyword lane also misses `persona-identification` and
`file-system`, two more system requests the verb set does not open. The floors are the counts
minus one: keyword 14, hybrid 16.

### Local embedder bake-off, 2026-11-09

Nine Ollama embedding models, each synced into its own store over the same corpus
(fingerprint `9cd9bccaafd1`), re-synced once (`+0 ~0 -0 =12102` every time), then measured
on all three lanes and seven sets with the committed code. The keyword lane is the control
and was identical in every valid run: 41 / 16 / 12 / 15 / 17 / 18 / 15. Sync wall and
throughput are one Apple M4 Pro with Ollama, except `qwen3-embedding:8b`, which ran on a GPU box
(Ollama 0.24.0 behind the `spark-ollama` SSH tunnel); RSS is the sync process, not the Ollama
server.

| Model | Sync s | Docs/s | Store MB | Vector per set | Hybrid per set | Hybrid total |
| --- | --- | --- | --- | --- | --- | --- |
| nomic-embed-text (the nightly's) | 310 | 39.0 | 47.9 | 23/11/10/14/17/17/15 | 41/16/16/17/18/20/17 | 145 |
| qwen3-embedding:4b | 3,471 | 3.5 | 142.4 | 16/15/17/18/18/20/19 | 40/16/17/17/18/20/18 | 146 |
| embeddinggemma | 204 | 59.2 | 47.9 | 20/15/13/14/16/19/17 | 41/16/15/16/18/19/18 | 143 |
| bge-m3 | 555 | 21.8 | 55.5 | 17/14/16/14/16/19/16 | 41/16/16/15/18/19/17 | 142 |
| qwen3-embedding:0.6b | 512 | 23.7 | 55.5 | 13/13/13/13/16/18/14 | 41/16/13/16/18/20/18 | 142 |
| snowflake-arctic-embed2 | 497 | 24.4 | 55.5 | 18/14/13/15/17/19/16 | 41/16/15/14/18/19/18 | 141 |
| mxbai-embed-large | 468 | 25.9 | 55.5 | 22/13/13/15/16/20/16 | 39/16/15/17/17/20/16 | 140 |
| snowflake-arctic-embed | 426 | 28.4 | 55.5 | 3/1/1/7/8/8/6 | 39/16/11/14/17/17/14 | 128 |
| qwen3-embedding:8b | about 21 min, three runs | 9.6 | 197.4 | 19/14/17/19/19/20/19 | 41/16/17/18/18/20/18 | **148** |

The rule: the highest hybrid total that loses no set versus the default, ties to the smaller
model, a model over the hybrid latency budget out. `qwen3-embedding:8b` passes it: total 148
against 145, no set lost, and it wins `job-scheduler` (blind-1), `cache-stampede` (blind-2) and
`resource-leak` (blind-5). It does not replace the default, for four costs the default does not
carry:

- **Store**: 207,044,608 bytes against the 110,000,000 ceiling in `docs/data/rag-budgets.json`,
  4.1 times the default's, the one finding of `make rag-bench MCP=1`.
- **Model**: 4.7 GB to pull on every machine that syncs or queries it.
- **Sync**: about 21 minutes on a GPU box at 9.6 docs/s, which a CI runner cannot afford
  under the nightly's 25-minute rule.
- **Latency**: hybrid p95 48.0 ms against the 55 ms budget, 7 ms of margin.

It is the floored second embedder: `docs/data/rag-floors.json` holds its counts minus one under
`hybrid@ollama:qwen3-embedding:8b`, judged on the owner's machine. Its store is
`tmp/bake/rag-qwen3-embedding-8b-9cd9bccaafd1.sqlite` (4096 dims, embedder digest
`64b933495768`). The sync took three runs with `ATLAS_EMBED_TIMEOUT_MS=180000`: the first
stopped at batch 8 of 190 on the 30 s timeout, the second embedded 10,048 documents in about
88 minutes while four other agents shared the Ollama and stopped when the server went away,
and the third embedded the last 710 in 74.2 s with the server idle.

On 2026-11-10 the owner made it the default (Results row 11) and accepted the four costs: the
store and latency ceilings were raised on the new measurement, and the nightly stays on
`nomic-embed-text`, whose floors keep the plain `hybrid` key.

`qwen3-embedding:4b` totals 146, fixes `claim-check`, `job-scheduler`, `cache-stampede` and
`resource-leak`, and loses the core retry-storm case plus `youtube`; at 58 minutes a sync it
is also out of reach for the nightly. `embeddinggemma` is the one model that is faster than
the default. `snowflake-arctic-embed` answers 3 of 41 core cases on its vector lane alone and
is out.

What the table says about the misses: `job-scheduler`, `cache-stampede` and `resource-leak`
are fixed by almost every other model, so they are nomic's vocabulary, not the corpus's;
`leader-election` by three models; `claim-check` by three. `qwen3-embedding:8b` agrees: it wins
those three and nothing else. The stores are kept under
`tmp/bake/` for the rescue-rule and expansion experiments, which can be judged on more than
one embedder.

### The nine misses, four rules judged on blind-5, 2026-11-09

None of the four changes moves a miss without a loss, so the hybrid lane stays at 41 / 16 / 16 /
17 / 18 / 20 / 17. Each change was judged on the nomic store first, all seven sets, the six
older sets to hold exactly and blind-5 to decide. Per-set order in every table is core /
paraphrase / blind-1 / blind-2 / blind-3 / blind-4 / blind-5.

The re-diagnosis on the committed code found every miss still missing. Keyword
41/16/12/15/17/18/15, vector 23/11/10/14/17/17/15, hybrid 41/16/16/17/18/20/17. The misses:
`leader-election`, `claim-check`, `cache-stampede` and `deadlock` absent from the top 3;
`backpressure` 9, `job-scheduler` 9, `chatty-io` 6, `god-object` 9; `thundering-herd`; and
blind-5's `resource-leak`, `distributed-rate-limiter` and `design-distributed-cache`.

**The rescue rule, rejected.** A rank floor after fusion: a page in the vector lane's top 3
never below rank N (3 or 5), the mirror for the keyword lane's top 3 within 5, both, and each
also on the confident path (`+kept`). The `qwen3-embedding:4b` and `embeddinggemma` stores
show the same pattern.

| Variant, nomic store | Hybrid per set | Moved |
| --- | --- | --- |
| none (default) | 41/16/16/17/18/20/17 | |
| vector, N=3 | 41/16/14/16/18/19/16 | loses `hedged-request`, `conways-law`, `fail-fast`, `two-phase-commit`, `stale-cache`; wins none |
| vector, N=5 | 41/16/16/17/18/20/17 | no case moves, on any store |
| keyword, N=5, and both combinations | 41/16/15/17/18/20/17 | loses `conways-law` |
| vector, N=3, `+kept` | 35/11/10/14/17/17/15 | wins `backpressure`, `deadlock`, `chatty-io`, `distributed-rate-limiter`, `design-distributed-cache`; loses 6 core cases and about 20 blind ones |
| vector N=5, keyword N=5, `+kept` | 37/16/15/17/18/20/17 | four fewer core cases, one fewer on blind-1 |

The target misses sit on the confident path, where the gate keeps the keyword ranking, not on
the fused one. A floor that acts only after fusion cannot reach them; a floor on the confident
path reaches five of them and costs core cases ("one slow dependency blocks my threads",
`materialized-view`).

**Generic synonyms, kept.** Forty `curated` rows in `docs/data/search-synonyms.json` (the
table holds 81 keys), written by an agent that never read a blind query, from a general
symptom thesaurus against the pages' `solves` vocabulary. The synonyms gate, the relevance
fixture's crowding cap and the search-oracle gate hold.

| Lane, nomic store | Before | After |
| --- | --- | --- |
| keyword | 41/16/12/15/17/18/15 | 41/16/12/15/17/18/15 |
| hybrid | 41/16/16/17/18/20/17 | 41/16/16/17/18/20/17 |

No set moves. The rows help phrasings outside the oracle: "balloons" reaches
`unbounded-queue`, "takeover" reaches `failover`, "massive class" reaches `god-object`.

**One document per `solves` phrase, rejected.** Each phrase becomes its own corpus document,
the page's title line plus the phrase, with no written text. The corpus grows from 12,102 to
14,013 documents (fingerprint `9cd9bccaafd1` to `95d779f5b3db`, sync `+1911 ~0 -0` on each
store) and the nomic store from 47.9 to 55.4 MB. The keyword lane does not change.

| Store, lane | Before | After | Moved |
| --- | --- | --- | --- |
| nomic, hybrid | 41/16/16/17/18/20/17 | 41/16/15/17/18/20/17 | loses `ticketmaster` |
| nomic, vector | 23/11/10/14/17/17/15 | 24/16/9/13/16/17/16 | |
| `qwen3-embedding:4b`, hybrid | 40/16/17/17/18/20/18 | 41/16/17/17/18/20/17 | wins `load-shedding`, loses `resource-leak` |
| `embeddinggemma`, hybrid | 41/16/15/16/18/19/18 | 40/16/13/15/18/18/18 | loses `dropbox`, `fail-fast`, `load-shedding`, `logging-service`, `ticketmaster` |
| `embeddinggemma`, vector | 20/15/13/14/16/19/17 | 17/15/7/12/15/17/14 | |

On symptom queries the phrase documents crowd the block documents out of the vector lane's
top ranks, so the pages those blocks carry fall.

**The reranker, rejected.** `qwen3:4b` reorders the hybrid top 10 through Ollama's
`/api/chat`, with a JSON schema format, temperature 0, seed 0 and at most 256 tokens; 154
calls, no parse failure.

| Lane, nomic store | Per set | Call p50 | Call p95 |
| --- | --- | --- | --- |
| hybrid | 41/16/16/17/18/20/17 | | |
| hybrid, reranked | 34/15/18/18/18/19/15 | 2,812 ms | 4,005 ms |

It wins four older blind misses (`backpressure`, `job-scheduler`, `chatty-io`,
`thundering-herd`) and loses twelve cases: seven core cases, the ones that want several
pages, and `interface-segregation` and `sweeper` on blind-5. A call takes 2.8 s at p50 against
a hybrid p95 budget of 55 ms. It fails each part of its bar: no blind-5 gain, losses, latency.
The code is deleted.

What the next round needs: vocabulary on the pages themselves, written without reading the
blind queries. A stronger embedder has been measured: on a GPU box `qwen3-embedding:8b` takes
three misses (`job-scheduler`, `cache-stampede`, `resource-leak`), at costs the nightly cannot
carry ("Local embedder bake-off" above). The other misses hold on it as on nomic:
`leader-election`, `claim-check`, `deadlock`, `backpressure`, `chatty-io`, `god-object`,
`thundering-herd`, `distributed-rate-limiter` and `design-distributed-cache`. Every mechanical
rule here either misses the confident path or pays for its gains with core cases.

### Golden set and rank metrics, 2026-12-28

The oracle counts cases that hold within three hits, and by this date every blind set had been
read while a setting was chosen, so none of them can prove a new one. The golden set,
`docs/data/search-golden.json`, replaces them as the proof: 120 queries with graded answers and
8 queries no page answers, split into a `tune` half (61 and 4) and a `holdout` half (59 and 4).

How it was written. Six Sonnet authors each took 20 pages sampled by kind (54 patterns, 18
hazards, 18 case studies, 10 principles, 10 themes, 5 capabilities, 5 comparisons) with a form
per page: 51 `question`, 28 `symptom`, 18 `brief`, 14 `lookup`, 9 `versus`. An author read the
page through `kb.mjs get` and never ran a search or opened the oracle, the synonyms or the
scorer. Six Opus judges, not told which page an author meant, then graded about 13 pages per
query: the first five of the keyword, vector and hybrid lanes on both embedders, and the
author's own picks. The judge chose the author's page as the single best answer in 116 of 120
cases; in the other four both pages are graded 3.

`make rag-golden` (`tools/src/rag/golden.ts`) prints hit@1, hit@3, hit@10, MRR and nDCG@10 per
lane, saves a run with `OUT=`, and with `AGAINST=` compares two runs case by case: a sign test on
the hits, and the change in MRR and nDCG with a 95% bootstrap interval. The search-oracle gate
holds the file's shape and keeps every committed case frozen.

Baseline on main at `66ec976c`, with the agreement lift in the hybrid lane and both stores fresh. The runs are saved as
`plans/golden/baseline-qwen3-8b.json` and `plans/golden/baseline-nomic.json`, with the oracle's
sets in them, for `AGAINST=`.

| Lane | Half | hit@1 | hit@3 | hit@10 | MRR | nDCG@10 |
| --- | --- | --- | --- | --- | --- | --- |
| keyword | tune | 65.6% | 80.3% | 86.9% | 0.737 | 0.658 |
| keyword | holdout | 47.5% | 71.2% | 83.1% | 0.601 | 0.558 |
| vector, qwen3-embedding:8b | tune | 88.5% | 98.4% | 98.4% | 0.929 | 0.880 |
| vector, qwen3-embedding:8b | holdout | 84.7% | 91.5% | 96.6% | 0.883 | 0.826 |
| hybrid, qwen3-embedding:8b | tune | 73.8% | 93.4% | 95.1% | 0.835 | 0.753 |
| hybrid, qwen3-embedding:8b | holdout | 54.2% | 89.8% | 93.2% | 0.714 | 0.659 |
| vector, nomic-embed-text | tune | 57.4% | 68.9% | 90.2% | 0.656 | 0.640 |
| vector, nomic-embed-text | holdout | 57.6% | 69.5% | 78.0% | 0.643 | 0.592 |
| hybrid, nomic-embed-text | tune | 70.5% | 86.9% | 93.4% | 0.787 | 0.712 |
| hybrid, nomic-embed-text | holdout | 52.5% | 83.1% | 88.1% | 0.661 | 0.618 |

What the baseline says:

- **The gate hides the better lane.** On the 8b store the vector lane alone answers 84.7% of the
  holdout first, and the hybrid lane 54.2%, because the confidence gate keeps the keyword order
  on most descriptions.
- **The halves differ in difficulty** (keyword hit@1 65.6% against 47.5%), so a change is
  compared within a half, never across them.
- **No lane abstains.** Every lane returns pages for all 8 queries no page answers.
- **The cited document is rarely the answering block.** The page is in the first three and its
  cited document is cut from the block the author named in 12 of 61 tune cases and 8 of 59
  holdout cases on the 8b vector lane; most citations are the page's card.
- **The agreement lift fixes the first three, not the first.** It lifted the 8b hybrid holdout
  from 79.7% to 89.8% within three hits and left hit@1 at 54.2%, because it moves a page to rank
  2 and never to rank 1.

The round this baseline opens, in order. Each change is tuned on the `tune` half and the
oracle's `core` set, kept only if no oracle set loses, and then measured once on the holdout.

1. **Done.** Query words: drop punctuation glued to a word (`duty,` `cqrs?`), keep `c++`, `c#`,
   `.net` and `hll++`. 61 of the 65 tune queries and 78 of the 157 oracle queries hold such a word.
2. **Done.** Gate settings per embedder and per question length.
3. **Rejected.** A query instruction for qwen3 on the query side only.
4. **Not run.** A `solves` pass for pages the keyword lane misses.
5. **Done.** Speed.
6. Lock in: raise the floors, judge the hybrid floors at commit when a fresh store is present,
   and judge the cold-latency budget where a store is at hand.

Not planned, with the measurement that ruled each out: a BM25 lane (no case gained on the fused
path, core lost elsewhere) and a `search_query:` prefix for nomic (no gain). A listwise reranker
over the first ten was rejected on blind-5 ("The nine misses" above); the one that moves a single
page, under "A reranker for the first answer" below, is in the tree and off by default.

### Golden set, second batch, 2026-12-28

59 holdout cases could not prove the next step: a measured 74.6% is anywhere from 62% to 84%. So
300 queries were added, `g129` to `g428`, before any new ranking change was tried: 60 `tune` and
240 `holdout`, which makes 121 and 299 cases with an answer.

- **Written blind, as the first batch was.** Fifteen authors took 20 pages each, none of them a
  page of the first batch: 180 patterns, 38 themes, 26 hazards, 24 principles, 22 case studies, 5
  capabilities and 5 comparisons, as 155 `question`, 63 `symptom`, 41 `lookup`, 22 `brief` and
  19 `versus`. A script then compared each query with its page's title, aliases and `solves`
  phrases, and the seven that shared words with them or ran long were rewritten.
- **Judged independently.** Fifteen judges graded 9 to 24 pages per query: the first ten of the
  hybrid lane on `qwen3-embedding:8b`, so that a change that reorders them is judged in full, and
  the first five of every other lane. The author's page got a 3 in 299 of 300 cases; in the other
  one both pages are graded 3.
- **One limit.** Authors and judges ran on the same model, so their agreement is no proof that a
  person would agree.

The new `tune` cases are harder than the old: the hybrid lane on `qwen3-embedding:8b` answers
75.0% of the 60 first, and 88.5% of the 61.

### Accuracy: query words and the gate, 2026-12-28

Two changes, both in the ranking and none in a page:

- **`bareWord`** (`tools/src/lib/search-score.ts`) strips the punctuation around a query word, so
  `duty,` finds `duty`. A leading dot before a letter and a trailing `++` or `#` after one stay.
- **The confidence gate reads the question and the embedder** (`tools/src/rag/hybrid.ts`). A
  question of six scored words or fewer keeps the old bar, 1.025 times the second score. A longer
  one, a description in a person's words, needs 1.1 times with a keyword weight of 0.95, or 1.2
  times with 0.35 over `qwen3-embedding:8b`, whose vector lane is the stronger one.

The change on each half, with the pairs gained and lost at rank 1. The runs are saved as
`plans/golden/accuracy-qwen3-8b.json` and `plans/golden/accuracy-nomic.json`, the baseline of the
next round.

| Lane | Half | hit@1 | Gained, lost | p | hit@3 | MRR | nDCG@10 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| keyword | tune | 65.6 → 75.4% | 7, 1 | 0.070 | 80.3 → 82.0% | 0.737 → 0.806 | 0.658 → 0.721 |
| keyword | holdout | 47.5 → 59.3% | 8, 1 | 0.039 | 71.2 → 74.6% | 0.601 → 0.685 | 0.558 → 0.631 |
| hybrid, qwen3-embedding:8b | tune | 73.8 → 88.5% | 10, 1 | 0.012 | 93.4 → 95.1% | 0.835 → 0.925 | 0.753 → 0.831 |
| hybrid, qwen3-embedding:8b | holdout | 54.2 → 74.6% | 17, 5 | 0.017 | 89.8 → 91.5% | 0.714 → 0.835 | 0.659 → 0.774 |
| hybrid, nomic-embed-text | tune | 70.5 → 77.0% | 5, 1 | 0.219 | 86.9 → 88.5% | 0.787 → 0.835 | 0.712 → 0.746 |
| hybrid, nomic-embed-text | holdout | 52.5 → 62.7% | 9, 3 | 0.146 | 83.1 → 84.7% | 0.661 → 0.743 | 0.618 → 0.689 |

On the oracle, per set and with every floor met: keyword 41/16/14/14/17/17/14 (133 of 157), hybrid
on 8b 40/16/19/20/20/20/19 (154, from 148), hybrid on nomic 40/16/17/17/19/19/18 (146, from 143).

What it says:

- **The first answer is what moved.** hit@1 rose on every lane and half; hit@3 rose by one to
  four points, and no hit@3 change is significant on its own.
- **On nomic the hit@1 gain is not proven.** 9 gained and 3 lost on the holdout is p 0.146; its MRR
  and nDCG gains are (p 0.038 and 0.013).
- **The vector lane still answers first more often** on 8b, 84.7% of the holdout against the hybrid
  lane's 74.6%. It cannot replace it: it misses lookups the keyword lane never does (`CB`, `DRY`,
  `KISS`, `n+1`).
- **The settings sit on a plateau.** On 8b the floors hold for thresholds from 1.15 to 1.25 with
  weights from 0.25 to 0.6, and 1.3 loses a core case. On nomic they hold from 1.06 to 1.15 with
  weights from 0.85 to 1.1. A cutoff of 5 to 8 words gives one result, and 4 loses a core case.

Tried and dropped: a design-specific instruction before the question for qwen3 helps the vector
lane alone and loses two `core` cases in the hybrid lane; splitting words at a slash changes
nothing. The `solves` pass was not run: each of the 11 pages the keyword lane misses on the tune
half already names the problem in plain words, and the query uses other ones (`moviegoers`,
`chairs`), so a phrase that closed the gap would copy the query. The hybrid lane bridges them and
misses 3 of the 61.

### Speed: the cold find, 2026-12-28

A hybrid `kb.mjs find` in a fresh process spent most of its time on work whose result had not
changed. Median of six oracle questions on the 8b store, old and new code taking turns on one busy
machine: **10.97 s before, 1.99 s after**, against 1.67 s for a keyword find. The ratio is the
result: with less running beside it, the old code took 5.5 s and a keyword find 0.66 s.

- **The corpus cut is kept on disk** (`tools/src/rag/cut.ts`): the fingerprint, and each
  document's hash and citation, under a hash of every file in `docs/`, the programs that cut
  them and the lockfile. An edit to any of them cuts again, once.
- **Vectors are read in place.** The sqlite adapter copied each vector number by number: a read of
  the store went from 1.4 s to about 0.5 s, of which SQLite takes 0.13 s.
- **The embedder works while the store is read.** The question is sent before the vectors load.
- **The model stays loaded for 30 minutes after a question** (`ATLAS_EMBED_KEEP_ALIVE`), against
  Ollama's five. An 8b model holds about 6 GB meanwhile; `server` hands the choice back.
- **A question asked before is not embedded again** (`tools/src/rag/query-cache.ts`), so it
  answers with the embedder stopped.
- **The dot product runs four sums side by side**: 53 ms to 35 ms a scan over 12,139 vectors, with
  the vector lane's hits, MRR and nDCG unchanged on every golden and oracle case.

### A reranker for the first answer, 2026-12-28

The right page was already near the top: on the 299 holdout cases the hybrid lane on
`qwen3-embedding:8b` puts it first in 73.9% and within three in 93.6%. In 8 of the 12 tune misses
of the first batch the vector lane had the best page first and fusion moved it down, and no
fusion rule won more than two or three points without losing `core` cases. So the order of the
first few pages is what a second reader can fix.

**What it does** (`tools/src/rag/rerank.ts`). One call to a local model through Ollama's
`/api/chat`, one token long: the question, then the first six pages of the hybrid ranking as
lettered cards, each a page's name, kind, description, the first 350 characters of its opening
and its `solves` phrases. The answer's token probabilities say which letter and how sure. At 90%
or more the picked page moves to rank 1; the other pages keep their order. It is off unless
`ATLAS_RAG_RERANK` names a model, a failed call leaves the order as it was, and
`make rag-golden RERANK=` and `make rag-eval RERANK=` measure it.

Chosen on the `tune` half and the oracle, then measured once on the holdout. Baseline runs are
`plans/golden/wide-qwen3-8b.json` and `wide-nomic.json`, the reranked ones
`reranked-qwen3-8b.json` and `reranked-nomic.json`.

| Hybrid lane | Half | hit@1 | Gained, lost | p | hit@3 | MRR |
| --- | --- | --- | --- | --- | --- | --- |
| qwen3-embedding:8b | tune, 121 | 81.8 → 95.9% | 18, 1 | <0.001 | 95.9 → 97.5% | 0.889 → 0.967 |
| qwen3-embedding:8b | holdout, 299 | 73.9 → 90.6% | 53, 3 | <0.001 | 93.6 → 94.6% | 0.837 → 0.927 |
| nomic-embed-text | tune, 121 | 70.2 → 89.3% | 24, 1 | <0.001 | 86.0 → 90.1% | 0.788 → 0.901 |
| nomic-embed-text | holdout, 299 | 60.5 → 82.3% | 66, 1 | <0.001 | 80.3 → 84.6% | 0.712 → 0.840 |

On the oracle with the reranker on, every floor met: 8b holds 155 of 157 (40/16/20/20/20/20/19,
from 154) and nomic 150 (40/16/18/18/20/20/18, from 146). The keyword lane answers 55.9% of the
holdout first and the 8b vector lane 76.9%; neither changed.

What the grid on the tune half and the oracle said:

- **The model.** `gemma4:e4b-mlx` kept every floor at each bar from 0.8 up. `qwen3.5:4b-mlx`
  scored as high and lost a `core` case at the same bar; `qwen3.5:9b-mlx` reached 90.9% at most
  and took twice as long. Two models voting gained one case at most over one.
- **The card needs the `solves` phrases.** With the opening alone the lane reached 93.4% on tune
  and 89.3% on the holdout: in four of the eight tune misses the model moved a hazard that names
  the symptom above the pattern that answers it. With the phrases, 95.0% and 90.6% at five pages.
- **How many pages.** Five, six and seven keep every floor (95.0%, 95.9%, 96.7% on tune); eight
  and ten lose a `core` case, one that wants several pages. Six is the middle. On the holdout
  five and six give the same 90.6%.
- **The bar.** With the phrases on the card, any bar from 0.6 to 0.95 keeps the floors and moves
  tune by one case.
- **Its cost.** About a third of a second a question on an M-series laptop, and Ollama reports
  about 27 GB for the model while loaded. That is why it is off by default.

What still misses on tune, 5 of 121: three pages the lanes rank below six (`mock-object` at 32,
`domain-service` at 43, `thundering-herd` at 7), and two wrong picks. On the holdout the right
page is within ten in 96.7%, which is the ceiling for any reranker of the first few.

**Question lines, written and measured in memory first.** Eighteen authors wrote four
questions for each of the 447 pages, 1,788 in all, without the golden set, the oracle or a search
command: a how-to, a name hunt, a beginner's wording and an engineer's. They are kept as
`plans/handover/question-lines.json`. Added in memory, before any page held them, on the tune
half and the oracle, 8b store, no reranker:

| Where the questions go | Keyword hit@1 | Hybrid hit@1 | Oracle, hybrid |
| --- | --- | --- | --- |
| nowhere | 64.5% | 81.8% | 154, floors met |
| the vector lane, one document a question | 64.5% | 86.0% | 154, floors met |
| the vector lane, one document a page | 64.5% | 83.5% | 154, floors met |
| the keyword lane as `solves` phrases | 78.5% | 90.1% | 148, `core` under its floor |
| the keyword lane, a field of its own at weight 1 to 6 | 73.6 to 81.0% | 88.4 to 91.7% | 148 to 152, `core` under its floor |

Every keyword form loses two to four `core` cases, at any weight, and so does a form that counts
a question only when one question covers most of the query: the lost cases hold their wanted
page at the edge of the first three or ten, and a neighbour's fair question moves it out. The
vector form is safe and helps only without the reranker; with it on, the right page is within
five for the same 97.5% of the tune half. The owner chose both lanes and accepted the `core`
cases; the next section is that change.

### Question lines on every page, 2026-12-28

Each of the 447 pages lists its four questions in the frontmatter key `asks`
([KB-013](../docs/reference/page-rules.md#KB-013)), written by `kb.mjs set <id> --asks`. Two
lanes read them:

- **The keyword lane.** A description's word found in a page's questions scores
  `DESCRIPTION_WEIGHTS.asks`, 4, between the description's 3 and a `solves` phrase's 6. A lookup
  never reads them, and they are no declared fact, so a tie still goes to the page with fewer.
- **The vector lane.** The corpus holds one document a question, `ask-<n>.md`: the page's title
  and the question. On the tune half that shape put the right page first in 88.4% on the 8b
  store, against 86.0% for the question alone, 83.5% with the page's placing line added and
  80.2% for all four in one document. The sync embedded the 1,788 new documents alone, in 175 s on 8b and 12 s on nomic.

The weight was chosen on the tune half and the oracle: 2, 3 and 4 gave the keyword lane 76.9%,
78.5% and 81.0% first answers and lost 2, 3 and 4 `core` cases; 6 gave 80.2% and lost 6. On
`nomic-embed-text` the fused ranking now gives the keyword lane a weight of 2
(`EMBEDDER_KNOBS`): at 0.95 to 1.6 the `blind-3` set fell under its floor.

Measured once on the holdout, 299 cases, against the saved runs of the section above. The new
runs are `plans/golden/asked-qwen3-8b.json`, `asked-nomic.json` and the two `asked-reranked-*`.

| Lane | Tune hit@1 | Holdout hit@1 | Gained, lost | p | Holdout hit@3 |
| --- | --- | --- | --- | --- | --- |
| keyword | 64.5 → 81.0% | 55.9 → 70.2% | 50, 7 | <0.001 | 70.2 → 83.3% |
| vector, 8b | 79.3 → 88.4% | 76.9 → 79.6% | 16, 8 | 0.152 | 92.3 → 94.0% |
| hybrid, 8b | 81.8 → 91.7% | 73.9 → 82.6% | 33, 7 | <0.001 | 93.6 → 95.3% |
| hybrid, 8b, reranked | 95.9 → 97.5% | 90.6 → 91.3% | 9, 7 | 0.804 | 94.6 → 95.3% |
| hybrid, nomic | 70.2 → 84.3% | 60.5 → 74.9% | 52, 9 | <0.001 | 80.3 → 89.0% |
| hybrid, nomic, reranked | 89.3 → 93.4% | 82.3 → 89.6% | 30, 8 | <0.001 | 84.6 → 92.0% |

The right page is within the first ten of the 8b hybrid lane for 98.0% of the holdout, from
96.7%. With the reranker on the 8b store the questions change little: the reranker already
found most of what they add.

On the oracle the keyword lane holds 89 of the 100 blind cases, from 76 (17/18/19/19/16, from
14/14/17/17/14). The hybrid lane holds 154 on 8b, as before (40/16/20/20/19/20/19), and 147 on
nomic, from 146 (40/16/19/16/18/19/19); reranked, 154 and 153. The floors in
`docs/data/rag-floors.json` rose to these counts minus one where that is above the old floor.

**Six `core` cases re-baselined, by the owner's word.** A neighbour's fair question moved the
wanted page past the edge of each case's window, on the keyword lane, the hybrid lane or both:

| Case | Change | Lane that lost it |
| --- | --- | --- |
| one slow dependency blocks my threads | `circuit-breaker` within 6, from 4 | hybrid |
| requests pile up when the database is slow | `connection-pool-exhaustion` within 4, from 3 | keyword |
| a page that ranks millions of rows on every request | `google-news` and `no-caching` also count | both |
| find places by name near a map location | `proximity-search` also counts | keyword |
| show nearby people in under 300 ms | `tinder` also counts | keyword |
| pick a different algorithm for each endpoint | `design-rate-limiter` also counts | hybrid |

Each added page is the case study the question describes, the hazard it names or the pattern
for it. No blind case was edited.

## A rank that survives a rewrite

Thirty-nine hazard pages rewritten in shorter sentences, four of them (`synchronous-io`,
`race-condition`, `connection-pool-exhaustion`, `head-of-line-blocking`) enough to move the
ranking, turned two gates red with no fault in the text: three checks of the search oracle
failed, and the inflected top-1 fell to 98.48% against a floor of 98.5%. The scorer read three
accidents of wording as relevance, and each has one rule in `tools/src/lib/search-score.ts`:

- **The cap came before the length.** A word counted at most three times, and that count was
  then divided by the page's length, so a long page could never reach the cap. The length now
  deflates the count first (`proseCount`).
- **Every query word weighed the same in the coverage.** A page gained as much for "one" as for
  "dependency". A word now weighs by the share of pages that do not say it (`termRarity`).
- **Word order was not read.** Two query words side by side in one `solves` phrase now add
  `ADJACENT_BONUS`.

Per set, core / paraphrase / blind-1 to blind-5:

| Pages | Scorer | Keyword | Hybrid, nomic store | Oracle checks failed | Inflected top-1 |
| --- | --- | --- | --- | --- | --- |
| as they were | old | 41/16/11/14/17/17/15 | 40/16/11/15/19/19/17 | 0 | 98.7% |
| as they were | new | 41/16/11/14/17/18/15 | 41/16/12/16/19/19/17 | 0 | 99.5% |
| 39 rewritten | old | 39/16/11/14/18/17/15 | 38/16/10/16/20/19/17 | 3 | 98.48% |
| 39 rewritten | new | 41/16/11/14/17/18/15 | 41/16/11/15/19/19/17 | 0 | 99.5% |

The inflected queries are `solves` phrases, which the adjacency rule reads, so their rise is no
independent evidence; the blind sets are. The result holds for a length strength of 0.6 to 0.9
and an adjacency bonus of 0.5 to 2.

The next pages to land turned one core case red again, "find places by name near a map
location". Two rewritten pages, `race-condition` and `mapreduce`, together pushed `inverted-index`
from rank 10 to 11 where the case reads ten; either one alone left it in. Part of the `mapreduce`
score came from its name: "map" starts "MapReduce", so the word counted for the id and the title.
A description's words are complete, so a word of three letters now names a page only as a whole
word (`namedBy`), as a word inside another already asked for four letters.

| Landed pages, set by set | Keyword | Hybrid, nomic store | Two private sets, keyword and hybrid |
| --- | --- | --- | --- |
| before | 40/16/11/14/17/18/15 | 41/16/12/15/18/19/17 | 33 and 35, 44 and 56 |
| after | 41/16/11/14/17/18/15 | 41/16/12/15/18/19/17 | 33 and 35, 44 and 56 |

The private sets are 48 and 64 queries written blind for another change. The case holds by 0.9
points of 84. A minimum of 4, 5, 6 or 7 letters gives the same keyword counts. Rejected: whole
words only, at any length, which takes "structure" out of "infrastructure", as it should, but
widens the keyword margin until the hybrid gate trusts a wrong first page, and `conways-law` is
lost from blind-1; half credit for every partial word in every field, which loses core cases
on the hybrid lane and private cases on both; and the four-letter rule in every field, which loses
private cases on both lanes.

Rejected, each for losing cases: counting paragraphs instead of lines, inverse document
frequency on the prose (blind-1 falls to 6 on the log form), a smooth saturation in place of
the cap, length in sentences or paragraphs, dropping the floor for short pages, more stopwords,
one saturation over facts and prose together, rarity on every field (twelve more blind cases,
but core cases lost), and a window of three words in place of adjacency.

Some core cases hold by less than a point, so a later rewrite can still turn the oracle red.

## Case studies compared with case studies

Since the floors were set, the rewritten pages moved the hybrid lane on nomic from
41/16/16/17/18/20/17 to 40/16/11/15/19/19/17 (row 12's scorer: 41/16/12/16/18/19/17, on the
pages that landed with it). The vector lane did not get worse (107 cases then, 108 now). Eight
cases held in November were missing on the landed pages. Four are case studies, and three of those were
lost where the two lanes meet:

- **The wrong neighbour took the slot.** For `dropbox` and `ad-click-aggregator` the vector
  lane now puts a close neighbour first, `google-docs` and `metrics-monitoring`, by a cosine of
  about 0.01. The slot asked the keyword lane for help only within its first ten pages, and the
  damp holds nearly every case study below that.
- **The slot stayed shut.** For `camelcamelcamel` the margin rose from 1.010 to 1.048, so the
  gate trusted the keyword lane's first page, and the vector lane had that page second. The
  agreement test then closed the slot, though both lanes put `camelcamelcamel` first among the
  case studies.
- `instagram`, the fourth, is outside the slot: the keyword lane now puts another case study,
  `fb-news-feed`, first.

The other four are `hedged-request`, `write-behind`, `two-phase-commit` and `conways-law`. The fusion
put the first two at rank 4, from rank 2 in the keyword lane; the weight wins them back.

The damp multiplies every case study by about the same factor, so their order among themselves
survives it. Two rules in `slotCandidate` (`tools/src/rag/hybrid.ts`) read that order: the slot
opens when both lanes put the same case study first, and the vector lane's second case study
takes the slot when it is among the keyword lane's first three and outscores the first by the
gate's own threshold. The weight rises from 0.6 to 0.85.

| Rules, nomic store | Landed scorer, before the hazard pages | With all 45 hazard pages |
| --- | --- | --- |
| before | 41/16/12/16/18/19/17 | 41/16/12/15/18/19/17 |
| the same first case study | 41/16/12/16/19/19/19 | 40/16/12/15/19/19/19 |
| and the surer neighbour | 41/16/14/16/19/19/19 | 40/16/14/15/19/19/19 |
| and weight 0.85 | 41/16/15/17/19/19/19 | 40/16/15/16/19/19/19 |

Weight 0.7 gave the same counts as 0.85 on the first column and fell under two floors on the second
(blind-1 14, blind-2 15): it sat on the edge of its range. So a setting is now judged on every version
of the pages at hand, and set near the middle of what they allow. The four versions are the November
pages and scorer (40/16/15/17/18/20/19), the two columns above, and the pages with the search name rule
(`726c7e4f`, 40/16/15/16/19/19/19).

| Weight at k=10 | Name rule, all pages | Floors met on |
| --- | --- | --- |
| 0.6 | 40/16/14/15/19/19/19 | November only |
| 0.7 | 40/16/14/15/19/19/19 | 2 of 4 |
| 0.75 | 40/16/14/16/19/19/19 | 2 of 4 |
| 0.76 to 0.98, kept at 0.85 | 40/16/15/16/19/19/19 | all 4 |
| 1 and 1.25 | 40/16/15/16/19/19/19 | all but November, and 1.25 has one fewer private case |
| 1.5 and 2 | 40/16/16/16/19/19/19 | all but November, and two fewer private cases |

A threshold from 1.0225 to 1.0275 holds every floor on all four.

There is little to spare: on the pages as landed, core, blind-1, blind-2 and blind-4 stand exactly on
their floors, and paraphrase, blind-3 and blind-5 are one case above.
The core case lost is "a flow that waits days on people and vendors", where the placed case study,
`persona-identification`, pushes the second wanted page out of the first five. The plain `hybrid`
floors of blind-3 and blind-5 rise to 18, the new counts minus one.

Two private sets, written blind by an agent and not added to the oracle, judged the rules:

| Set | Before | After |
| --- | --- | --- |
| 48 queries, 16 of them case studies | 42 (44 with the hazard pages) | 42 (44) |
| 64 queries, 40 of them case studies | 56 on both | 57 on both, wins `parking-lot` |

The first set changed the neighbour rule: without the threshold it lost `uber`, whose neighbour led
by 11.7 points to 11.5. So only the second set is independent of the rules. On it the win is the
same-first-case-study rule's; the neighbour rule and the weight neither won nor lost a case.

On an `embeddinggemma` store of the same pages the rules are neutral: 40/16/15/15/19/19/18 before,
39/16/14/15/19/19/20 after. They win `distributed-rate-limiter` and `design-distributed-cache` and
lose `ticketmaster` and one core case, whose fifth hit a placed case study pushes out.

The default embedder, `qwen3-embedding:8b`, was measured on 2026-12-26 on the machine at hand, on
the pages of main `cc5218ad` merged into this branch. Its floors are 40/15/16/17/17/19/17.

| Rules, on the 8b store | Hybrid | Against the floors |
|---|---|---|
| Before (weight 0.6) | 41/16/16/16/19/20/16 = 144 | `blind-2` and `blind-5` one case below |
| After (weight 0.85) | 41/16/15/16/19/20/17 = 144 | `blind-1` and `blind-2` one case below |

The rules win `design-distributed-cache` in `blind-5` and lose `ticketmaster` in `blind-1`. For
`ticketmaster` the vector lane ranks `ticketmaster` first and `bookmyshow` second, the keyword lane
ranks `ticketmaster` at 395, and the rules place `bookmyshow` in the slot where the old rule placed
`ticketmaster`. No weight from 0.5 to 1.5 changes a count on these pages. `blind-2` holds 16 with
and without the rules: its four misses are `cache-stampede`, `deadlock`, `chatty-io` and
`instagram`, each first in the vector lane and outside the first three of the keyword lane, and 18
held when the floors were set on 2026-11-10, so the page edits since then lost two cases, not these
rules. On the
older pages of main `726c7e4f` the counts were 41/16/16/16/19/20/17 before and 41/16/15/16/19/20/18
after; the pages of `cc5218ad` then lost one `blind-5` case, `stale-cache`, in both. No floor is
lowered and no rule is changed for this: the two sets below their floors are open, and `make
rag-ready` with the default embedder fails until they are fixed.

Both embedders were measured again on 2026-12-27, on the pages of main `f4074615` merged into this
branch, after the run of 107 pages. With `nomic-embed-text` every floor is met: keyword
41/16/11/14/17/17/14 against 40/15/11/14/16/17/14, and hybrid 40/16/15/16/19/19/18 against
40/15/15/16/18/19/18. With `qwen3-embedding:8b`:

| Rules, on the 8b store, pages of `f4074615` | Hybrid | Against the floors |
|---|---|---|
| Before (weight 0.6, the code of main) | 40/16/16/16/19/19/16 = 142 | `blind-2` and `blind-5` one case below |
| After (weight 0.85) | 39/16/14/16/19/19/17 = 140 | core one case, `blind-1` two cases and `blind-2` one case below |

On these pages the rules win `design-distributed-cache` in `blind-5` and lose three cases: the core
question about an in-memory store that no longer fits on one machine, which holds
`consistent-hashing` and `design-distributed-cache` and misses `distributed-cache` and
`replication` in its first eight; `ticketmaster` in `blind-1`, as before; and `job-scheduler` in
`blind-1`, now fourth where the first three are wanted. `blind-2` holds 16 with and without the
rules, on the same four misses. Against the pages of `cc5218ad` the page edits lost two cases in
both: the core question about tasks that fire within two seconds, and `two-phase-commit` in
`blind-4`. No floor is lowered and no rule is changed: three sets are open on the default
embedder, and `make rag-ready` with it fails with the old rules and with the new ones.

Rejected, each for losing cases: fusing whenever the vector lane ranks the keyword lane's first page
deep (below 10, 20, 30 or 50), which wins `blind-1` cases and loses core or `blind-2` ones; ranking
the case studies of both lanes by reciprocal rank fusion, which loses `youtube` and
`payment-system`; and letting the third case study in as well as the second, which loses
`ticketmaster` on the November pages.

## Pages both lanes rank high

The content review ended on 2026-12-27 with main at `943b9783`. The corpus was written again and
both stores were synced from nothing: 12,139 documents for 447 pages, in 180 s with
`nomic-embed-text` and 6,148 s with `qwen3-embedding:8b` on the machine at hand. On these pages the
hybrid lane was below its floors on both embedders.

| Embedder | Before | After | Floors |
|---|---|---|---|
| `nomic-embed-text` | 40/16/14/15/19/19/18 = 141 | 40/16/15/16/19/19/18 = 143 | 40/15/15/16/18/19/18 |
| `qwen3-embedding:8b` | 39/16/13/16/19/19/17 = 139 | 40/16/16/18/20/20/18 = 148 | 40/15/16/17/17/19/17, `blind-3` now 19 |

The cause is the same in most of the misses. The gate asks how far the keyword lane's first page
stands above its second, and keeps the whole ranking when the margin reaches 1.025. In eight of the
18 cases that 8b missed, the wanted page was first or second in the vector lane and the keyword lane
ranked it fourth to seventh, a few points under pages that share the question's common words:
`backpressure`, `chatty-io`, `stale-cache`, `instagram`, `leader-election`, `claim-check`,
`thundering-herd` and `two-phase-commit`. The gate kept the keyword order, so the page stayed
outside the first three.

The rule is `agreementLift` in `tools/src/rag/hybrid.ts`. After the gate and the case-study slot, a
page that the vector lane ranks within its first `AGREE_DEPTH` (3) and the keyword lane within its
first `SLOT_KEYWORD_DEPTH` (10) moves up to rank `LIFT_RANK` (2), in the vector lane's order. A
lookup moves nothing. The rule reads ranks only and names no embedder, and it reuses the two depths
the slot already has. Only a page both lanes hold is moved, so the first page stays first.

It was chosen from a grid of 576 settings on dumps of both lanes, and 52 of them held every floor
on both embedders: a vector depth of 2 or 3, a keyword depth of 8 or 10, rank 2, with the gate's
weight and threshold as they stand. Rank 3 holds one `blind-2` case fewer on 8b. A keyword depth of
20 loses one of the oracle's own cases on 8b.

Rejected, each for losing cases:

- Settings per embedder. For 8b a threshold of 1.2 to 1.25 with a weight of 2 to 3 holds every
  floor (147 or 148). For `nomic-embed-text` none of 1,536 settings of the threshold, the weight,
  the fusion constant, the slot and its two rules holds every floor.
- A higher threshold alone. On 8b a threshold of 1.2 at weight 0.85 holds 150 and loses the core
  case `one slow dependency blocks my threads`, where fusion pushes `circuit-breaker` to rank 10.
- The vector lane's first page placed at rank 3 whatever the keyword lane says. On 8b it holds 148
  and loses two core cases. On `nomic-embed-text` it loses six cases and wins four.

Still missed on 8b after the rule, 9 of 157: the core case about tasks that fire within two
seconds, `ticketmaster`, `whatsapp`, `job-scheduler` and `dropbox` in `blind-1`, `cache-stampede`
and `deadlock` in `blind-2`, and `resource-leak` and `distributed-rate-limiter` in `blind-5`. In
each of the eight after the first, the keyword lane ranks the wanted page below ten, so the lanes
do not agree.

The rule was chosen on all seven sets, so none of them judges it. The next blind set, `blind-6`,
is the judge, as `plans/handover/KICKOFF.md` already asks.
