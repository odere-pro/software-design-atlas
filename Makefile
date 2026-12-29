# Software Design Atlas — a knowledge base of design patterns, written as markdown under docs/
# with its single-source data files in docs/data/, checked by the gates in tools/ and built
# into a static site under site/dist/ by the Astro workspace in site/.
.DEFAULT_GOAL := help

# The stamp lives inside node_modules on purpose: a stamp beside package.json survives
# `rm -rf node_modules`, and the next target would then run tsx out of a directory that is
# no longer there. One `npm ci` per lockfile change, not one per invocation. Defined before
# any rule names it, because make expands a prerequisite list as it reads the rule.
NODE_STAMP := node_modules/.kb-install-stamp

# The workspace tsx, not `npx tsx`: npx would fetch a copy per gate whenever the install is
# cold. Workspace hoisting puts every bin here at the root.
TSX := node_modules/.bin/tsx

# The RAG targets' defaults: the sqlite store make rag-ready fills and make rag-fetch downloads,
# and the repository's embedder, DEFAULT_EMBED in tools/src/rag/embed.ts (embed.test.ts holds the
# two equal), which every rag target but rag-fetch takes and whose floors are the
# hybrid@ollama:qwen3-embedding:8b key of docs/data/rag-floors.json. Its 8b model wants a GPU
# box: run Ollama there and point OLLAMA_HOST at it. Override either on the command line.
RAG_STORE ?= sqlite:tmp/rag.sqlite
RAG_EMBED ?= ollama:qwen3-embedding:8b

# The nightly's embedder: the one .github/workflows/rag-nightly.yml syncs, judges and publishes
# with (a scheduled run reads this line, and eval.test.ts holds the dispatch default equal to it),
# since a CI runner cannot embed the corpus with RAG_EMBED's 8b model within the nightly's
# 25-minute rule. Its floors are plain hybrid's. It is make rag-fetch's default EMBED, because the
# published asset is the nightly's.
NIGHTLY_EMBED ?= ollama:nomic-embed-text

# What every rag target reads: STORE and EMBED on the command line override RAG_STORE and
# RAG_EMBED, which are the defaults. Defined once so no target spells the rule its own way.
RAG_STORE_ARG = $(or $(STORE),$(RAG_STORE))
RAG_EMBED_ARG = $(or $(EMBED),$(RAG_EMBED))

# The store flag for a target that opens the store only when asked or when it already exists:
# opening a missing sqlite file would create an empty one that the serving targets then detect.
RAG_STORE_OPT = $(if $(or $(STORE),$(wildcard $(patsubst sqlite:%,%,$(RAG_STORE)))),--store $(RAG_STORE_ARG))

# The serving targets' store autodetect: when the sqlite file behind RAG_STORE exists and the
# environment names no store, ATLAS_RAG_STORE is set to RAG_STORE. ATLAS_RAG_EMBED is set only
# when EMBED= names an embedder and the environment names none: left unset, the lane
# (tools/src/rag/lane.ts) takes the embedder the store records, so a store make rag-fetch
# downloaded, made with NIGHTLY_EMBED, serves with that embedder rather than failing on RAG_EMBED.
define SERVE_ENV
if [ -f $(patsubst sqlite:%,%,$(RAG_STORE)) ]; then \
	: "$${ATLAS_RAG_STORE:=$(RAG_STORE)}"; \
	export ATLAS_RAG_STORE; \
fi$(if $(EMBED),; : "$${ATLAS_RAG_EMBED:=$(EMBED)}"; export ATLAS_RAG_EMBED)
endef

.PHONY: help check gen kb install tools-test validate validate-changed fix gate gates map glossary synonyms tools-reference products \
        prerequisites taxonomy relations tours site-deps site-build site-compile site-test \
        site-clean site-rebuild site-dev site-open site-shots site-e2e site-e2e-repeat verify rag rag-sync rag-fetch rag-publish rag-eval rag-golden rag-bench rag-probe rag-ready mcp mcp-dev mcp-inspect mcp-eval http \
        devkit-check site-kit-audit ste

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

kb: ## Read the KB without burning context — make kb ARGS='find slow dependency'
	@node scripts/kb.mjs $(ARGS)

# Every generator that writes committed text, unflagged, in the order one reads another's
# output: the relationships, tour and fluency blocks first (spliced into the pages), then the
# prerequisite graph (read from relations.json and the pages' titles), the docs map, the tag,
# glossary and search-synonym references, the tools reference (whose examples run on all three
# surfaces over the record fixture), and the gate reference. A second run changes nothing; each one's
# `--check` is its freshness gate in `make validate`.
gen: $(NODE_STAMP) ## Regenerate every generated block and reference page from docs/ and docs/data/
	@$(TSX) tools/src/gen/gen-relations.ts
	@$(TSX) tools/src/gen/gen-tours.ts
	@$(TSX) tools/src/gen/gen-prerequisites.ts
	@$(TSX) tools/src/gen/gen-map.ts
	@$(TSX) tools/src/gen/gen-taxonomy.ts
	@$(TSX) tools/src/gen/gen-vocabulary.ts
	@$(TSX) tools/src/gen/gen-search-synonyms.ts
	@$(TSX) tools/src/gen/gen-tools-reference.ts
	@$(TSX) tools/src/gen/gen-gates.ts

check: validate ## Another name for make validate

# ---- tools/ workspace: the gates, the generators and the driver ---------------------------
# NODE_STAMP and TSX are defined at the top of this file.
$(NODE_STAMP): package-lock.json package.json tools/package.json site/package.json
	@npm ci --ignore-scripts 1>&2
	@touch $(NODE_STAMP)

install: $(NODE_STAMP) ## Install the tools/ workspace (once per package-lock.json change)

tools-test: $(NODE_STAMP) ## Run the tools/ vitest suite with coverage; one file: T=gate
	@cd tools && if [ -n "$$T" ]; then npx vitest run "$$T"; else npx vitest run --coverage --passWithNoTests; fi

# The collecting driver (tools/src/run-gates.ts). It takes its gate list from
# docs/data/gates.json — each row's `local_command`, owned by its `local_target` — runs the
# gates concurrently, replays every failure in registry order and exits once. Nothing in this
# file names a gate: a row added to the registry joins `validate` with no edit here, and
# check-gates-sync fails if a target below stops calling the driver.
DRIVER := $(TSX) tools/src/run-gates.ts

validate: $(NODE_STAMP) ## Every registered gate in one pass, every finding reported (FAILFAST=1 stops at the first)
	@$(DRIVER)

validate-changed: $(NODE_STAMP) ## Only the gates that scan what this branch changed since its merge-base with main
	@$(DRIVER) --changed

fix: $(NODE_STAMP) ## Apply the deterministic repairs the fixable gates already know
	@$(DRIVER) --fix

gate: $(NODE_STAMP) ## Run one gate or generator alone — make gate G=check-json [ARGS=--check] (a program under tools/src/gates, gen or rag, or a gate id from docs/data/gates.json)
	@[ -n "$$G" ] || { echo 'usage: make gate G=<program under tools/src/gates, gen or rag, or a registered gate id> [ARGS=...]' >&2; exit 2; }; \
	f=""; \
	for d in gates gen rag; do [ -f "tools/src/$$d/$$G.ts" ] && f="tools/src/$$d/$$G.ts"; done; \
	if [ -n "$$f" ]; then $(TSX) "$$f" $$ARGS; else \
	cmd=$$(node -e 'const g = require("./docs/data/gates.json").gates.find((x) => x.id === process.argv[1]); if (g && g.local_command) console.log(g.local_command);' "$$G"); \
	[ -n "$$cmd" ] || { echo "no such gate: $$G (no program under tools/src/gates, gen or rag, and no registered gate of that id)" >&2; exit 2; }; \
	sh -c "$$cmd $$ARGS"; fi

gates: $(NODE_STAMP) ## Regenerate docs/reference/gates.md and the triage page's blocks from docs/data/gates.json
	@$(TSX) tools/src/gen/gen-gates.ts

map: $(NODE_STAMP) ## Regenerate the page table in docs/README.md, the docs map, from docs/data/site-structure.json
	@$(TSX) tools/src/gen/gen-map.ts

glossary: $(NODE_STAMP) ## Regenerate docs/reference/glossary.md from docs/data/glossary.json
	@$(TSX) tools/src/gen/gen-vocabulary.ts

synonyms: $(NODE_STAMP) ## Regenerate docs/reference/search-synonyms.md from docs/data/search-synonyms.json
	@$(TSX) tools/src/gen/gen-search-synonyms.ts

tools-reference: $(NODE_STAMP) ## Regenerate docs/reference/tools.md from the operation table, running every example on the CLI, MCP and HTTP
	@$(TSX) tools/src/gen/gen-tools-reference.ts

# The product registry's online half, by hand: it needs the network, so it is no gate and never
# runs in make validate or CI (tools/src/gates/check-products.ts says why).
products: $(NODE_STAMP) ## Fetch every vendor URL in docs/data/products.json and name each that no longer answers
	@$(TSX) tools/src/gates/check-products.ts --online

prerequisites: $(NODE_STAMP) ## Regenerate docs/data/prerequisites.json and its reference page from docs/data/relations.json
	@$(TSX) tools/src/gen/gen-prerequisites.ts

taxonomy: $(NODE_STAMP) ## Regenerate docs/reference/tags.md from docs/data/tags.json
	@$(TSX) tools/src/gen/gen-taxonomy.ts

relations: $(NODE_STAMP) ## Splice every page's relationships block from docs/data/relations.json
	@$(TSX) tools/src/gen/gen-relations.ts

tours: $(NODE_STAMP) ## Splice the theme tours and member fluency blocks from docs/data/learning-paths.json
	@$(TSX) tools/src/gen/gen-tours.ts

# The owner's plugin checks, read from the two marketplaces on this machine. They are no gate and
# never run in make validate or CI, because a runner has no plugin. Point HOUSE_RULES or ASTRO_KIT
# at another checkout to use it. The Python must be 3.11 or newer.
HOUSE_RULES ?= $(HOME)/Git/agentic-dev-kit/plugins/house-rules
ASTRO_KIT ?= $(HOME)/.claude/plugins/marketplaces/ui-components-marketplace/plugins/astro-kit

devkit-check: ## Check the context docs with the house-rules plugin: structure, front matter, context layers
	@[ -d "$(HOUSE_RULES)/src" ] || { echo "no house-rules plugin at $(HOUSE_RULES): set HOUSE_RULES" >&2; exit 2; }
	@PYTHONPATH="$(HOUSE_RULES)/src" python3 -m devkit_context check

site-kit-audit: ## Check the site against the component kit with the astro-kit plugin: facts, then audit
	@[ -d "$(ASTRO_KIT)/src" ] || { echo "no astro-kit plugin at $(ASTRO_KIT): set ASTRO_KIT" >&2; exit 2; }
	@facts=0; PYTHONPATH="$(ASTRO_KIT)/src" python3 -m ui_astro.facts --root site || facts=$$?; \
	PYTHONPATH="$(ASTRO_KIT)/src" python3 -m ui_astro.audit --root site && exit $$facts

ste: ## Check one file for Simplified Technical English with the house-rules plugin: make ste FILE=site/AGENTS.md
	@[ -n "$(FILE)" ] || { echo 'usage: make ste FILE=<markdown or source file>' >&2; exit 2; }
	@[ -d "$(HOUSE_RULES)/src" ] || { echo "no house-rules plugin at $(HOUSE_RULES): set HOUSE_RULES" >&2; exit 2; }
	@PYTHONPATH="$(HOUSE_RULES)/src" python3 -m devkit_lints.ste_check "$(FILE)"

# ---- site/ workspace: Astro + Starlight, built from docs/ into site/dist/ -----------------
# The build command (spec kb.site.build-command): lint over the whole workspace, the unit
# tests with coverage, then `npm run build`, whose npm pre and post scripts run the rest —
# prebuild mirrors docs/ and writes the hubs (tools/src/site/), then bundles the client;
# build type-checks and runs Astro; postbuild makes the pages portable, writes the manifest
# and the search payload, then formats every page (tools/src/site/site-format.ts) and writes
# the RAG corpus (tools/src/site/site-rag.ts) and the hub folders' stubs
# (tools/src/site/site-folder-stubs.ts) — and last the site gates, through the driver.
# Each step stops the command. `make validate` never runs a site gate: they need a built site,
# which is minutes of work for a change that touches no page (build-command-C6).
#
# Diagrams are drawn at build time in headless Chromium (rehype-mermaid). Playwright keeps
# its browsers outside the repository, so the stamp records only that this checkout asked
# for the revision its lockfile pins; `site-clean` never removes it, and a rebuild
# downloads nothing (build-command-C5).
CHROMIUM_STAMP := node_modules/.kb-chromium-stamp

$(CHROMIUM_STAMP): $(NODE_STAMP) package-lock.json
	@node_modules/.bin/playwright install chromium
	@touch $(CHROMIUM_STAMP)

site-deps: $(CHROMIUM_STAMP) ## Install the headless Chromium the site build draws its diagrams in (once per lockfile)

site-build: site-compile ## Build the site: lint, unit tests, generators, typecheck and Astro, post-build passes, then the site gates
	@$(DRIVER) --target site-build

# The build command's first steps alone, which CI runs as one step before its site-gate
# steps (.github/workflows/validate.yml, job `site`).
site-compile: $(CHROMIUM_STAMP) ## Lint, unit tests, then `npm run build` in site/ — the build without its gates
	@cd site && npm run lint
	@cd site && npm run test -- --coverage
	@cd site && npm run build

site-test: $(NODE_STAMP) ## The site workspace's vitest suite with coverage; one file: T=routes; more vitest flags: ARGS=…
	@cd site && if [ -n "$$T" ]; then npx vitest run "$$T"; else npx vitest run --coverage $$ARGS; fi

# What the build writes, deleted by the rules that define it: every path below is
# ignored, so `git clean -X` and .gitignore cannot disagree about what is output. Named
# folders only, never a bare site/, which would take the workspace's own sources with it.
# site/node_modules/.astro is Astro's render cache, not a dependency: it keeps each page's
# rendered HTML keyed on the page's source, so a changed remark or rehype plugin rebuilds
# nothing until it goes (build-command-C10). Every installed package stays.
site-clean: ## Delete the built site, Astro's caches, the bundle and every generated page (keeps installed packages)
	@git clean -Xdfq -- site/dist site/.astro site/node_modules/.astro site/public site/src/content/docs site/coverage

site-rebuild: ## site-clean, then the whole build from nothing
	@$(MAKE) --no-print-directory site-clean
	@$(MAKE) --no-print-directory site-build

site-dev: $(CHROMIUM_STAMP) ## Serve the site with live reload (astro dev: pre-build only, never the post-build passes)
	@cd site && npm run dev

site-open: ## Open the built site from disk, the way a reader without a server does
	@[ -f site/dist/index.html ] || { echo "run 'make site-build' first" >&2; exit 1; }
	@open site/dist/index.html 2>/dev/null || xdg-open site/dist/index.html

# The RAG corpus (tools/src/site/site-rag.ts, a post-build pass), written on its own:
# it reads docs/ and docs/data/ alone, so it needs no built site and takes seconds, not the
# minutes of a build. Every run replaces site/dist/rag whole, and a second changes no byte.
rag: $(NODE_STAMP) ## Write the RAG corpus, one markdown document per block of every KB page, under site/dist/rag
	@$(TSX) tools/src/site/site-rag.ts

# The sync reads site/dist/rag (make rag writes it), embeds only the documents whose sha256
# the store has not seen, and removes the gone ones; a rerun over an unchanged corpus writes
# nothing. STORE names the adapter and its location (file:<path> or sqlite:<path>); EMBED names
# the embedder, all in tools/src/rag/embed.ts: hash (a deterministic bag of words with no
# network; the sync, eval and bench programs default to it when run directly, every target here
# but rag-fetch defaults to RAG_EMBED), ollama:<model> (a local Ollama server at OLLAMA_HOST or localhost:11434), or
# openai-compatible:<model> (any OpenAI-shaped /embeddings server, such as llama.cpp's
# llama-server or LM Studio, at ATLAS_EMBED_URL, default http://localhost:11434/v1, with an
# optional bearer ATLAS_EMBED_KEY). The eval measures recall
# on docs/data/search-oracle.json for three lanes, keyword (kb.mjs find), vector (the store) and
# hybrid (the two combined, tools/src/rag/hybrid.ts), LANE naming one. STRATEGY picks how the
# hybrid lane combines them (rrf, weighted, keyword-first, confidence-gated, the default), and K,
# WEIGHT, THRESHOLD and SLOT (confidence-gated's case-study rank, 0 for none) move a strategy's
# measured setting. Without floors it never fails the build: it is a measurement. The rag-eval
# gate in make validate runs it with --floors docs/data/rag-floors.json on the keyword lane, and
# a count below a floor is a finding.
rag-sync: $(NODE_STAMP) ## Sync site/dist/rag into a vector store — make rag-sync [STORE=file:tmp/rag.json] [EMBED=hash|ollama:<model>|openai-compatible:<model>] (defaults RAG_STORE, RAG_EMBED)
	@$(TSX) tools/src/rag/sync.ts --store $(RAG_STORE_ARG) --embed $(RAG_EMBED_ARG)

rag-fetch: $(NODE_STAMP) ## Download the nightly's published store for the live corpus — make rag-fetch [STORE=sqlite:tmp/rag.sqlite] [EMBED=ollama:<model>] (defaults RAG_STORE, NIGHTLY_EMBED: the asset is the nightly's)
	@mkdir -p tmp
	@$(TSX) tools/src/rag/fetch.ts --store $(RAG_STORE_ARG) --embed $(or $(EMBED),$(NIGHTLY_EMBED))

rag-publish: $(NODE_STAMP) ## Name a synced store as the nightly publishes it, with its .sha256 — make rag-publish STORE=sqlite:tmp/rag.sqlite OUT=tmp/publish [EMBED=ollama:<model>] [RAG=site/dist/rag] (STORE, EMBED default to RAG_STORE, RAG_EMBED; the nightly passes its NIGHTLY_EMBED)
	@$(TSX) tools/src/rag/publish.ts --store $(RAG_STORE_ARG) --out $(OUT) --embed $(RAG_EMBED_ARG) $(if $(RAG),--rag $(RAG))

# One query and one document through the embedder, so a missing model or a stopped server is
# one clear finding before a sync spends minutes reaching it.
rag-probe: $(NODE_STAMP) ## Check the embedder answers — make rag-probe [EMBED=ollama:<model>|openai-compatible:<model>] (default RAG_EMBED)
	@$(TSX) tools/src/rag/probe.ts --embed $(RAG_EMBED_ARG)

rag-eval: $(NODE_STAMP) ## Measure keyword, vector and hybrid recall on the search oracle — make rag-eval [STORE=file:tmp/rag.json] [EMBED=hash|ollama:<model>] (defaults RAG_STORE, RAG_EMBED) [LANE=keyword|vector|hybrid] [STRATEGY=rrf|weighted|keyword-first|confidence-gated] [K=] [WEIGHT=] [THRESHOLD=] [SLOT=] [RERANK=ollama:<model>]
	@$(TSX) tools/src/rag/eval.ts $(RAG_STORE_OPT) --embed $(RAG_EMBED_ARG) $(if $(LANE),--lane $(LANE)) $(if $(STRATEGY),--strategy $(STRATEGY)) $(if $(K),--k $(K)) $(if $(WEIGHT),--weight $(WEIGHT)) $(if $(THRESHOLD),--threshold $(THRESHOLD)) $(if $(SLOT),--slot $(SLOT)) $(if $(RERANK),--rerank $(RERANK))

# The golden eval ranks the golden set, docs/data/search-golden.json, on each lane and prints
# hit@1, hit@3, hit@10, MRR and nDCG per lane (tools/src/rag/golden.ts). SPLIT picks the half:
# tune, the default, or holdout, which is measured once per change and never tuned on. OUT saves
# the run and AGAINST compares this run with a saved one, case by case. It is a measurement and
# never fails the build.
rag-golden: $(NODE_STAMP) ## Measure hit@k, MRR and nDCG per lane on the golden set — make rag-golden [STORE=…] [EMBED=…] (defaults RAG_STORE, RAG_EMBED) [LANE=keyword|vector|hybrid] [SPLIT=tune|holdout|all] [ORACLE=1] [OUT=tmp/golden.json] [AGAINST=tmp/golden-before.json] [STRATEGY=] [K=] [WEIGHT=] [THRESHOLD=] [SLOT=] [RERANK=ollama:<model>]
	@$(TSX) tools/src/rag/golden.ts $(RAG_STORE_OPT) --embed $(RAG_EMBED_ARG) $(if $(LANE),--lane $(LANE)) $(if $(SPLIT),--split $(SPLIT)) $(if $(ORACLE),--oracle) $(if $(OUT),--out $(OUT)) $(if $(AGAINST),--against $(AGAINST)) $(if $(STRATEGY),--strategy $(STRATEGY)) $(if $(K),--k $(K)) $(if $(WEIGHT),--weight $(WEIGHT)) $(if $(THRESHOLD),--threshold $(THRESHOLD)) $(if $(SLOT),--slot $(SLOT)) $(if $(RERANK),--rerank $(RERANK))

# The benchmark times every search-oracle question twice, a warm-up pass then the measured one,
# on the keyword, embed, vector and hybrid steps (tools/src/rag/bench.ts), sizes the store, and
# writes the report to OUT (tmp/rag-bench.json). BUDGETS (docs/data/rag-budgets.json) turns a
# measurement above its ceiling into a finding; MCP=1 also starts the MCP server on the same
# store and reads its memory; COLD=1 also times kb.mjs find in a fresh process per question, on
# the keyword and the hybrid lane. Timing on a shared runner is noisy, so make validate never
# runs it.
rag-bench: $(NODE_STAMP) ## Time each retrieval lane on the search oracle and size the store — make rag-bench [STORE=…] [EMBED=…] (defaults RAG_STORE, RAG_EMBED) [OUT=tmp/rag-bench.json] [BUDGETS=docs/data/rag-budgets.json] [COLD=1] [MCP=1]
	@$(TSX) tools/src/rag/bench.ts --store $(RAG_STORE_ARG) --embed $(RAG_EMBED_ARG) $(if $(OUT),--out $(OUT)) $(if $(BUDGETS),--budgets $(BUDGETS)) $(if $(COLD),--cold) $(if $(MCP),--mcp)

# One command from a clone to a measured store, offline: the embedder probed, the corpus, the
# sync into the sqlite store, then the eval on the same two. STORE and EMBED override
# RAG_STORE and RAG_EMBED. make rag-fetch is the shortcut when a published store exists, made
# with NIGHTLY_EMBED rather than RAG_EMBED.
rag-ready: $(NODE_STAMP) ## Probe the embedder, write the RAG corpus, sync it into the store, then measure — make rag-ready [STORE=…] [EMBED=…] (defaults RAG_STORE, RAG_EMBED)
	@$(MAKE) --no-print-directory rag-probe EMBED=$(RAG_EMBED_ARG)
	@$(MAKE) --no-print-directory rag
	@$(MAKE) --no-print-directory rag-sync STORE=$(RAG_STORE_ARG) EMBED=$(RAG_EMBED_ARG)
	@$(MAKE) --no-print-directory rag-eval STORE=$(RAG_STORE_ARG) EMBED=$(RAG_EMBED_ARG)

# The Atlas as an MCP server (tools/src/mcp/server.ts): newline-delimited JSON-RPC on stdin and
# stdout, the kb.mjs reads and the RAG documents as nine operations over one warm corpus, eight of them read-only and atlas_reindex writing.
# ATLAS_RAG_STORE (and ATLAS_RAG_EMBED) in the environment opens atlas_find's hybrid lane; when
# the sqlite file behind RAG_STORE exists (make rag-ready or make rag-fetch writes it) and the
# store is unset, the recipe sets it to RAG_STORE, and the embedder is the one the store records
# unless EMBED= names one (SERVE_ENV).
# The install stamp's npm output goes to stderr: stdout is the JSON-RPC channel.
mcp: $(NODE_STAMP) ## Serve the Atlas to an MCP client over stdio — add {"command":"make","args":["mcp"]} to the client's MCP config
	@$(SERVE_ENV); \
	exec $(TSX) tools/src/mcp/server.ts

# The same tools as JSON routes, contract kb-http/1, on loopback unless HOST says otherwise; a HOST
# beyond loopback needs ATLAS_HTTP_TOKEN. The store autodetect is SERVE_ENV, shared with mcp.
http: $(NODE_STAMP) ## Serve the Atlas over HTTP on 127.0.0.1:8787 — make http [HOST=…] [PORT=…]
	@$(SERVE_ENV); \
	exec $(TSX) tools/src/mcp/http.ts $(if $(HOST),--host $(HOST)) $(if $(PORT),--port $(PORT))

# The dev server: `make http` on its own port, so it runs beside one, under tsx's watch, which
# starts it again when a file it imports is saved. A client added by URL then reaches the new code
# with no restart of its own, which a stdio server cannot give it. A page needs no restart: every
# server reads an edited one afresh.
mcp-dev: $(NODE_STAMP) ## Serve MCP by URL and restart on a source change — make mcp-dev [PORT=8788], then add http://127.0.0.1:8788/mcp to a client
	@$(SERVE_ENV); \
	exec $(TSX) watch --clear-screen=false tools/src/mcp/http.ts $(if $(HOST),--host $(HOST)) --port $(or $(PORT),8788)

# The MCP Inspector over `make mcp`, to try every tool by hand in a browser. npx downloads the
# pinned Inspector on first use and caches it, so it is no dependency of the repo and never runs
# in make validate or CI. It runs outside the install policy on purpose: the Inspector is a dev
# tool fetched on demand, not part of the lockfile.
mcp-inspect: ## Open the MCP server in the MCP Inspector (downloads the pinned Inspector on first use)
	@npx --yes @modelcontextprotocol/inspector@2.12.0 make mcp

# What an agent pays to answer through the tools: N search-oracle questions, each put to a headless
# model that has the Atlas's MCP tools and nothing else (tools/src/mcp/agent-eval.ts), scored on
# calls, refusals, tokens and citations that resolve, and written to tmp/mcp-eval.json. It needs a
# signed-in claude CLI and spends tokens, so it runs by hand, never in make validate or CI.
mcp-eval: $(NODE_STAMP) ## Measure what a model pays to answer through the MCP tools — make mcp-eval [N=10] [MODEL=sonnet] [JOBS=5] [OUT=tmp/mcp-eval.json]
	@$(SERVE_ENV); \
	$(TSX) tools/src/mcp/agent-eval.ts $(if $(N),--n $(N)) $(if $(MODEL),--model $(MODEL)) $(if $(JOBS),--jobs $(JOBS)) $(if $(OUT),--out $(OUT))

# The reader's flows over the built site in headless Chromium: the flows under tools/e2e/, each
# from disk and from a local server at a desktop and a phone width, and the few tagged @tablet
# again at 800px from the server, run through the gate wrapper tools/src/gates/check-site-e2e.ts.
# Its own target and its own run place: it reads the site `make site-build` wrote and never
# rebuilds it, and it stays out of the build's gate list.
site-e2e: $(NODE_STAMP) ## Run the reader's flows over the built site in a browser (after make site-build)
	@[ -f site/dist/index.html ] || { echo "run 'make site-build' first" >&2; exit 1; }
	@$(DRIVER) --target site-e2e

# The same flows, each run three times in a row: a flow that passes once and fails once in three is a
# flake, and this finds it before the gate does. Run it after adding or changing a flow. It calls
# Playwright directly, with the gate's config, so it skips the allowance check and prints a dot per run.
site-e2e-repeat: $(NODE_STAMP) ## Run every reader flow three times over the built site to find a flake (after adding a flow)
	@[ -f site/dist/index.html ] || { echo "run 'make site-build' first" >&2; exit 1; }
	@node node_modules/@playwright/test/cli.js test -c tools/e2e/playwright.config.ts --repeat-each=3 --reporter=dot

# Everything a change to the site owes before it merges, in the order each step needs the last:
# the build, the reader's flows over what it wrote, then every registered gate. It stops at
# the first red step.
verify: ## Build the site, run the reader's flows, then every gate: site-build, site-e2e, validate
	@$(MAKE) --no-print-directory site-build
	@$(MAKE) --no-print-directory site-e2e
	@$(MAKE) --no-print-directory validate

# Photographs of the built site for a visual audit (tools/src/site-shots.ts): seven pages,
# four widths, both themes, into a folder you name outside the repository. No gate: a
# person looks, and reports what they saw.
site-shots: $(CHROMIUM_STAMP) ## Photograph the built site: 7 pages x 4 widths x 2 themes; OUT=/tmp/kb-shots
	@[ -n "$$OUT" ] || { echo "usage: make site-shots OUT=/tmp/kb-shots" >&2; exit 2; }
	@$(TSX) tools/src/site-shots.ts --out "$$OUT"
