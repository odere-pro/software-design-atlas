# Compare two texts of one hazard page

`{{T1}}` and `{{T2}}` are two versions of one page that teaches a software hazard. Engineers build from it, so a wrong sentence is costly.
The order of the two is random. Nobody tells you which one is older, and you do not need to know: judge each text as it stands. Do not
guess at the order in your answer. Today is {{TODAY}}.

Read only the files that this brief names. Do not open the repository, its history or another copy of the page. Search the web for a
fact about a product, an incident or a paper, with words about that subject only. Edit nothing but your two answer files. Start no subagent.

## Part 1: the faults of each text

Read each text whole, once, before you compare them. Then list each fault at MEDIUM or above, in either text:

- a sentence that is false in a case that the page describes, or an absolute with a counter-case on the page;
- two places that disagree: explain, mitigation, the figure, the examples, the use cases, the relation notes;
- a move that fails, or causes another hazard, with no word about it; a cause with no move;
- a sum that does not add up, or an example that does not follow the page's own rule;
- a fact about a product, an incident or a paper that its source does not support;
- a sentence that a non-native engineer cannot follow in one reading, when it carries a rule, a test or a cause.

Severity: CRITICAL, a reader who follows the page does harm. HIGH, two places contradict each other, or a passage cannot be followed.
MEDIUM, true but vague where it decides something, or a needed condition is missing. LOW, wording. Do not list a LOW, and do not hunt
for nits: a matter of taste is not a fault.

For each fault, look for the same fault in the other text, also in other words. Put both names in `in` when both have it. This field
decides the result, so check it with a quote from each text.

Then make these checks by name on **each** text, on every move, rule and number. Give each fault that a check finds the name of that check.

{{CHECKS}}

Write part 1 to `{{PART1}}` before you open the next file:

```json
{ "findings": [ { "fid": "f1", "in": ["T1"], "severity": "MEDIUM", "check": "which-number", "element": "mitigation-p-2",
                  "quote": "<exact words from a text that has it>", "problem": "<one or two sentences>", "source": "" } ],
  "checks": { "<name>": { "T1": "none, or the fids", "T2": "none, or the fids", "looked_at": "<at most 25 words>" } } }
```

`check` is empty when no named check found the fault. `checks` has one entry for each name above, also when it found nothing.

## Part 2: the listed faults

Open `{{GIVEN}}` only now, and do not change part 1 after that. Its quotes can come from one of the two texts, which tells you
something about the order; that is why this part comes last. For each entry say, for each text, whether the **fault** is there. The
fault is what `problem` describes. It can stay when the quoted words are gone, and it can be gone when they stand.

Write `{{PART2}}`:

```json
{ "given": [ { "key": "r1", "T1": "absent|partly|present", "T2": "absent|partly|present", "note": "<the words that decide it, at most 30>" } ] }
```

Check both files with `jq`. Answer with one line: the number of findings in T1 only, in T2 only and in both.
