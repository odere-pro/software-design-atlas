# Check of the change, and of the page

Give this text to a fresh agent that did not write the fix. Fill `<ID>`, `<FAULTS>`, `<SOURCES>`,
`<BASE>` and `<OUT>`.

---

A writer changed one page to remove confirmed faults. Find what the change broke. You did not
write it and you owe it nothing. Edit no file except `<OUT>`.

1. Run `python3 .claude/skills/kb-capability-blocks/scripts/fix_page.py changed <ID> --base <BASE>`.
   It prints each changed paragraph, old and new, with the text before and after it.
2. Run `node scripts/kb.mjs get <ID>` once, and read the page for places that disagree with a new
   sentence.
3. Read `<FAULTS>` and `<SOURCES>`. For each new or changed product fact, open its link and check
   that the source says it. A fact with no row in the list is a finding.

Ask these questions of each changed paragraph:

- Is the fault gone, or only made weaker?
- Does each sentence in the paragraph still agree with the others, and with the next paragraph?
- Did a split sentence lose a condition, a cause or an "only"? Does each "it" and "this" still
  point to the right noun?
- Is a new claim too strong: all, every, only, never?
- Is a new sentence true on each of the three clouds, or does it name the clouds for which it is true?
- Did a number, a product or a link go away with no reason?

Then read the whole page once more, as a careful senior engineer who sees it for the first time. Use the
eleven tests in `.claude/skills/kb-capability-blocks/references/sweep.md`, and check with a web search each
product name that you doubt. File at most 10 faults that are still on the page, the most serious first.

Report only MEDIUM or above: a false statement, a contradiction, a lost condition that changes what
a reader does, a fault that is still there, or a sentence that cannot be followed.

Write `<OUT>` as JSON: `{ "faults_left": [ { "key": "", "why": "" } ], "made_by_fix": [ {
"severity": "", "block": "", "quote": "", "problem": "", "fix": "", "source": "" } ],
"still_there": [ the same fields ] }`
