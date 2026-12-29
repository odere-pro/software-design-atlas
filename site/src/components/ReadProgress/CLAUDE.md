# ReadProgress

## Intent

A thin bar under the header that fills as the page scrolls to its end.

## Purpose

A long page (a case study runs to twenty screens) says how much of it is left without the reader looking for the scrollbar, which a phone hides.

## Gotchas

There is no script: a CSS scroll timeline fills the bar, inside `@supports`. A browser without one shows no bar at all, never an empty one.

It is not the Read mark. That one is ReadState's, and it needs time on the page as well as the end of it.

## Tradeoffs

No fallback for a browser without scroll timelines, against a scroll handler on every page for a line the scrollbar already draws.
