---
description: "Why the Makefile and its targets have their present form."
tags: [design, root]
timestamp: 2026-12-29T17:20:00Z
---

# The design of the Makefile

**Bottom line:** The Makefile names no gate and holds no logic of its own. It installs once for each lockfile, then calls a program in `tools/` or a workspace script.

## Help text

- `HELP_<target> := <text>` above a target is its help line. `make` prints each one. A Makefile has no comments, so a target with no `HELP_` line does not show.

## The install

- **The install stamp is inside `node_modules`.** A stamp beside `package.json` stays after `rm -rf node_modules`, and the next target then runs `tsx` from a missing folder.
- **The stamp and `TSX` come before the first rule.** `make` expands a prerequisite list when it reads the rule.
- **The targets run the `tsx` of the workspace, not `npx tsx`.** With no install, `npx` gets a copy for each gate.
- **The npm output of the install goes to stderr.** `make mcp` can start with an install, and its stdout carries the protocol messages.

## The gates and the generators

- **The driver reads its list from `docs/data/gates.json`.** A new row joins `make validate` with no change here. The `gates-sync` gate fails when a target stops calling the driver.
- **`make gen` runs the generators in the order that one reads the output of another.** The blocks of the pages come first: relationships, tours. The reference pages that read them come after. A second run changes nothing.
- **`products` needs the network**, so it is no gate. `make validate` and CI never run it.
- **`devkit-check`, `site-kit-audit` and `ste` need the plugins of the owner.** A CI runner has none, so they are no gate. `HOUSE_RULES` and `ASTRO_KIT` name a different checkout. Python must be 3.11 or newer.

## The site

- **`site-build` stops at the first red step.** The steps are lint, the unit tests, `npm run build` and the site gates. The npm `postbuild` script does the steps after Astro.
- **`make validate` runs no site gate.** A site gate needs a built site, which takes minutes.
- **`site-compile` holds the steps before the site gates.** CI runs it as one step.
- **The Chromium stamp records only that this checkout asked for the pinned revision.** Playwright keeps its browsers outside the repository. `site-clean` does not remove the stamp, so a rebuild downloads nothing.
- **`site-clean` deletes named folders that git ignores, never `site/`.** That folder also holds the sources.
- **`site-clean` deletes `site/.astro` too.** It holds the cache of the drawn diagrams, so the next build draws each diagram again.
- **`site-serve` skips the site gates.** It builds and serves, so a reader does not wait for the checks.
- **`site-e2e` reads the last build and does not build.** `site-e2e-repeat` runs each flow three times to find a flaky flow. It calls Playwright directly, so it does not check the allowances.
- **`verify` runs the build, the flows and the gates in that order.** Each step needs the one before it.
- **`site-shots` is no gate.** It takes pictures of the built site, and a person looks at them.

## The RAG targets

- **`STORE` and `EMBED` on the command line win.** `RAG_STORE` and `RAG_EMBED` are the defaults. `RAG_STORE_ARG` and `RAG_EMBED_ARG` hold this rule one time for all targets.
- **`RAG_EMBED` equals `DEFAULT_EMBED` in `tools/src/rag/embed.ts`.** A test holds the two equal. Its 8b model needs a machine with a graphics card: set `OLLAMA_HOST` to one.
- **`NIGHTLY_EMBED` is a smaller model.** The limit of the nightly run is 25 minutes, and the 8b model needs more on a CI runner. The nightly run makes the published store, so `rag-fetch` uses this model by default. A test holds the nightly workflow equal to it.
- **`RAG_STORE_OPT` gives `--store` only for a store that exists or that you name.** To open a missing SQLite file makes an empty one, and the servers then find it.
- **`SERVE_ENV` sets `ATLAS_RAG_STORE` when the file exists and the environment names no store.** It sets `ATLAS_RAG_EMBED` only for an `EMBED=` that you give. Without one, the server uses the embedder that the store records.
- **`rag` needs no built site.** It reads `docs/` only and replaces `site/dist/rag` whole.
- **`rag-probe` runs one query and one document.** It finds a missing model before a sync spends minutes.
- **`rag-eval`, `rag-golden` and `rag-bench` are measurements.** `rag-eval` fails only with floors.
- **`rag-bench` fails only with `BUDGETS`.** Time on a shared runner has noise, so no gate runs it.
- **Use the `holdout` half of `rag-golden` one time for each change.** Do not tune on it.

The embedders, the lanes and the strategies are in [the retrieval contract](docs/concepts/retrieval-contract.md).

## The servers

- **`http` stays on loopback unless `HOST` says a different address.** That address needs `ATLAS_HTTP_TOKEN`.
- **`mcp-dev` has its own port and starts again after a save.** A client that uses a URL then gets the new code with no restart. An edited page needs no restart in any server.
- **`mcp-inspect` gets a pinned Inspector with `npx`.** The Inspector is a tool for a person, so it is not in the lockfile and the install policy does not cover it.
- **`mcp-eval` spends tokens and needs a signed-in `claude`.** Run it by hand only.
