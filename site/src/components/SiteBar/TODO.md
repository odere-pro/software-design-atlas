---
description: "Open items of the SiteBar folder."
tags: [todo, site, SiteBar]
timestamp: 2026-12-29T17:45:00Z
---

# TODO: SiteBar

**Bottom line:** 9 open items. Remove an item when it is done.

| Item | Why it is open | Who decides |
|---|---|---|
| Take the link of the name from the kit | `AppNav` has no address for `appName`, and the kit has no part for the name of a site | The owner of the kit |
| A choice for the mode of the system | `ModeSwitch` has dark and light only | The owner of the kit |
| The pages of the area in the bar of a phone | The bar of the kit has 1 row, and a second `AppNav` adds a second menu button | The owner of the kit |
| A search button while the left column is collapsed | The kit has no place for a control outside the column. Only the keys open the search then | The owner of the kit |
| 1 search button and 1 mode switch for each width | The slot `end` of `AppNav` shows only in the bar of a phone, so the column has each control 2 times | The owner of the kit |
| The mark of the section in view on a hub, the home page and the Stack page | The outline of the kit marks a section only in a `Part` or a `Markdown` | The owner of the kit |
| A search for a reader with no script | The site has no search page for `searchPage` of `SearchDialog`. The search buttons do not show with no script | The owner of the site |
| The read progress is exact after Back | `ProgressBar` reads the height of the page at a scroll and at a resize. After Back, the page grows after that, and the bar is up to 2 points off until the next scroll | The owner of the kit |
| Links in the chain of areas above the title | `DocLayout` takes the kicker as text, and its content starts after the title, so `Breadcrumbs` do not fit there | The owner of the kit |
