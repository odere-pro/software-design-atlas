# The two batch workflows

Each workflow takes a list of page ids and returns a report. It does not run `make gen`, stage a file or open a pull request: you do that after it.

## kb-improve-batch.mjs

| Argument | Value | Default |
|---|---|---|
| `ids` | The page ids | Necessary |
| `label` | The area, kind or name for the branch and the pull request | None |
| `personas` | A part of the six reader roles in [personas.md](personas.md) | All six |
| `maxEdits` | The limit of edits for each page | 8 |
| `model` | The model of each agent | The model of the session |

It returns `{ label, pages: [{ id, reviews, kept, dropped, applied, skipped, validate, filesTouched }] }`.

The synthesizer waits for all reviewers of its page. The pages do not wait for each other.

## kb-examples-batch.mjs

| Argument | Value | Default |
|---|---|---|
| `ids` | The page ids, with no theme | Necessary |
| `label` | The band, kind or name for the branch and the pull request | None |
| `reviewer` | `practitioner` or `sceptic` | `practitioner` |
| `maxFindings` | The limit of findings for each page | 6 |
| `model` | The model of each agent | The model of the session |
| `redraft` | `false` keeps the blocks of the page and runs only the review and the fix | `true` |

It returns `{ label, reviewer, pages: [{ id, kind, written, sources, leftOut, findings, applied, skipped, validate, filesTouched }] }`.

## After a run

1. Run `make gen` and `make validate` one time.
2. Stage the files that `filesTouched` names.
3. Open one pull request.
