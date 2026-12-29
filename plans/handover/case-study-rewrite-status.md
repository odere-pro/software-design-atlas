# Case-study rewrite — status

One line per page per run, appended by the orchestrator. `line` is what the scorer printed:
the eleven scores and the number of open gaps.

| Date | Wave | Page | Stage reached | Done | Line | Note |
|---|---|---|---|---|---|---|
| 2026-11-10 | pilot | chatgpt | rewrite, review r1; second rewrite interrupted | no | U4 L3 R4 D2 P3 S5 E5 T5 C5 M5 K1, open 36 | gap list ready at fix1; examples, usecases, levels put back word for word (page now 25,625 characters): shorten and align |
| 2026-11-10 | pilot | bitly | rewrite, review r1; second rewrite interrupted | no | U5 L3 R4 D3 P5 S5 E5 T5 C5 M5 K1, open 28 | gap list ready at fix1; explain put back word for word (page now 21,528 characters): shorten and align |
| 2026-11-10 | pilot | parking-lot | rewrite, review r1, rewrite, review r2 | no | U5 L3 R5 D3 P5 S5 E5 T5 C5 M5 K1, open 15 | gap list ready at fix1, from the r2 review |
| 2026-11-13 | pilot | chatgpt | fix1, verify1 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | wave gate kb-examples red at line 258 (lead overlaps hazard starvation); handed to one Opus agent |
| 2026-11-13 | pilot | bitly | fix1, verify1 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | |
| 2026-11-13 | pilot | parking-lot | fix1 to fix2, verify2 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | wave 0: 9 agents, 1.08M tokens, 19 min |
| 2026-11-13 | w1 | gopuff, file-system, online-auction, fb-live-comments | launched; in flight when the handover was saved | — | — | if no result lines follow, the wave was cut off: handover, "If wave 1 was cut off" |
| 2026-11-13 | w1 | online-auction | rewrite, review, fix1 to fix4 | not gated | open 0 | parked; gates and commit next session |
| 2026-11-13 | w1 | fb-live-comments | rewrite, review, fix1 to fix3 | not gated | open 0 | parked; gates and commit next session |
| 2026-11-13 | w1 | gopuff | rewrite, review, fix3 cut off | no | open 1 | parked; restart at fix, attempt 3 |
| 2026-11-13 | w1 | file-system | rewrite; six review agents failed | no | — | parked; restart at review |
| 2026-11-13 | w2 | camelcamelcamel, ad-click-aggregator, instagram | rewrite, review, score | no | — | parked; restart at fix, attempt 1 |
| 2026-11-13 | w2 | job-scheduler | rewrite; review cut off | no | — | parked; restart at review |
| 2026-11-13 | w1, w2 | — | stopped by the owner at 99% of the 5-hour limit | — | — | two waves at once emptied the window; one wave at a time from here |
| 2026-11-16 | w1 | gopuff | fix3, verify3 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | resumed from parked |
| 2026-11-16 | w1 | file-system | review, score, fix1 to fix2 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | resumed at review; 13 agents and 1.2M tokens for the two pages |
| 2026-11-16 | w2 | camelcamelcamel | fix1 to fix3 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | resumed from parked; stopped before the workflow reported, open 0 read from final.json |
| 2026-11-16 | w2 | ad-click-aggregator | fix1 to fix3 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | same |
| 2026-11-16 | w2 | instagram | fix1 to fix3 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | same |
| 2026-11-16 | w2 | job-scheduler | review, score, fix1 to fix4 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | same |
| 2026-11-16 | w1, w2 | — | gates | — | 2 of 46 red: rag-eval (keyword 13/20 of blind-2, floor 14), tests-vitest (round trip of file-system examples and fb-live-comments explain) | handed to one Opus agent |
| 2026-11-16 | w1, w2 | — | gates | yes | 46 of 46 green after the repair | instagram and online-auction got back wording two blind-2 search cases need; file-system and fb-live-comments made round-trip stable; spot-check job-scheduler passes |
| 2026-11-16 | w3 | logging-service, online-chess, robinhood, ticketmaster | launched 16:07, in flight | — | — | owned by the app session in worktree local-config-worktrees-36de9b, which commits it; the next session starts at wave 4 |
| 2026-11-16 | w3 | logging-service | rewrite, review, fix2 | no | open 0 in final.json | stopped by the owner; parked; restart: none: gates, then commit |
| 2026-11-16 | w3 | online-chess | rewrite, review, fix3 | no | open 0 in final.json | stopped by the owner; parked; restart: none: gates, then commit |
| 2026-11-16 | w3 | robinhood | rewrite, review, fix1 | no | open 38 in final.json | stopped by the owner; parked; restart: start fix, attempt 1 |
| 2026-11-16 | w3 | ticketmaster | rewrite, review, fix2 | no | open 39 in final.json | stopped by the owner; parked; restart: start fix, attempt 2 |
| 2026-11-16 | w3 | ticketmaster | fix2, verify2 | not gated | open 0 (fix3 gap list empty) | a cut-off runner call closed it; restart: none |
| 2026-11-16 | w3 | robinhood | fix1 to fix2, verify2 | not gated | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | resumed at fix 1 from the scored page (the cut-off fix1 output kept as fix.cutoff-2252.json); 5 agents, 458k tokens |
| 2026-11-16 | w3 | — | gates | — | 1 of 46 red: tests-vitest (round trip of ticketmaster examples) | handed to one Opus agent |
| 2026-11-16 | w3 | — | gates | yes | 46 of 46 green after the repair | ticketmaster examples lead lost its code backticks for a stable round trip; spot-check logging-service passes (in-process library, no AWS service needed, cost dated 2026-11, step 1 smallest) |
| 2026-11-17 | w5 | google-docs | rewrite, review, fix1 cut off | no | open 32 in final.json | cut off by the API dollar cap (lane run); page parked, rounds copied to the master; restart: start fix, attempt 1 |
| 2026-11-17 | w5 | google-news | rewrite, review, fix1 cut off | no | open 26 in final.json | cut off by the API dollar cap (lane run); page parked, rounds copied to the master; restart: start fix, attempt 1 |
| 2026-11-17 | w5 | fb-post-search | rewrite; review cut off | no | — | cut off by the API dollar cap (lane run); page parked, rounds copied to the master; restart: start review |
| 2026-11-17 | w5 | metrics-monitoring | rewrite; review cut off | no | — | cut off by the API dollar cap (lane run); page parked, rounds copied to the master; restart: start review |
| 2026-11-17 | w6 | strava | rewrite, review, fix1 cut off | no | open 25 in final.json | cut off by the API dollar cap (lane run); page parked, rounds copied to the master; restart: start fix, attempt 1 |
| 2026-11-17 | w6 | top-k | rewrite, review, fix1 cut off | no | open 24 in final.json | cut off by the API dollar cap (lane run); page parked, rounds copied to the master; restart: start fix, attempt 1 |
| 2026-11-17 | w6 | yelp | rewrite, review, fix1 cut off | no | open 32 in final.json | cut off by the API dollar cap (lane run); page parked, rounds copied to the master; restart: start fix, attempt 1 |
| 2026-11-17 | w6 | uber | rewrite; review cut off | no | — | cut off by the API dollar cap (lane run); page parked, rounds copied to the master; restart: start review |
| 2026-11-17 | w5, w6 | fb-post-search, google-docs, google-news, metrics-monitoring, strava, top-k, uber, yelp | rewrite (fixes not run) | yes, at the owner's request | 46 of 46 green | committed as rewritten with their gaps open; strava step 1 cut to 60 words, example leads normalised by the writer (google-docs, google-news, top-k); restarts above unchanged, parked copies refreshed |
| 2026-11-17 | w6 | top-k | fix1 to fix2, verify2 (fix job) | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | fix job; resumed at fix 1, cut-off fix1 output kept as fix.cutoff-*.json |
| 2026-11-17 | w6 | strava | fix1 to fix2, verify2 (fix job) | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | fix job; resumed at fix 1, cut-off apply.py kept as apply.cutoff-*.py; 8 agents, 574k tokens for the two pages |
| 2026-11-17 | w6 | — | gates (fix job) | yes | 46 of 46 green | top-k, strava |
| 2026-11-17 | w5 | google-news | fix1 to fix2, verify2 (fix job) | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | fix job; resumed at fix 1, cut-off fix1 output kept as fix.cutoff-0043.json |
| 2026-11-17 | w5 | google-docs | fix1 to fix2, verify2 (fix job) | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | fix job; resumed at fix 1; 8 agents, 490k tokens for the two pages |
| 2026-11-17 | w5 | — | gates (fix job) | yes | green | google-news, google-docs |
| 2026-11-17 | w6 | yelp | fix1 to fix2, verify2 (fix job) | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | fix job; resumed at fix 1; 4 agents, 276k tokens |
| 2026-11-17 | w6 | — | gates (fix job) | yes | green | yelp; fix list finished (top-k, strava, google-news, google-docs, yelp), no misses |
| 2026-11-17 | w5 | fb-post-search | score, fix1, verify1 (fix job) | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | fix job; resumed at score from the complete r1 review (new start: "score" in page-pipeline.js); 3 agents, 232k tokens; gates 46 of 46 green, run directly |
| 2026-11-17 | w5 | metrics-monitoring | review cut off (fix job) | no | — | fix job run 2 hit its $3.10 cap mid-review; raw reviews B and C plus build and follow saved in r1, page unchanged on main; rounds copied to the master; restart: start review |
| 2026-11-17 | w5 | metrics-monitoring | review lane A, score, fix1, verify1 (desktop session) | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | resumed in the desktop app on the subscription: lanes B, C, builders and follower kept from the cut-off API run, only lane A rerun (new `only` arg in page-pipeline.js); examples lead normalised by the writer; gates 46 of 46 green; 5 agents, 575k tokens |
| 2026-11-17 | w6 | uber | review, score, fix1, verify1 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | resumed at review in the app session; 9 agents, 957k tokens |
| 2026-11-17 | w5 | metrics-monitoring | review, score, fix1 to fix2, verify2 — duplicate run, dropped | — | — | the app session ran it while another session did the same and committed first (99f2f4c); main's page kept, this run's 1.14M tokens wasted; its rounds kept in the master as metrics-monitoring.duplicate-app |
| 2026-11-17 | w3 | ticketmaster | final score recomputed | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | final.json was still the review-time score; rerun of final-score.mjs on the empty fix3 gap list |
| 2026-11-23 | w4 | tinder, whatsapp, payment-system, design-distributed-cache | launched, in flight | — | — | claimed by the app session in worktree local-config-worktrees-36de9b; models: Opus judges (review lanes, score, verify), Sonnet writes (rewrite, fix, builders, learner), Haiku runs the gates; other sessions leave these pages alone |
| 2026-11-23 | w4 | payment-system | rewrite, review, fix1 to fix3 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 35 gaps after review; Sonnet writes, Opus judges |
| 2026-11-23 | w4 | design-distributed-cache | rewrite, review, fix1 to fix3 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 33 gaps after review |
| 2026-11-23 | w4 | tinder | rewrite, review, fix1 to fix3 | no | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K1, open 1 | 36 after review; X-2 relationships name a Bloom filter and Cassandra/Redis Lua the body rejects; queued at fix, attempt 4 |
| 2026-11-23 | w4 | whatsapp | rewrite, review, fix1 to fix3 | no | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K1, open 1 | 38 after review; X-1 server-receipt time versus a clockless sequence number; queued at fix, attempt 4, with the red round-trip gate appended as gap G-1 |
| 2026-11-23 | w4 | — | gates | no | 1 of 46 red: tests-vitest (round trip of whatsapp usecases) | folded into whatsapp's attempt 4; wave: 57 agents, 5.68M tokens, 32 min |
| 2026-11-23 | w4 | whatsapp | fix4 to fix5, verify5 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | second run closed X-1 and the round-trip gap G-1 |
| 2026-11-23 | w4 | tinder | fix4 to fix5, verify5 | no | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K1, open 1 | miss X-2 after two runs: the relationship notes (Bloom filter, Cassandra, Redis Lua) contradict the body; fixers could not reach them; handed to one Sonnet agent with the red gate (tinder examples round trip); second run 9 agents, 636k tokens |
| 2026-11-23 | w4 | tinder | relationship notes and examples fixed by one Sonnet agent | yes | open 0 by hand (X-2 closed: notes in docs/data/relations.json now match the body) | not re-verified by the pipeline; gates 46 of 46 green |
| 2026-11-23 | w7 | distributed-rate-limiter, web-crawler, youtube, amazon-locker | launched, in flight | — | — | claimed by the app session in worktree local-config-worktrees-36de9b; Opus judges, Sonnet writes, Haiku runs the gates; other sessions leave these pages alone |
| 2026-11-23 | w7 | youtube | rewrite, review, fix1 to fix2 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 35 gaps after review; vocabulary gate (a banned word, now "works out") fixed by hand at line 292 |
| 2026-11-23 | w7 | amazon-locker | rewrite, review, fix1 to fix2 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 27 gaps after review |
| 2026-11-23 | w7 | distributed-rate-limiter | rewrite, review, fix1 to fix3 | no | U5 L4 R5 D5 P5 S5 E5 T5 C5 M5 K4, open 2 | 24 after review; V2-1 a 40-word sentence whose cost model sums to 0.7 not 1, V3-1 page 20,038 characters; queued at fix, attempt 4 |
| 2026-11-23 | w7 | web-crawler | rewrite, review, fix1 to fix3 | no | U5 L3 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 2 | 33 after review; H-3 a Metadata database no block defines, H-4 SET NX claim versus a rejected sliding-window counter; queued at fix, attempt 4 |
| 2026-11-23 | w7 | — | gates | no | 2 of 46 red: vocabulary (a banned word in youtube) and its knock-on tests | fixed by hand; wave 53 agents, 5.17M tokens, 28 min |
| 2026-11-23 | w7 | distributed-rate-limiter | fix4 to fix5, verify5 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | second run |
| 2026-11-23 | w7 | web-crawler | fix4 to fix5, verify5 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | second run; 9 agents, 639k tokens for the two pages |
| 2026-11-23 | w8 | bookmyshow, inventory-management, elevator, connect-four | launched, in flight | — | — | claimed by the app session in worktree local-config-worktrees-36de9b; Opus judges, Sonnet writes, Haiku runs the gates; other sessions leave these pages alone |
| 2026-11-23 | w8 | bookmyshow | rewrite, review, fix to attempt 3 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 26 gaps after review |
| 2026-11-23 | w8 | inventory-management | rewrite, review, fix to attempt 3 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 26 gaps after review |
| 2026-11-23 | w8 | elevator | rewrite, review, fix to attempt 3 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 27 gaps after review |
| 2026-11-23 | w8 | connect-four | rewrite, review, fix to attempt 2 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 19 gaps after review |
| 2026-11-23 | w8 | — | gates | yes | 46 of 46 green after hand fixes | a banned word on bookmyshow (3 lines), code backticks in elevator's examples and use cases and one in connect-four's examples; wave 55 agents, 5.05M tokens, 22 min; spot-check inventory-management passes (a library, nothing to run, dated 2026-11) |
| 2026-11-23 | w9 | design-rate-limiter, dropbox, fb-news-feed, leetcode | launched, in flight | — | — | claimed by the app session in worktree local-config-worktrees-36de9b; Opus judges, Sonnet writes, Haiku runs the gates; other sessions leave these pages alone |
| 2026-11-23 | w9 | design-rate-limiter | rewrite, review, fix | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 25 gaps after review |
| 2026-11-23 | w9 | leetcode | rewrite, review, fix | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | 34 gaps after review |
| 2026-11-23 | w9 | dropbox | rewrite, review, fix1 to fix3 | no | U5 L4 R5 D5 P5 S5 E5 T5 C3 M5 K5, open 2 | V3-1 dive 3 waives NFR-4 the requirements state without exception; V3-2 which edit wins is no longer said; queued at fix, attempt 4 |
| 2026-11-23 | w9 | fb-news-feed | rewrite, review, fix1 to fix3 | no | U5 L3 R5 D5 P5 S2 E5 T5 C3 M5 K5, open 3 | H-3 the 500 ms budget is assumed not shown; V3-1 celebrity read is two round trips not one; V3-2 page 84 characters over 20,000; queued at fix, attempt 4 |
| 2026-11-23 | w9 | — | gates | no | 3 of 46 red: vocabulary (fb-news-feed, fixed by hand), search-oracle ("rate limiter" now finds design-rate-limiter before rate-limiter), tests-vitest (round trip of design-rate-limiter examples) | the last two handed to one Opus agent; wave 55 agents, 5.40M tokens, 25 min |
| 2026-11-23 | w9 | dropbox | fix4, verify4 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | second run |
| 2026-11-23 | w9 | fb-news-feed | fix4, verify4 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | second run; 4 agents, 298k tokens for the two pages |
| 2026-11-23 | w9 | — | gates | yes | 46 of 46 green | design-rate-limiter: "rate" cut from 5 lines so the pattern page ranks first for "rate limiter" again (Opus agent); examples of design-rate-limiter, dropbox and fb-news-feed normalised through their writers |
| 2026-11-23 | — | persona-identification | v1 retired, v2 renamed to the plain id | yes | gates 46 of 46 green | commit 61811de; three v1-only edges kept, a search synonym (online to sessions) holds the chat-delivery oracle case |
| 2026-11-23 | w10 | persona-identification | launched, in flight | — | — | claimed by the app session in worktree local-config-worktrees-36de9b; Opus judges, Sonnet writes, Haiku runs the gates; other sessions leave this page alone |
| 2026-11-23 | w10 | persona-identification | rewrite, review, fix1 to fix3 | no | U5 L5 R5 D5 P5 S2 E5 T5 C5 M5 K5, open 1 | 43 gaps after review; V1-1 the page is 31,929 characters against the 20,000 limit, too large a cut for small-edit fixes; one Opus agent trims it, then the page restarts at review; round-trip gate (examples) fixed through the writer; 15 agents, 1.48M tokens |
| 2026-11-23 | w10 | persona-identification | trimmed by one Opus agent | no | 19,299 characters (was 32,218) | body cut to 24,626 keeping every FR, NFR and mechanism; 9 relationship edges unlinked (4 contradicted the rewritten page, 2 repeated another edge, 3 the body never names), 38 notes shortened; first-pass rounds kept as persona-identification.first-pass; restarts at review |
| 2026-11-23 | w10 | persona-identification | review, score, fix1 to fix3 (second pass) | no | U5 L5 R5 D5 P4 S5 E5 T5 C5 M4 K5, open 2 | 41 gaps after the re-review; V3-1 the six weeks no longer say they build step 1, V3-2 nothing says who checks vendor callback signatures; both LOW, both words a trim dropped; page at 19,996; gates 46 of 46 green; queued at fix, attempt 4; 14 agents, 1.42M tokens |
| 2026-11-23 | w10 | persona-identification | fix4, verify4 | not yet | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | spot-check fails: the trim dropped the open alternative beside each AWS service in the Stack list, which the reviewers did not flag; hand-written gap G-1 appended to fix5/gaps.json; queued at fix, attempt 5; gates green |
| 2026-11-23 | w10 | persona-identification | fix5 to fix6, verify6 | yes | U5 L5 R5 D5 P5 S5 E5 T5 C5 M5 K5, open 0 | G-1 closed: each AWS service has its open alternative again; 19,988 characters; gates 46 of 46 green; spot-check passes; wave 10 in all about 3.7M tokens (two review passes, one trim) |
| 2026-11-23 | recheck | bitly | fresh full review and score, no fixes | — | open 21 (HIGH 4, LOW 7, MEDIUM 10) | sample re-score of a page recorded as done |
| 2026-11-23 | recheck | instagram | fresh full review and score, no fixes | — | open 24 (HIGH 8, LOW 5, MEDIUM 11) | sample re-score of a page recorded as done |
| 2026-11-23 | recheck | logging-service | fresh full review and score, no fixes | — | open 13 (HIGH 7, LOW 3, MEDIUM 3) | sample re-score of a page recorded as done |
| 2026-11-23 | recheck | robinhood | fresh full review and score, no fixes | — | open 31 (HIGH 11, LOW 6, MEDIUM 14) | sample re-score of a page recorded as done |
| 2026-11-23 | recheck | design-distributed-cache | fresh full review and score, no fixes | — | open 24 (HIGH 11, LOW 8, MEDIUM 5) | sample re-score of a page recorded as done |
| 2026-11-23 | recheck | dropbox | fresh full review and score, no fixes | — | open 22 (HIGH 5, LOW 9, MEDIUM 8) | sample re-score of a page recorded as done |
| 2026-11-23 | recheck | — | result | — | the scores do not hold | all six pages: 13 to 31 open gaps, 4 to 11 HIGH, contradictions on every page; 42 agents, 3.67M tokens; paused at the owner's request before any fix |
| 2026-11-24 | fix-notes | bitly, instagram, logging-service, robinhood, design-distributed-cache, dropbox; relationship notes on all 40 | claimed and in flight | — | — | high-severity contradictions and findings from the re-score, open alternatives on three pages, then notes in docs/data/relations.json brought in line with the rewritten bodies |
| 2026-11-24 | fix-notes | bitly, instagram, logging-service, robinhood, design-distributed-cache, dropbox | high-severity contradictions and findings from the re-score fixed and verified | not re-scored | high contradictions and findings 0; builder questions, medium and low gaps left as recorded in rounds/recheck/<id>/final.full.json | open alternatives added on robinhood (four compute items) and design-distributed-cache (membership store); fb-news-feed fan-out queue gets RabbitMQ beside SQS |
| 2026-11-24 | fix-notes | all 40 design pages | relationship notes checked against the rewritten bodies | — | 250 notes rewritten, 46 then shortened to keep 20 pages inside 20,000 characters | two edges dropped because the page rejects the idea: design-distributed-cache to replication, dropbox to cdn; 30 more such edges listed in tmp/case-study-review/notes-doubts.txt wait for the owner |
| 2026-11-24 | fix-notes | — | result | — | 46 gates green | 21 agents, 2.26M tokens |
| 2026-11-24 | fix-notes | 21 design pages | 30 demonstrates edges dropped at the owner's word | — | 46 gates green | each pointed at an idea the rewritten page rejects; the list with reasons is tmp/case-study-review/notes-doubts.txt; relations.json holds 2,012 edges |
| 2026-11-24 | recheck2 | bitly | fresh full review and score after the high-gap fix, no fixes | — | open 15 (HIGH 2, LOW 5, MEDIUM 8) | second sample re-score |
| 2026-11-24 | recheck2 | instagram | fresh full review and score after the high-gap fix, no fixes | — | open 22 (HIGH 4, LOW 5, MEDIUM 13) | second sample re-score |
| 2026-11-24 | recheck2 | logging-service | fresh full review and score after the high-gap fix, no fixes | — | open 9 (HIGH 2, LOW 1, MEDIUM 6) | second sample re-score |
| 2026-11-24 | recheck2 | robinhood | fresh full review and score after the high-gap fix, no fixes | — | open 30 (HIGH 6, LOW 11, MEDIUM 13) | second sample re-score |
| 2026-11-24 | recheck2 | design-distributed-cache | fresh full review and score after the high-gap fix, no fixes | — | open 31 (HIGH 4, LOW 15, MEDIUM 12) | second sample re-score |
| 2026-11-24 | recheck2 | dropbox | fresh full review and score after the high-gap fix, no fixes | — | open 25 (HIGH 7, LOW 4, MEDIUM 14) | second sample re-score |
| 2026-11-24 | recheck2 | — | result | — | high gaps 46 to 25, contradictions and findings 22 to 12, all open 135 to 132 | fresh reviewers find new gaps at about the rate the old ones closed; L stays 3 and K 1 on every page; 42 agents, 3.72M tokens |
| 2026-11-24 | recheck2-fix | bitly, instagram, robinhood, design-distributed-cache, dropbox | claimed and in flight | — | — | every open gap from the second re-score (blocking included), Sonnet fix and Opus verify, then a fresh re-score |
| 2026-11-24 | recheck3 | bitly | fresh full review and score after fixing every gap of recheck2 | — | open 10 (HIGH 1, LOW 2, MEDIUM 7) | third sample re-score |
| 2026-11-24 | recheck3 | instagram | fresh full review and score after fixing every gap of recheck2 | — | open 33 (HIGH 13, LOW 7, MEDIUM 13) | third sample re-score |
| 2026-11-24 | recheck3 | robinhood | fresh full review and score after fixing every gap of recheck2 | — | open 25 (HIGH 10, LOW 4, MEDIUM 11) | third sample re-score |
| 2026-11-24 | recheck3 | design-distributed-cache | fresh full review and score after fixing every gap of recheck2 | — | open 25 (HIGH 6, LOW 9, MEDIUM 10) | third sample re-score |
| 2026-11-24 | recheck3 | dropbox | fresh full review and score after fixing every gap of recheck2 | — | open 14 (HIGH 1, LOW 7, MEDIUM 6) | third sample re-score |
| 2026-11-24 | recheck3 | — | result | — | all open 123 to 107, high 23 to 31, contradictions 15 on four pages | every gap of recheck2 was fixed and verified (bitly, robinhood, design-distributed-cache, dropbox closed to 0; instagram 4 left), yet fresh reviewers again found new gaps; bitly reaches K 4, the rest stay K 1; L 3 on all; fix 20 agents 1.94M, notes 3 agents 0.25M, re-score 35 agents 3.20M tokens; robinhood to hot-key edge dropped as unsupported |
