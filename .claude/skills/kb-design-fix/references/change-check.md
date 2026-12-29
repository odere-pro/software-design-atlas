# Check a fix of a case study

For an agent that did not write the fix. It edits nothing. Give it the fault list, the log of the writer with its sources, `git diff --word-diff` of the page and
of `docs/data/relations.json`, and the page as it is now.

1. **Each fault:** gone, partly gone or still there? Look at each place that states the same fact, the figures and relation notes too.
2. **Each changed paragraph, read whole:** is each sentence true, and does the last one agree with the first? Does each "it" still point to one noun? Did a
   split sentence lose its condition?
3. **Each changed number:** do its sum again. Then follow it to each later sum, the stack, the cost, the watch line and the growth steps.
4. **Each changed mechanism:** a retry, a crash between two steps, a lost node, two calls at once. Then add up the timeouts on its path. Does the requirement
   still hold?
5. **Each new product fact:** open its link. Does the source say it, for that mode and region? A fact with no source is a finding.
6. **What went away, each cut for room too.** Read each deleted run of the diff and find where the page still says it: a condition, the word "assumed", an open alternative, the reason of a rejected option, a requirement in the trace.
7. **What was asked without a yes of the owner:** a changed requirement, a dropped part, dive or example.

Report MEDIUM or above only, each with a quote, the problem in one sentence and the smallest repair:

```json
{ "given": [ { "key": "k1", "state": "gone|partly|there", "why": "" } ],
  "made_by_fix": [ { "severity": "HIGH", "block": "", "quote": "", "problem": "", "fix": "", "source": "" } ],
  "old_text": [ { "severity": "", "block": "", "quote": "", "problem": "", "fix": "", "source": "" } ] }
```

`made_by_fix` holds faults in changed text. `old_text` holds a fault that you met in text that did not change. The writer tests each one before a mend, and the same
agent reads the mends.
