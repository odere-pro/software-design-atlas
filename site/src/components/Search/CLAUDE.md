# Search

## Intent

The search box: a header button (Ctrl K, ⌘ K or `/`) and a dialog listing every page that matches. A glossary definition the query names sits above the pages; up to three the query only begins to type ("gen" → "generalizes") sit after them.

## Purpose

A reader finds a page by its title or by a tag, from a folder with no server.

## Gotchas

Each row carries a kind badge, the last word of the page's categories when it is one of the seven kind words (`kindLabel`); the not-found page is never a result. The shortcut cap is decided once from the user agent (`shortcutLabel`). A button with `data-kb-search-prefill` opens the box already filled in (HomeSearch).

The rule lives in `tools/src/lib/site-search.ts`, never here: every query word must start a word of the page's title or of one of its tags, and the pages come title matches first. `tools/src/lib/search-relevance.test.ts` runs it over every real page. It has no synonyms, no stemming and no typo correction, and `kb.mjs find` does not share it.

The payload carries the tag labels the rule reads beside the tag ids; this module hands them to it from `window.kb` and does not own them.

The link is the option: each row is an `li` with `role="presentation"` and the `a` inside it carries `role="option"`, `aria-selected` and the id `aria-activedescendant` points at, so no control sits inside another. The active-row class stays on the `li`.

Rows are built from text nodes, never from a string of HTML; the payload is data.

Chips over the results narrow them to one kind (`drawKinds`). The filter runs before the 20-row cut, so a kind ranked low still shows its pages; ranking is untouched. A choice the next query cannot fill is dropped, and each opening starts from every kind.

The note is the live region, and it always shows the count: never give it `hidden`, which takes it out of the accessibility tree.

## Tradeoffs

Search is a way to reach a page by name, not a full-text index: only the title and the tags are searched. The payload also carries what a row shows (kind, description, categories) and the prerequisite edges, and no alias, `solves` phrase, heading or prose. A symptom in a reader's own words finds nothing; `kb.mjs find` answers those.

The payload loads the first time the box opens, never with the page, so a reader who never searches never downloads it; the first open shows a short loading note.
