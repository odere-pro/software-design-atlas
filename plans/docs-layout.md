# The docs layout of the site

**Bottom line:** Each page of the site gets the layout of the reference docs site. It has no top
bar. It has a left column with the navigation, a right column with the outline, and one document
flow between them. The reader can collapse each column and change its width. A bar in the left
column shows how much of the page the reader has read.

The reference is `https://odere-pro.github.io/acme-reference-check/`. Its source is
`~/Git/acme-reference-check/web`. The reference and the Atlas use version 1.0.0 of the kit.

## What the owner asked for

> every page in navigation must be just like live docs in acme-reference-check: two sidebars that
> can collapse and change width, one document flow and scroll read progress per page

> make sure you are using latest ui-component-kit and use proper components with proper
> configuration

## Who owns what

| Session | Folders |
|---|---|
| This one | `site/src/layouts/`, `site/src/components/SiteBar/`, `site/src/styles/shell.css` |
| `page-content` | `site/src/components/PageBody/`, `site/src/components/PageParts/`, `site/src/components/Hub/` |
| The main session | The move to kit 1.0.0, the home page, the Stack page, My marks, My progress, the footer |

## The frame of each page

| Part | Today | After this change |
|---|---|---|
| Top bar | A sticky bar with the areas, the search and the mode switch | None |
| Left column | The pages of the area | The name of the site, the search button, the areas, the pages of the area, the read-progress bar, the mode switch |
| Middle | The title, then the text | No change on a document. The home page gets the large title on the mesh |
| Right column | The outline, on a page of the knowledge base and on the Stack page | The outline, on each page that gives one. A short page gives none |
| Footer | The licences, under the frame | No change |

- A document page is the kit `DocLayout` with `sideControls`. The kit adds the button and the edge
  of each column. A page that gives `outline` also gets `rightWideOnly`.
- The home page is the landing area of the site. It is a kit `Frame` with a `PageTitle` in the
  slot `header`, and the `PageTitle` has `tallMesh`.
- The kit keeps the width and the collapsed state of each column in the local storage of the
  browser. The script `sideColumns.prePaint` in the `head` sets them before the first paint, so
  the state stays after a page change.
- The read-progress bar is the kit `ProgressBar` with a `template`. It follows the scroll of the
  window. Each page change is a full page load, so the bar starts at the scroll position of the
  new page. After Back, the browser puts the scroll position back, and the bar follows it.
- The `SearchDialog` is in the main slot with `omitButton`, as its facts tell for a page with a
  column that can collapse. A kit `Button` with `data-ui-search-open` opens it.

## What each column holds

| Page | Left column, after the name and the search button | Right column |
|---|---|---|
| A page of the knowledge base | The areas, then the pages of its area | The sections of the page. The kit marks the section in view |
| A hub | The areas, then the nested areas and the pages of its area | None until `HubPage.astro` gives `outline` |
| The home page | The areas | None. The page has 2 sections |
| The Stack page | The areas, then the pages of its area | The areas of patterns |
| My marks, My progress, Page not found | The areas | None. The page is short |

The facts of the `DocLayout` say about the right slot: "Leave it out when the document is short".

- "The areas" is one kit `AppNav`: the top areas, the Stack page, My progress and My marks. The
  name of the site above it is a plain link to the home page, as in the reference.
- "The pages of its area" is a second `AppNav`, with the name of the area above it.
- The read-progress bar and the mode switch stay at the bottom of the left column, also when the
  list of pages is long.
- The left column scrolls to the link of the open page when that link is out of view.

## What a phone shows

- Below 880 px, the kit draws the left column as one glass bar at the top, 1 row high.
- The bar holds the name of the site, the menu button of the areas, the search button and the
  mode switch. The search button shows only its icon there. The search button and the mode switch
  are in the slot `end` of the `AppNav`, which the kit shows only in this bar.
- Below 560 px, the name of the site shows as **Atlas**. The bar then fits at 320 px.
- The read-progress bar is a line at the bottom edge of the bar, with no visible text.
- The list of the pages of the area does not show. The reader goes up to the hub with the link
  "up" at the end of a page, or opens the area from the menu.
- Below 1266 px, the right column of a page that gives `outline` does not show. A kit `PartMenu`
  at the start of the text has the same links.

## The interface of `Document.astro`

Each page component gives its page to `site/src/layouts/Document.astro`. The props of today stay.

| Prop | Type | What it does |
|---|---|---|
| `facts` | `PageFacts` | No change |
| `kicker` | `string` | No change. It is the kicker of the `DocLayout` |
| `hidden`, `diagramStyles` | | No change |
| `outline` | `{ id: string; label: string }[]` | New. The layout draws the `Toc` in the right column and the `PartMenu` at the start of the text. A list with fewer than 2 entries draws nothing |
| `landing` | `string` | New. The opening sentence of a landing page. The layout then draws the `Frame` with the `PageTitle` and `tallMesh` |

- The slot `right` stays for a page that fills the right column itself. Such a page gets no
  `PartMenu`, and its right column goes under the text on a narrow screen.
- The Stack page gives `outline`. The home page gives `landing`.
- A page of the knowledge base gives `outline={tree.sections}` in place of its `Toc`. That change
  is in `KbPage.astro` and `HubPage.astro`, which the `page-content` session owns. Until then, a
  page of the knowledge base fills the slot `right`.

## Assumptions

Each row is a place where the sentence of the owner is open. The reference and the facts of the kit
decide.

| Question | Assumption | Why |
|---|---|---|
| Does the top bar stay? | No | The reference has no top bar |
| Where do the areas go? | To the left column, above the pages of the area | The left column is the one navigation of the reference |
| Which title does a document get? | The title of the `DocLayout`, with its kicker | The document pattern of the kit: "Don't add a Display title or a mesh to a document page" |
| Which page gets the mesh? | The home page only | The facts of the `PageTitle`: `tallMesh` is for the start page of a document site |
| Which pages get an outline? | Each page that gives its sections | The owner said "every page" |
| Is "My progress" a page of the navigation? | Yes, with My marks, after the areas | The main session added both links to the bar |
| Where is the search when the left column is collapsed? | The keys open it | The kit refuses a script that moves the `SearchDialog` |
| Does `/` open the search? | No | `slashKey` needs a setting that turns it off |

## What the kit cannot do

Each row is left out, and gets a row in the `TODO.md` of its folder.

| Need | Why it is left out |
|---|---|
| The mark of the section in view on a hub, the home page, the Stack page and the tool pages | The scrollspy needs a `Part` or a `Markdown`, and a `Part` writes a second title |
| A phone bar of 2 rows, with the pages of the area | The bar of the `Frame` is 1 row high |
| A path of links above the title of a document | `Breadcrumbs` go at the start of the content, and the `DocLayout` writes the title before it |
| A search button in the main column while the left column is collapsed | The reference moves the `SearchDialog` with a script, which the kit refuses |
| A quiet icon for the column buttons, as in the reference | The reference styles classes of the kit, which the `site-tokens` gate refuses |
| 1 search button and 1 mode switch for each width | The slot `end` of the `AppNav` shows only in the bar of a phone, so the left column has each control 2 times |

## Steps

1. Wait for the commit of the main session on `kit-migration` with kit 1.0.0, then merge it.
2. Add the `prePaint` script of the side columns to `site/src/layouts/Page.astro`, and let the
   `site-absence` gate accept it.
3. Change `site/src/layouts/Document.astro`: no top bar, `sideControls`, `rightWideOnly`, the 2
   columns, `outline` and `landing`.
4. Change `site/src/components/SiteBar/` from the top bar to the left column.
5. Put the layout rules in `site/src/styles/shell.css`, with `--ui-*` variables only, and import
   the file from `Page.astro`.
6. Change the tests beside each component and the flows in `tools/e2e/`.
7. Change the folder docs, `.claude/rules/component-authoring.md` and
   `docs/concepts/testing-the-site.md` where they describe the bar.
8. Run the gates, take the screenshots, and make one commit.

## Done when

- `make site-build`, `make site-e2e`, `make devkit-check` and `make site-kit-audit` pass.
- No page scrolls sideways at 320, 390, 768 and 1280 px, in the 2 modes.
- `tmp/docs-layout/` holds the screenshots of 4 pages: the home page, one pattern page, one hub
  and the Stack page. Each one is there in the 2 modes, at 1440 and 390 px.
- Each published address, each `#id` anchor and each retrieval file is the same as before.
