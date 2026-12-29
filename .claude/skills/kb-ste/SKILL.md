---
name: kb-ste
description: "Count long sentences and other mechanical English faults in a KB page or any .md file, line by line, by script: sentences over 35 words (KB profile: 25), contractions, Latin and undefined abbreviations. Use when asked which sentences are too long, or to check, audit or fix a file's English, and in fix pass 2. Not for said-twice pairs or tone."
---

# Mechanical English on a KB page

English (L) scores 3 on 392 of 393 reviewed pages, mostly from sentences over 35 words. The
review card counts them per block, but a writer needs the line of each one and a way to show
the count went down. This skill gives both, with a checker that code runs the same way every
time: `ste.mjs`, ported from the Simplified Technical English (ASD-STE100) checker of the
[agentic-dev-kit](https://github.com/odere-pro/agentic-dev-kit) house-rules plugin (MIT,
commit `13aa3c5`), set to this repo's rules.

| Kind | Rule | Default |
|---|---|---|
| `sentence-length` | More than 35 words, the rubric's L line; 20 in a numbered step | on |
| `contraction` | "doesn't", "it's" | on |
| `latin-abbreviation` | "e.g.", "i.e.", "etc.", "vs." | on |
| `undefined-abbreviation` | First use of an all-caps token with no "(…)" after it. Product names from `docs/data/products.json` and glossary terms count as known | on |
| `modal-verb` | "should", "may", "might", "would" | off: [tone.md](../../rules/tone.md#TONE-008) keeps one hedge |

The kit's "do not use" word lists are left out on purpose: they rename KB terms (consumer to
client, bus to message queue). [tone.md](../../rules/tone.md) owns the register, the
[vocabulary gate](../../../docs/data/glossary.json) owns banned words, and the card's
said-twice pairs own repeats. This checker owns only what code can count.

**On a KB page, add `--profile kb`.** The measure of English there is Simplified Technical
English at 25 words a sentence, 20 in a numbered step. All five kinds run. A `modal-verb` line
is printed for a person to decide and never fails the page. The summary line and each `--json`
row say whether the page passes and how many modals it has. An explicit `--limit` or `--kinds`
still wins. Without the profile, the table's defaults apply.

## Steps

1. **Audit.** Run the checker on one or more pages, by id or path, from the repo root. Never
   count words by eye or with a script of your own: the checker's count is the one the fix
   round records, and its sentence split is the rubric's. It skips front matter, headings,
   tables, fences, quotes and generated blocks, and changes no file. Exit 0 means no finding,
   1 findings, 2 misuse; under the profile, modals alone exit 0.

   ```bash
   node .claude/skills/kb-ste/ste.mjs circuit-breaker metastable-failure --profile kb
   node .claude/skills/kb-ste/ste.mjs circuit-breaker --profile kb --summary --json
   ```

   Each line reads `<path>:<line>: <rule> <kind> <detail>`; the line is the first line of the
   paragraph or list item. Outside the repo root, run ste.mjs from this skill's base
   directory, the folder shown when the skill loads, and pass the file's `.md` path.
2. **Fix, when the request or the fix workflow asks for it.** Edit only the sentences the
   checker names, through the `kb.mjs` writers where one exists, else with the Edit tool.
   Never write the page from a shell (`sed -i`, a Python or Node one-liner, a heredoc): a
   shell write skips the review that an Edit shows.
   Split a long sentence at its second idea; do not swap words one for one. Keep every number,
   product, backticked name, link and list item. A fact that leaves the page gets its ledger
   row, as the fix packet says.
3. **Run the checker again**, at most 3 passes. Stop at 0 findings (under the profile, at a pass), or when each finding left
   is a name or a quote that must stay as written. A table cell, a heading or a code span is
   never a finding, so never rewrite one to please the checker.
4. **Report before and after.** `--base HEAD` scans the committed version beside the working
   one and prints `<id>: <before> → <after> findings`. List each finding you left, with why.

## Done means

- The report names each page, its findings before and after, and each finding left with its
  reason.
- No number, product, backticked name or link left the page without a ledger row.
- An audit changed no file.
