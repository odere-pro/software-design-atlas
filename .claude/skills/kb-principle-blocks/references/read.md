# Read a principle page for faults

For an agent that did not write the page. It reads and reports; it edits nothing.

Read the page once from top to bottom: `node scripts/kb.mjs get <id>`. Judge three things.

- **Accuracy.** Each claim is true, and each block agrees with every other. Check who said the
  principle and when, that each move in `applying` does what it promises, the code line by line, the
  sums, the test in `overreach`, and each note in `relationships`.
- **Examples.** The source has its year. `wild` names one place where a tool enforces the principle and
  one published pushback, each dated, in at most 25 words. `examples` and `usecases` are invented on
  purpose, and may repeat other blocks.
- **English.** A reader whose first language is not English follows each sentence at the first read:
  no figure of speech, no term used before it is explained. A script counts sentence length.

Severity: **CRITICAL** a reader who follows the page does something wrong. **HIGH** two blocks
contradict each other, or a passage cannot be followed. **MEDIUM** true but vague, dated or left for
the reader to infer. **LOW** wording. A matter of taste is not a finding.

Give at most 12 findings, the worst first. Each has a key, the kind (accuracy, examples, English), the severity, the block, a
quote copied exactly (8 to 40 words), the problem in two sentences and a fix in 40 words.
