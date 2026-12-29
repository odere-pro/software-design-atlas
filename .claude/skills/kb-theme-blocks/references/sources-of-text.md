# Where each line of a theme page lives, and how long it may be

The script [theme_page.py](../scripts/theme_page.py) prints this for one page with `map <id>`, sizes
included. With `where <id> "<words>"` it gives the file and the line or key of one passage.

| What you see | Edit it here | Limit |
|---|---|---|
| `description` | `docs/themes/<id>.md` | One paragraph, 80 words |
| The line under the title | `docs/themes/<id>.md` | One or two sentences, 25 words each |
| Frontmatter `description` | `docs/themes/<id>.md` | One clause. The search reads it: change a word only when it is false, and keep the other words |
| `explain`, the paragraph | the page | One paragraph, 60 to 180 words, no bold lead |
| `explain`, a cost | the page | 2 to 4 items; a bold lead; 25 words with the lead |
| `explain`, `**Example.**` | the page | 120 words |
| `tradespace`, `architecture`, `decide`, `siblings` | the page | No word limit. Do not let the page grow by more than 5% |
| The figure | the page, the `mermaid` fence | 9 nodes, a label on each edge, a caption that asks one question |
| `tour`, the paragraph of a step | `docs/data/learning-paths.json`, `notes["<route>"]["<id>"].tour` | Two to four sentences |
| `tour`, "Runs as" | **Not yours.** The member page owns it: its `wild` names and the capability rows | Report it |
| `relationships`, a note | `docs/data/relations.json`, `note_a` or `note_b`, the side of your page | 12 words |

A word count drops the target of a link and counts its text.

## Rules for the data files

- Change **only the entry under your own theme's id**. The same route holds one entry for each theme
  that walks it, and the other themes are not yours.
- `role` and `fluency` show on the member page. A fix of a theme leaves `fluency` as it is and reports a
  fault in it. Change `role` only when the fault is in it.
- `relations.json` holds a note for each side. Change your side. Change the other side only when it
  states the same false fact, and say so in the log.
- Run `make gen` after the edit. It must change only your theme page, and a member page only where
  you changed `role` or a relation note. `git status --short` shows it.

## A fault that starts on a member page

A tour step often repeats a claim of its member page. Fix the tour text, and **do not edit the member
page**: it is a page of another kind, with its own skill. List it in the log with the page id, the
quote and the fault.

## A fault in a "Runs as" line

The names come from the member page, so the line itself is not yours. Two cases:

- **The product ships the pattern, but not for this theme's question:** a regional load balancer under
  a step on routing between regions. Say in the tour text what the step needs ("this choice needs a
  router that sees all regions"). When each kind of product on the line has a real job in the step, give it
  that job. Do not write that some names fit and "the others" do something else: a reader then sees that
  most of the line does not fit. Read the step again after each change of the member page.
- **The product does not ship the pattern, was renamed or was retired.** Report it for the member page.
  Do not explain it away in the tour text.

Either way the line stays until the member page changes, and it can hold the page's score for examples
or tech at 3. Say so in the log.
