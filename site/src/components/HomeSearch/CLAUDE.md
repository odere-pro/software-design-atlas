# HomeSearch

## Intent

The home page's search prompt: one line, and one example name ("circuit breaker") that opens the search dialog already filled in.

## Purpose

A new reader sees what the box takes, a page name or a tag; the example shows it and answers it with one click.

## Gotchas

No script of its own. The button carries Search's `data-kb-search-open` plus `data-kb-search-prefill`, and `search.client.ts` opens the dialog with that text searched. The noscript rule in `Head.astro` hides it, since a click does nothing without the bundle; `tools/src/lib/site-noise.ts` holds the same line.

The example is a prop with a default, used by `src/content/docs/index.mdx`. Its wrapper's `id="search"` is the address the not-found page's search link opens. The page of that name should be the first result, which `home-search.render.test.ts` checks over the real pages.

## Tradeoffs

The example is hand-picked, not drawn from the data: a random page name would change between builds and make the home page unrepeatable.
