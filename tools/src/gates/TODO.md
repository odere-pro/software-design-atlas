---
description: "Open items of the tools/src/gates folder."
tags: [todo, tools, gates]
timestamp: 2026-12-29T16:40:00Z
---

# TODO: gates

**Bottom line:** 2 open items. Remove an item when it is done.

| Item | Why it is open | Who decides |
|---|---|---|
| Give the suite gate fewer test workers when the driver runs it | The driver runs 8 gates at a time and Vitest starts one worker for each core less one. On 10 cores, tests that read all pages passed their time limit. The best number needs a measurement on a quiet machine. `JOBS=2 VITEST_MAX_WORKERS=4` is the setting until then. | The owner |
| Find why a page load of `check-site-axe` can stop for 120 s | It occurred two times, on two pages, while the test suite ran at the same time. The same build passes on a quiet machine. The cause is not known | The owner |
