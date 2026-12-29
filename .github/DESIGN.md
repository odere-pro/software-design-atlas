---
description: "The reasons behind the workflows: the order of the jobs, their permissions, the site address and the nightly recall run."
tags: [agents]
timestamp: 2026-12-29T21:30:00Z
---

# The design of the workflows

**Bottom line:** A workflow runs the same commands as `make`. It holds no rule of its own. A red step has a section in [the triage page](../docs/reference/triage.md).

## `validate.yml`: the gates

- **Each gate is one named step.** The step runs the `wired` command of its row in [gates.json](../docs/data/gates.json). The `gates-sync` gate compares the two in both directions.
- **One red gate never hides the next.** The `if:` of each step asks only if the setup succeeded, so one run gives each finding.
- **`id: setup` is on the last setup step.** Each gate step reads its outcome. Do not move the id.
- **The problem matcher** changes each finding line into a note on its file and line.
- **The `site` job is separate**, because it builds each page. The gates of the `validate` job do not wait for it.
- **The two jobs install Chromium.** A build of the site draws each diagram in it, and the test suite in the `validate` job builds a small site.
- **Each site gate reads `steps.build.outcome`**, so no gate judges a site that did not build.
- **`KB_REQUIRE_BROWSER` makes the two browser gates fail** when the runner has no Chromium. Without it, they skip.
- **The flows of the reader run last.** Playwright starts a server over `site/dist` on a loopback port.

## `pages.yml`: the published site

- **`make site-build` runs before the upload**, so a red build is never published. A manual run obeys the same rule.
- **`configure-pages` runs before the build**, because the build needs the address that it reports. It also makes the Pages site on the first run. `SITE_URL` carries the address, so a new name or domain needs no edit. With no `SITE_URL`, the build uses `PUBLIC_ROOT` in `tools/src/site/site-output.ts`.
- **The checkout has the full history.** The `dateModified` of a page is the last commit of its source, and a shallow clone has one commit.
- **Permissions are the smallest at the top.** A job adds only what it needs. The job that runs npm scripts has no OpenID Connect (OIDC) token, only `deploy` has it.
- **`smoke` waits for the fingerprint of this build** in the live `index.json`. It then checks the answers for machines and the retrieval corpus with `tools/src/site/site-smoke.ts`. It cannot undo a deploy.
- **The time limit of `smoke` is longer than its wait of 11 minutes.** GitHub Pages lets a content delivery network (CDN) keep the old copy for 10 minutes.

## `rag-nightly.yml`: the recall of each lane

- **It starts at 03:00 UTC each day.**
- **The nightly run measures the lanes that need an embedding model.** The `validate` workflow runs the keyword lane only.
- **A lane below its floor opens one issue**, or adds a comment to the open one. The store and the output of the eval stay as artifacts.
- **The eval runs as a program**, because `make rag-eval` passes no floors.
- **The nightly uses the small model, `NIGHTLY_EMBED`.** The `RAG_EMBED` of the repository needs a graphics card. A runner must embed in less than 25 minutes. `tools/src/rag/eval.test.ts` keeps the default of the form equal to the Makefile.
- **The embedder must be `ollama:<model>`.** The service is Ollama, and the name goes into a JSON body, so the first step checks its characters.
- **The first step gives the embedder name to the publish job**, so the two jobs use one pair of store and model. The floors have the key `hybrid@<embedder>`, or `hybrid`.
- **The model is pulled first**, because the service starts with none.
- **`shell: bash` is explicit on the eval step.** It adds `pipefail`, so the exit status of the eval survives the pipe to `tee`.
- **Only the publish job can write to a release.** It starts after the recall job passes and runs none of its steps. `tools/src/rag/publish.ts` checks the embedder and the fingerprint before the upload. With no release, it prints a notice.
- **The publish job has its own concurrency group.** A new run stops an old recall job, never an upload.

## `release.yml` and `docs-sweep.yml`

- **`release.yml` makes the release of a `v*` tag.** A second run leaves the release as it is. It uploads no file, because the nightly run attaches the store.
- **`docs-sweep.yml` only opens an issue**, at 06:00 UTC on the first day of each month. The runner has no model. A session runs [docs-sweep](../.claude/skills/docs-sweep/SKILL.md) and writes its result on that issue. An open issue gets a comment, not a copy.
