# Plan: make each page easy to read and to scan

**Bottom line:** The site draws each page as one flat column of text. This plan changes how the site draws 6 things and changes no page under `docs/`.

## Scope

- **Input:** the live site, as pictures and as measurements in a browser, at 1440, 390 and 320 px, in the dark and the light mode.
- **Pages:** `circuit-breaker` (pattern), `application-platforms` (comparison), `bitly` (design), `retry-storm` (hazard) and `patterns.html` (hub).
- **Kit:** the live site has 0.6.0. The plan reads the facts of 1.0.0.
- **User and job (assumed):** an engineer has a design problem and opens a page. They decide in 1 screen if the page applies. Then they read the part that they need.
- **Pictures before:** `tmp/page-content/before/` and `tmp/page-content/before/crops/`.

## Findings, the worst first

| # | Level | The fault | Number | Principle |
|---|---|---|---|---|
| 1 | Major | A good and a bad example look the same. Only the word **Good** or **Bad** in an `h3` tells them apart | 0 icons, 0 colours, 10 `h3` of the same look on the pattern page | HIE-04, COL-03 |
| 2 | Major | The answer to "does this apply to me" is far down. **When to use it** is section 6 of 14 | It starts at 4,863 px at 1440 px (5.4 screens) and at 6,525 px at 390 px (7.7 screens) | HIE-04, HIE-06 |
| 3 | Major | A wide table is squeezed. A cell has 2 to 4 words in a line, and the header row leaves the screen | 6 columns of 114 to 168 px in 873 px. The table is 2,323 px high. At 390 px the columns are 102 to 120 px and the table is 3,462 px high | TYP-01 |
| 4 | Major | Code has 1 colour and no language name. A long sketch takes more than 1 screen | The sketch of 38 lines is 1,092 px high at 1440 px and 2,080 px at 390 px. 464 TypeScript blocks in the corpus have no colour | HIE-04, USE-07 |
| 5 | Major | The options of a comparison are 5 paragraphs in 1 list. The eye finds no name | 85 to 123 words for each item, 156 to 261 px high, in a column of 672 px | HIE-06, CON-03 |
| 6 | Minor | **Favourite** and **Practiced** have no icon. The 2 buttons differ only by the fill | 0 icons. Height 34 px | USE-03 |
| 7 | Minor | The progress is 1 line of small muted text, and it shows only on a hub | "255 patterns. 0 read, 0 practiced of 255" at 13 px. 0 bars on the site. The 14 area cards show no count of read pages | USE-01 |
| 8 | Minor | The answer of **Check yourself** shows with its question | 3 answers are open on the pattern page | USE-07 |
| 9 | Minor | The right third of a wide screen is empty next to a squeezed diagram and table | Text column 672 px in a content column of 873 px. A diagram of 1,050 px scrolls in a box of 871 px | TYP-01 |

Not a fault: no page scrolls sideways at 320, 390 or 1440 px. The kit audit gives 0 findings with the facts of 0.6.0.

### Kit 1.0.0: uses that its facts call for

| Where | Today | Facts of 1.0.0 |
|---|---|---|
| `PageBody/Fence.astro`, diagram | A `div` of the site with `role="group"` and its own scroll box | `Figure` with `wide`, `openLabel` and `closeLabel` |
| `PageBody/Fence.astro`, code | `CopyButton` with no `language`. `page-tree.ts` sets the language to an empty text | `language` on the `CopyButton`. The class `language-<name>` on `code`. A `span` with `data-code` for a colour |
| `PageBody/PageBody.astro`, table | The `Table` of the `Markdown`, with no `stickyHead` | `stickyHead` for a table that is higher than the window |
| `PageParts/PageMarks.astro` | A `Button` with no icon | An icon of `@odere-pro/ui-components-kit-icons` in the default slot |
| `PageParts/Connections.astro` | A `List` with the words Previous and Next | `PartEnd`: the part before, the part after and the source |
| `Hub/HubPage.astro` | A `p` with a text count | `ProgressBar` with `value`, `max` and `text`. Its facts tell the script to change `value`, `aria-valuetext` and the visible text together |
| `PageBody/TODO.md` | 2 rows: the viewer of a diagram and the fold of a long code block | The `Figure` and the `Disclosure` answer the 2 rows |

## Limits that shape the plan

- **The `site-parity` gate compares each block word for word.** Its reader, `tools/src/site/page-record-read.ts`, counts each word in the body, but not the words of a `button`, a `caption`, an SVG or a visually hidden element. So a label of the site in the body breaks the build.
- **2 labels of kit 1.0.0 are such words:** the language name of a `CopyButton` and the `summary` of a `Disclosure`. The reader must skip the 2. This is the 1 change outside the 3 folders, with its test.
- **Each id keeps its element.** A list item is an `li`, a prose sketch is a `blockquote`, and a code block is a `figure` or a `div`. Each new part goes around these elements and does not replace them.
- **An `li` with a link above the body is read as a "Read first" link.** The summary at the top has no link in an `li`.
- **The kit `Callout` has an icon and a word, and no colour.** The colour of the line at its start comes from 1 rule of the site on the root element, with the tones `--ui-color-agent-done` and `--ui-color-agent-error`.
- **The wash tones of the kit do not go behind code.** A code string on a wash has a contrast of 3.96:1 to 4.25:1 in the light mode. So a good or a bad example gets no fill.
- **The facts of `Callout` call many notes on 1 page a mistake.** Only a good and a bad example become a note. The other groups stay an `h3`.
- **The icon set has no star, heart or bookmark.** The nearest icons are `pin16` and `checkmark16`.

## The work, by point

Each behaviour gets its test first (`house-rules:build-step`). The style rules go to the new file `site/src/styles/page-body.css`.

### 1. Good and bad examples

- The file `page-body.ts` writes a group that has a polarity as a marked quote.
- The file `page-tree.ts` turns the quote into a `callout` node. Its label is the heading of the group, and its icon follows the polarity.
- The kit `Markdown` draws the `Callout`.
- Icons: `check` for `good` and `error` for `bad`. Each other group stays an `h3`.
- The word is the heading of the record (**Good**, **Bad**), so the parity gate holds.
- 1 rule gives the line of a good and a bad `Callout` its tone. With no colour, the icon and the word still tell the 2 apart.
- Test: a render test finds 2 notes named Good and Bad with different icons, and each item id on its `li`.

### 2. The main idea first

- The page gets a summary under the lead, in `KbPage.astro`. It is 2 cards of the kit in a `CardGrid`. Their titles are the headings of the 2 groups of the `usage` block.
- A card has a `Badge` with a word (**Good fit**, **Poor fit**) and a `List` of the short names of the items. The name is the field `lead` of the record. The summary has 1 link to the section, outside each list item.
- A page with no such groups gets no summary.
- A code block of more than 30 lines folds behind a `Disclosure`. 142 of the 564 code blocks are that long. Its label gives the count of lines and the language. The caption stays in view under it. A link to a folded block opens the block.
- The answer of **Check yourself** stays open. Its fold is a follow-up, not a part of this change.
- 13,565 list items start with a bold name and a dash. Such a name gets a class when each item of its list has that form and the items are long. Then 1 rule puts the name on its own line above the text. The limit is a mean of 120 characters for each item.
- Tests: the render test of `KbPage` for the summary, a unit test for the line limit, a client test for the open-on-link script.

### 3. Icons for the marks

- The button **Favourite** gets the icon `pin16` and the button **Practiced** gets the icon `checkmark16`, in `PageMarks.astro`.
- The attribute `aria-pressed` stays, and the kit gives a pressed Button the ink fill.
- The read mark of a row of a hub becomes a `Badge`: **Read**, or **Practiced** with the tone `pass`.
- `TODO.md` gets a row for a star or a bookmark icon in the kit.

### 4. Progress as numbers

- A new file `lib/counts-bar.ts` has `countText`: "45 / 300 read".
- Its function `drawCounts` fills each `ProgressBar` that has a list of pages: `value`, `aria-valuetext`, the visible text and the detail "12 practiced".
- The hub shows 1 `ProgressBar` for the area, 1 in each card of a nested area, and 1 count for each group.
- A page of a tour shows a `ProgressBar` for the tour.
- The attribute `data-tally` and `tallyText` stay as they are, because the pages **My progress** and **My marks** of the main session use them.

### 5. Code colours

- The code block gets `language` on its `CopyButton` and the class `language-<name>` on `code`, in `Fence.astro`.
- A new file `highlight.ts` reads the code with Shiki at build time and writes a `span` with `data-code` for each coloured word. The 4 kinds are those of the kit: `option`, `name`, `string` and `comment`.
- Why Shiki: Astro already installs it, and it knows the 11 languages of the corpus. It runs in the build and adds no script and no style to the page.
- Shiki stops a line after 500 ms and leaves the rest with no colour. On a busy machine 2 builds then differ. The call sets `tokenizeTimeLimit` to 0, which turns the limit off.
- An operator and the name of a constant get no colour. A number and a fixed value such as `null` get the colour of a string.
- The reason goes into `PageBody/AGENTS.md` and `site/AGENTS.md`.
- Test 1: the text of the code is the same before and after.
- Test 2: a keyword, a string and a comment each get their kind.
- Test 3: each of the 4 colours has a contrast of 4.5:1 or more on the page colour, in the 2 modes. The test computes it from `theme.json` of the kit.

### 6. Kit 1.0.0 as its facts say

- Diagram: `Figure` with `openLabel` and `closeLabel`. The scroll box of the site stays, because `wide` makes a small diagram too large.
- Table: a `table` part for the `Markdown` that sets `stickyHead` on a table of 4 columns or fewer. The facts call `stickyHead` on a table that is wider than its box a mistake.
- A table with 5 columns or more gets a least width of 11 rem for each text cell. Its first column stays in view while it scrolls sideways.
- Where next: `PartEnd` for the page before and the page after, in `Connections.astro`.
- Each other component of the 3 folders: read its facts page, and correct each use that the page calls a mistake.

## Not in this plan

- The frame, the bars, the side columns, the read-progress bar and the breadcrumbs. The session `docs-layout` owns them.
- The home page and the pages **My progress** and **My marks**. The main session owns them.
- Any page under `docs/`.

## Checks at the end

1. `make site-build`, `make site-e2e`, `make devkit-check` and `make site-kit-audit`.
2. Compare the files for machines of the build before and after. They are `llms.txt`, the search index, the JSON records, the Markdown files and the RAG files. They must be the same.
3. No page scrolls sideways at 320, 390, 768 and 1280 px, in the 2 modes.
4. Pictures after, in `tmp/page-content/after/`.

## Open questions for the owner

- The fold limit of 30 lines for code is a choice. A lower limit folds more.
- The header row of a table with 5 columns or more does not stay in view. The kit has no fixed header for a table that scrolls sideways.
- `pin16` for **Favourite** is the nearest icon of the kit. A star needs a new icon in the kit.
