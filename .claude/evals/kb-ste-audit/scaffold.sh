#!/usr/bin/env bash
# Scaffold for claude plugin eval: copies the page as it was at the review baseline, and the
# product and glossary lists the checker reads, into the run's empty working folder.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../../.." && pwd)"
rev=ba6b8bd
mkdir -p docs/data
git -C "$repo" show "$rev:docs/patterns/distributed/resilience/circuit-breaker.md" > "circuit-breaker.md"
git -C "$repo" show "$rev:docs/data/products.json" > docs/data/products.json
git -C "$repo" show "$rev:docs/data/glossary.json" > docs/data/glossary.json
