# Handover scripts

The checks the batch authoring run needs, as [HANDOVER.md](../../HANDOVER.md) describes them.
Run each from the repo root.

- `link-fix.mjs` — rewrites a broken relative page link by the page id in its target:
  `make gate G=check-repo-links 2>&1 | node plans/handover/link-fix.mjs "$PWD"`.
- `contamination.mjs` is superseded by the `kb-examples` gate, which runs in `make validate`
  and CI: `make gate G=check-kb-examples`.
- `waves.json` — the page ids per band the examples run used, for rerunning one band.
- `KICKOFF.md` — the prompt that starts the next session on this work, kept current with
  [HANDOVER.md](../../HANDOVER.md).
