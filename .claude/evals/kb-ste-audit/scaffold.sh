#!/usr/bin/env bash
set -euo pipefail
repo="$(cd "$(dirname "$0")/../../.." && pwd)"
rev=ba6b8bd
mkdir -p docs/data
git -C "$repo" show "$rev:docs/patterns/distributed/resilience/circuit-breaker.md" > "circuit-breaker.md"
git -C "$repo" show "$rev:docs/data/products.json" > docs/data/products.json
git -C "$repo" show "$rev:docs/data/glossary.json" > docs/data/glossary.json
