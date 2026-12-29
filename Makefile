.DEFAULT_GOAL := help

NODE_STAMP := node_modules/.kb-install-stamp

TSX := node_modules/.bin/tsx

RAG_STORE ?= sqlite:tmp/rag.sqlite
RAG_EMBED ?= ollama:qwen3-embedding:8b

NIGHTLY_EMBED ?= ollama:nomic-embed-text

RAG_STORE_ARG = $(or $(STORE),$(RAG_STORE))
RAG_EMBED_ARG = $(or $(EMBED),$(RAG_EMBED))

RAG_STORE_OPT = $(if $(or $(STORE),$(wildcard $(patsubst sqlite:%,%,$(RAG_STORE)))),--store $(RAG_STORE_ARG))

define SERVE_ENV
if [ -f $(patsubst sqlite:%,%,$(RAG_STORE)) ]; then \
	: "$${ATLAS_RAG_STORE:=$(RAG_STORE)}"; \
	export ATLAS_RAG_STORE; \
fi$(if $(EMBED),; : "$${ATLAS_RAG_EMBED:=$(EMBED)}"; export ATLAS_RAG_EMBED)
endef

.PHONY: help check gen kb install tools-test validate validate-changed fix gate gates map glossary synonyms tools-reference products \
        prerequisites taxonomy relations tours site-deps site-build site-compile site-test \
        site-clean site-rebuild site-dev site-serve site-open site-shots site-e2e site-e2e-repeat verify rag rag-sync rag-fetch rag-publish rag-eval rag-golden rag-bench rag-probe rag-ready mcp mcp-dev mcp-inspect mcp-eval http \
        devkit-check site-kit-audit ste

HELP_help := Show this help
help:
	@awk '/^HELP_[a-z0-9-]+ := / { name = substr($$1, 6); sub(/^[^=]*= /, ""); printf "  \033[36m%-16s\033[0m %s\n", name, $$0 }' $(MAKEFILE_LIST)

HELP_kb := Read the KB without burning context — make kb ARGS='find slow dependency'
kb:
	@node scripts/kb.mjs $(ARGS)

HELP_gen := Regenerate every generated block and reference page from docs/ and docs/data/
gen: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-relations.ts
	@$(TSX) tools/src/gen/gen-tours.ts
	@$(TSX) tools/src/gen/gen-prerequisites.ts
	@$(TSX) tools/src/gen/gen-map.ts
	@$(TSX) tools/src/gen/gen-taxonomy.ts
	@$(TSX) tools/src/gen/gen-vocabulary.ts
	@$(TSX) tools/src/gen/gen-search-synonyms.ts
	@$(TSX) tools/src/gen/gen-tools-reference.ts
	@$(TSX) tools/src/gen/gen-gates.ts

HELP_check := Another name for make validate
check: validate

$(NODE_STAMP): package-lock.json package.json tools/package.json site/package.json
	@npm ci --ignore-scripts 1>&2
	@touch $(NODE_STAMP)

HELP_install := Install the tools/ workspace (once per package-lock.json change)
install: $(NODE_STAMP)

HELP_tools-test := Run the tools/ vitest suite with coverage; one file: T=gate
tools-test: $(NODE_STAMP)
	@cd tools && if [ -n "$$T" ]; then npx vitest run "$$T"; else npx vitest run --coverage --passWithNoTests; fi

DRIVER := $(TSX) tools/src/run-gates.ts

HELP_validate := Every registered gate in one pass, every finding reported (FAILFAST=1 stops at the first)
validate: $(NODE_STAMP)
	@$(DRIVER)

HELP_validate-changed := Only the gates that scan what this branch changed since its merge-base with main
validate-changed: $(NODE_STAMP)
	@$(DRIVER) --changed

HELP_fix := Apply the deterministic repairs the fixable gates already know
fix: $(NODE_STAMP)
	@$(DRIVER) --fix

HELP_gate := Run one gate or generator alone — make gate G=check-json [ARGS=--check] (a program under tools/src/gates, gen or rag, or a gate id from docs/data/gates.json)
gate: $(NODE_STAMP)
	@[ -n "$$G" ] || { echo 'usage: make gate G=<program under tools/src/gates, gen or rag, or a registered gate id> [ARGS=...]' >&2; exit 2; }; \
	f=""; \
	for d in gates gen rag; do [ -f "tools/src/$$d/$$G.ts" ] && f="tools/src/$$d/$$G.ts"; done; \
	if [ -n "$$f" ]; then $(TSX) "$$f" $$ARGS; else \
	cmd=$$(node -e 'const g = require("./docs/data/gates.json").gates.find((x) => x.id === process.argv[1]); if (g && g.local_command) console.log(g.local_command);' "$$G"); \
	[ -n "$$cmd" ] || { echo "no such gate: $$G (no program under tools/src/gates, gen or rag, and no registered gate of that id)" >&2; exit 2; }; \
	sh -c "$$cmd $$ARGS"; fi

HELP_gates := Regenerate docs/reference/gates.md and the triage page's blocks from docs/data/gates.json
gates: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-gates.ts

HELP_map := Regenerate the page table in docs/README.md, the docs map, from docs/data/site-structure.json
map: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-map.ts

HELP_glossary := Regenerate docs/reference/glossary.md from docs/data/glossary.json
glossary: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-vocabulary.ts

HELP_synonyms := Regenerate docs/reference/search-synonyms.md from docs/data/search-synonyms.json
synonyms: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-search-synonyms.ts

HELP_tools-reference := Regenerate docs/reference/tools.md from the operation table, running every example on the CLI, MCP and HTTP
tools-reference: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-tools-reference.ts

HELP_products := Fetch every vendor URL in docs/data/products.json and name each that no longer answers
products: $(NODE_STAMP)
	@$(TSX) tools/src/gates/check-products.ts --online

HELP_prerequisites := Regenerate docs/data/prerequisites.json and its reference page from docs/data/relations.json
prerequisites: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-prerequisites.ts

HELP_taxonomy := Regenerate docs/reference/tags.md from docs/data/tags.json
taxonomy: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-taxonomy.ts

HELP_relations := Splice every page's relationships block from docs/data/relations.json
relations: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-relations.ts

HELP_tours := Splice the theme tours and member fluency blocks from docs/data/learning-paths.json
tours: $(NODE_STAMP)
	@$(TSX) tools/src/gen/gen-tours.ts

HOUSE_RULES ?= $(HOME)/Git/agentic-dev-kit/plugins/house-rules
ASTRO_KIT ?= $(HOME)/.claude/plugins/marketplaces/ui-components-marketplace/plugins/astro-kit

HELP_devkit-check := Check the context docs with the house-rules plugin: structure, front matter, context layers
devkit-check:
	@[ -d "$(HOUSE_RULES)/src" ] || { echo "no house-rules plugin at $(HOUSE_RULES): set HOUSE_RULES" >&2; exit 2; }
	@PYTHONPATH="$(HOUSE_RULES)/src" python3 -m devkit_context check
	@PYTHONPATH="$(HOUSE_RULES)/src" python3 -m devkit_lints.lint_code

HELP_site-kit-audit := Check the site against the component kit with the astro-kit plugin: facts, then audit
site-kit-audit:
	@[ -d "$(ASTRO_KIT)/src" ] || { echo "no astro-kit plugin at $(ASTRO_KIT): set ASTRO_KIT" >&2; exit 2; }
	@facts=0; PYTHONPATH="$(ASTRO_KIT)/src" python3 -m ui_astro.facts --root site || facts=$$?; \
	PYTHONPATH="$(ASTRO_KIT)/src" python3 -m ui_astro.audit --root site && exit $$facts

HELP_ste := Check one file for Simplified Technical English with the house-rules plugin: make ste FILE=site/AGENTS.md
ste:
	@[ -n "$(FILE)" ] || { echo 'usage: make ste FILE=<markdown or source file>' >&2; exit 2; }
	@[ -d "$(HOUSE_RULES)/src" ] || { echo "no house-rules plugin at $(HOUSE_RULES): set HOUSE_RULES" >&2; exit 2; }
	@PYTHONPATH="$(HOUSE_RULES)/src" python3 -m devkit_lints.ste_check "$(FILE)"

CHROMIUM_STAMP := node_modules/.kb-chromium-stamp

$(CHROMIUM_STAMP): $(NODE_STAMP) package-lock.json
	@node_modules/.bin/playwright install chromium
	@touch $(CHROMIUM_STAMP)

HELP_site-deps := Install the headless Chromium the site build draws its diagrams in (once per lockfile)
site-deps: $(CHROMIUM_STAMP)

HELP_site-build := Build the site: lint, unit tests, typecheck and Astro, the steps after Astro, then the site gates
site-build: site-compile
	@$(DRIVER) --target site-build

HELP_site-compile := Lint, unit tests, then `npm run build` in site/ — the build without its gates
site-compile: $(CHROMIUM_STAMP)
	@cd site && npm run lint
	@cd site && npm run test -- --coverage
	@cd site && npm run build

HELP_site-test := The site workspace's vitest suite with coverage; one file: T=routes; more vitest flags: ARGS=…
site-test: $(NODE_STAMP)
	@cd site && if [ -n "$$T" ]; then npx vitest run "$$T"; else npx vitest run --coverage $$ARGS; fi

HELP_site-clean := Delete the built site, the caches of Astro and the coverage report (keeps installed packages)
site-clean:
	@git clean -Xdfq -- site/dist site/.astro site/node_modules/.astro site/coverage

HELP_site-rebuild := site-clean, then the whole build from nothing
site-rebuild:
	@$(MAKE) --no-print-directory site-clean
	@$(MAKE) --no-print-directory site-build

HELP_site-dev := Serve the site with live reload (astro dev: no search file and no files for machines)
site-dev: $(CHROMIUM_STAMP)
	@cd site && npm run dev

LOCAL_SITE := http://localhost:4321/software-design-atlas/

HELP_site-serve := Build the site, then serve it at http://localhost:4321/software-design-atlas/
site-serve: $(CHROMIUM_STAMP)
	@cd site && npm run build && npm run preview

HELP_site-open := Open the site that make site-serve or make site-dev serves
site-open:
	@open $(LOCAL_SITE) 2>/dev/null || xdg-open $(LOCAL_SITE)

HELP_rag := Write the RAG corpus, one markdown document per block of every KB page, under site/dist/rag
rag: $(NODE_STAMP)
	@$(TSX) tools/src/site/site-rag.ts

HELP_rag-sync := Sync site/dist/rag into a vector store — make rag-sync [STORE=file:tmp/rag.json] [EMBED=hash|ollama:<model>|openai-compatible:<model>] (defaults RAG_STORE, RAG_EMBED)
rag-sync: $(NODE_STAMP)
	@$(TSX) tools/src/rag/sync.ts --store $(RAG_STORE_ARG) --embed $(RAG_EMBED_ARG)

HELP_rag-fetch := Download the nightly's published store for the live corpus — make rag-fetch [STORE=sqlite:tmp/rag.sqlite] [EMBED=ollama:<model>] (defaults RAG_STORE, NIGHTLY_EMBED: the asset is the nightly's)
rag-fetch: $(NODE_STAMP)
	@mkdir -p tmp
	@$(TSX) tools/src/rag/fetch.ts --store $(RAG_STORE_ARG) --embed $(or $(EMBED),$(NIGHTLY_EMBED))

HELP_rag-publish := Name a synced store as the nightly publishes it, with its .sha256 — make rag-publish STORE=sqlite:tmp/rag.sqlite OUT=tmp/publish [EMBED=ollama:<model>] [RAG=site/dist/rag] (STORE, EMBED default to RAG_STORE, RAG_EMBED; the nightly passes its NIGHTLY_EMBED)
rag-publish: $(NODE_STAMP)
	@$(TSX) tools/src/rag/publish.ts --store $(RAG_STORE_ARG) --out $(OUT) --embed $(RAG_EMBED_ARG) $(if $(RAG),--rag $(RAG))

HELP_rag-probe := Check the embedder answers — make rag-probe [EMBED=ollama:<model>|openai-compatible:<model>] (default RAG_EMBED)
rag-probe: $(NODE_STAMP)
	@$(TSX) tools/src/rag/probe.ts --embed $(RAG_EMBED_ARG)

HELP_rag-eval := Measure keyword, vector and hybrid recall on the search oracle — make rag-eval [STORE=file:tmp/rag.json] [EMBED=hash|ollama:<model>] (defaults RAG_STORE, RAG_EMBED) [LANE=keyword|vector|hybrid] [STRATEGY=rrf|weighted|keyword-first|confidence-gated] [K=] [WEIGHT=] [THRESHOLD=] [SLOT=] [RERANK=ollama:<model>]
rag-eval: $(NODE_STAMP)
	@$(TSX) tools/src/rag/eval.ts $(RAG_STORE_OPT) --embed $(RAG_EMBED_ARG) $(if $(LANE),--lane $(LANE)) $(if $(STRATEGY),--strategy $(STRATEGY)) $(if $(K),--k $(K)) $(if $(WEIGHT),--weight $(WEIGHT)) $(if $(THRESHOLD),--threshold $(THRESHOLD)) $(if $(SLOT),--slot $(SLOT)) $(if $(RERANK),--rerank $(RERANK))

HELP_rag-golden := Measure hit@k, MRR and nDCG per lane on the golden set — make rag-golden [STORE=…] [EMBED=…] (defaults RAG_STORE, RAG_EMBED) [LANE=keyword|vector|hybrid] [SPLIT=tune|holdout|all] [ORACLE=1] [OUT=tmp/golden.json] [AGAINST=tmp/golden-before.json] [STRATEGY=] [K=] [WEIGHT=] [THRESHOLD=] [SLOT=] [RERANK=ollama:<model>]
rag-golden: $(NODE_STAMP)
	@$(TSX) tools/src/rag/golden.ts $(RAG_STORE_OPT) --embed $(RAG_EMBED_ARG) $(if $(LANE),--lane $(LANE)) $(if $(SPLIT),--split $(SPLIT)) $(if $(ORACLE),--oracle) $(if $(OUT),--out $(OUT)) $(if $(AGAINST),--against $(AGAINST)) $(if $(STRATEGY),--strategy $(STRATEGY)) $(if $(K),--k $(K)) $(if $(WEIGHT),--weight $(WEIGHT)) $(if $(THRESHOLD),--threshold $(THRESHOLD)) $(if $(SLOT),--slot $(SLOT)) $(if $(RERANK),--rerank $(RERANK))

HELP_rag-bench := Time each retrieval lane on the search oracle and size the store — make rag-bench [STORE=…] [EMBED=…] (defaults RAG_STORE, RAG_EMBED) [OUT=tmp/rag-bench.json] [BUDGETS=docs/data/rag-budgets.json] [COLD=1] [MCP=1]
rag-bench: $(NODE_STAMP)
	@$(TSX) tools/src/rag/bench.ts --store $(RAG_STORE_ARG) --embed $(RAG_EMBED_ARG) $(if $(OUT),--out $(OUT)) $(if $(BUDGETS),--budgets $(BUDGETS)) $(if $(COLD),--cold) $(if $(MCP),--mcp)

HELP_rag-ready := Probe the embedder, write the RAG corpus, sync it into the store, then measure — make rag-ready [STORE=…] [EMBED=…] (defaults RAG_STORE, RAG_EMBED)
rag-ready: $(NODE_STAMP)
	@$(MAKE) --no-print-directory rag-probe EMBED=$(RAG_EMBED_ARG)
	@$(MAKE) --no-print-directory rag
	@$(MAKE) --no-print-directory rag-sync STORE=$(RAG_STORE_ARG) EMBED=$(RAG_EMBED_ARG)
	@$(MAKE) --no-print-directory rag-eval STORE=$(RAG_STORE_ARG) EMBED=$(RAG_EMBED_ARG)

HELP_mcp := Serve the Atlas to an MCP client over stdio — add {"command":"make","args":["mcp"]} to the client's MCP config
mcp: $(NODE_STAMP)
	@$(SERVE_ENV); \
	exec $(TSX) tools/src/mcp/server.ts

HELP_http := Serve the Atlas over HTTP on 127.0.0.1:8787 — make http [HOST=…] [PORT=…]
http: $(NODE_STAMP)
	@$(SERVE_ENV); \
	exec $(TSX) tools/src/mcp/http.ts $(if $(HOST),--host $(HOST)) $(if $(PORT),--port $(PORT))

HELP_mcp-dev := Serve MCP by URL and restart on a source change — make mcp-dev [PORT=8788], then add http://127.0.0.1:8788/mcp to a client
mcp-dev: $(NODE_STAMP)
	@$(SERVE_ENV); \
	exec $(TSX) watch --clear-screen=false tools/src/mcp/http.ts $(if $(HOST),--host $(HOST)) --port $(or $(PORT),8788)

HELP_mcp-inspect := Open the MCP server in the MCP Inspector (downloads the pinned Inspector on first use)
mcp-inspect:
	@npx --yes @modelcontextprotocol/inspector@2.12.0 make mcp

HELP_mcp-eval := Measure what a model pays to answer through the MCP tools — make mcp-eval [N=10] [MODEL=sonnet] [JOBS=5] [OUT=tmp/mcp-eval.json]
mcp-eval: $(NODE_STAMP)
	@$(SERVE_ENV); \
	$(TSX) tools/src/mcp/agent-eval.ts $(if $(N),--n $(N)) $(if $(MODEL),--model $(MODEL)) $(if $(JOBS),--jobs $(JOBS)) $(if $(OUT),--out $(OUT))

HELP_site-e2e := Run the reader's flows over the built site in a browser (after make site-build)
site-e2e: $(NODE_STAMP)
	@[ -f site/dist/index.html ] || { echo "run 'make site-build' first" >&2; exit 1; }
	@$(DRIVER) --target site-e2e

HELP_site-e2e-repeat := Run every reader flow three times over the built site to find a flake (after adding a flow)
site-e2e-repeat: $(NODE_STAMP)
	@[ -f site/dist/index.html ] || { echo "run 'make site-build' first" >&2; exit 1; }
	@node node_modules/@playwright/test/cli.js test -c tools/e2e/playwright.config.ts --repeat-each=3 --reporter=dot

HELP_verify := Build the site, run the reader's flows, then every gate: site-build, site-e2e, validate
verify:
	@$(MAKE) --no-print-directory site-build
	@$(MAKE) --no-print-directory site-e2e
	@$(MAKE) --no-print-directory validate

HELP_site-shots := Photograph the built site: 7 pages x 4 widths x 2 themes; OUT=/tmp/kb-shots
site-shots: $(CHROMIUM_STAMP)
	@[ -n "$$OUT" ] || { echo "usage: make site-shots OUT=/tmp/kb-shots" >&2; exit 2; }
	@$(TSX) tools/src/site-shots.ts --out "$$OUT"
