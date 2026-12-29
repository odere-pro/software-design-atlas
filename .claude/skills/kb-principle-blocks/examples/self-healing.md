# Real fixes: self-healing

The first test of the method, 2026-12-23. The page had 3 faults at MEDIUM or above; the fix is in
commits 93f1c63 (the page) and fe6e95b (the relation note).

## A step that can do harm (`applying`)

- **Fault:** one health check that reads the dependencies told the balancer to drain the instance
  and the supervisor to restart it. A restart does not repair a shared dependency, so a shared
  outage restarts every instance in a loop.
- **Before:** "one that exercises its own dependencies lets the balancer drain it and the supervisor
  replace it."
- **After:** "one that exercises its own dependencies lets the balancer drain it. Let the supervisor
  replace an instance only on a check of the instance itself, because a restart cannot repair a
  shared dependency."
- **Why it works:** the claim is narrowed, and the reader still learns what to do for the other half.

## An example that skips the page's own rule (`explain`)

- **Fault:** a call took 8 seconds and "timed out", and no timeout was set anywhere.
- **Change:** "Checkout sets a 1 s timeout and retries a timed-out lookup 3 times".
- **Other places:** the first `applying` item ("Set a timeout on each call first") and the first good
  example, which tells the same story.
- **Then:** the example was over 120 words, so words were cut in the same paragraph.

## A relation note that says the opposite (`relationships`)

- **Fault:** the note on the Sweeper edge said that missing work is found "on a clock, never by an
  alert". The `applying` block gives an age alert as the other route.
- **What went wrong first:** the writer left it, because the block is generated.
- **Change:** the record in `docs/data/relations.json`, then `make gen`.
