# Practiced

## Intent

A check per page, "I have used this in real work", and every count of how far the reader is: "R read, P practiced of M" and a bar, on a hub, a nested area's row, a theme's tour, a Start here track and the home page's Continue block.

## Purpose

A reader working through an area sees where they are without keeping a list of their own.

## Gotchas

The store key is `elevation-map-progress-v1`, the retired HTML site's, so a returning reader's marks survive; its values are `true` only, and unmarking deletes the key. Marking a page practiced marks it read too; unmarking leaves it read.

The count is of the toggles on the page, one per slug: a hub counts the pages it lists, never pages under a nested area it links.

A tour is a theme page's walk (`docs/data/learning-paths.json`, read through `src/lib/tours.ts`). Its page list is baked into the markup as `data-kb-practiced-tour="a b c"` and counted in the browser against the stored marks, so it counts pages that are not on the page and works from a folder; a theme page carries the count under its title (skip-marked chrome, from PageTitle), and the Continue block shows the last page opened and the five tours read furthest. The built block names a tour as text and `practiced.client.ts` makes it a link: the link gate holds every page to one hub, and the home page counts as one.

The words and the bar are `src/lib/progress.ts`'s, which leaves a line that already says its count untouched, so a status region is not read out again. A hub row's icons are `<use>` copies of the two symbols SectionHub draws, so the tick is shown through an inherited property (`--kb-tick`), never a selector that crosses into the copy.

## Tradeoffs

Per browser, like Favourites: private, and lost with the browser's storage.
