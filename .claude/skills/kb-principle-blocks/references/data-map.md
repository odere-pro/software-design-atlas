# Which file owns the text you see

| The page shows | The source | How to change it |
|---|---|---|
| The lead paragraph under the title (the page shows it, `kb.mjs get` does not) | the same file, above the first block | Edit the file; it often repeats a claim of `explain`, so change both |
| A block with prose | `docs/principles/<id>.md` | Edit the file |
| `explain`, `examples`, `usecases`, `wild` | the same file | Edit the file, or `kb.mjs explain`, `examples`, `usecases`, `wild` with the dump of `get --json` |
| `relationships` (between `relationships:start` and `:end`) | `docs/data/relations.json` | Edit one note, then `make gen` |
| The one-line essence and `solves` | the page's frontmatter | Never change `solves` in a fix. The essence is copied: `make gen` also changes `docs/data/prerequisites.json` and its page in `docs/reference/`, so commit them too |

## A relation note

One record joins two pages: `{ "a", "verb", "b", "note_a", "note_b" }`. `note_a` shows on page `a` and
`note_b` shows on page `b`.

1. Find the record: [page_check.py](../scripts/page_check.py) with `<id> --relations`
   prints each note that the page shows, with its field.
2. Change the note of your page's side only. Change the other side only when it states the same
   wrong fact; say so in the report, because the other page then changes too.
3. Edit with the Edit tool. Give the old note and one line next to it, so that the match is unique.
4. Run `make gen`. Then `git status --short docs` must list your page and `relations.json`, and the
   other page only if you changed its side. Files of another writer in the same tree are not yours:
   leave them.
5. A note may change for a fact, or to remove a figure of speech that a reader must decode.

A verb that is wrong (a `prevents-hazard` edge where the page only limits the hazard) is a job for
`kb.mjs unlink` and `kb.mjs link`. First try to make the note honest.
