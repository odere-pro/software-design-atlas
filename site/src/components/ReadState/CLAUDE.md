# ReadState

## Intent

The Read mark: a toggle in a page's controls row that presses itself at the end of the page, and a tick on every list that names a read page.

## Purpose

A reader sees which pages are behind them in the sidebar, in a tour and on a hub without marking anything by hand.

## Gotchas

A page is read when its pager (`data-kb-read-end`, NextSteps) is on screen and the page has been open 20 seconds (`DWELL`). The time is what tells reading from a jump to the bottom. Pressing the toggle settles it for the visit, so an unmarked page does not mark itself again.

`data-kb-nav-page` on the sidebar's links is written in `astro.config.mjs`, on page links only: four area ids are also page slugs, so a hub link's address cannot stand for a page.

The stores are `kb-read-v1` and `kb-last-v1` (`src/lib/store.ts`). `kb-last-v1` holds one page, the last opened, for the home page's Continue block.

Practiced implies read: pressing Practiced marks both, and `src/lib/progress.ts` counts a practiced page as read.

## Tradeoffs

Reaching the end is a guess at reading, not a proof. It costs the reader nothing when it is wrong, since one press corrects it; asking them to mark every page is what left the lists empty.
