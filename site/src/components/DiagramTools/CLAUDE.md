# DiagramTools

## Intent

Zoom, fit and fullscreen for the diagram figure `tools/src/lib/site-markdown.ts` builds around each inline SVG.

## Purpose

A wide flowchart stays readable in a narrow column: the reader pans and zooms instead of squinting.

## Gotchas

The figure markup is built at build time by the rehype plugin; this folder owns only the behaviour and the paint. The buttons carry `data-kb-diagram-act` hooks; rename one in both places.

At every width the stage has a minimum width (`--kb-diagram-min`, set by the script from the drawing's viewBox so its labels come to 11px) and the canvas scrolls sideways inside its own frame. From 76rem up, `--kb-diagram-max` also narrows a tall drawing to 80% of the window's height, never below that minimum. The script sets no scale of its own: a scale other than 1 is the reader's. Fullscreen fits the drawing and drops both widths.

## Tradeoffs

The toolbar is hidden with no script, so the figure still frames the diagram when nothing runs.
