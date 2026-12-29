---
description: "The rules for the published retrieval contract and its schemas."
tags: [agents, tools, contract]
timestamp: 2026-12-29T16:40:00Z
---

# contract

**Bottom line:** This feature holds the names and the JSON Schemas that outside readers depend on.

## Why

An agent or a client reads the records, the corpus and the servers. A published shape that changes breaks a reader that this repo cannot see.

## How

- **Read [DESIGN.md](DESIGN.md) before you change a rule here.** It gives the reason for each one.
- **A schema only gains keys in its major version.** `evolution.ts` compares each schema with its golden copy.
- To accept a new key, run `KB_GOLDEN=update make tools-test T=evolution` and read the diff.

| File | What it holds |
|---|---|
| `DESIGN.md` | The reasons behind the code, and the traps |
| `contract.ts` | The names of the contract in one place |
| `evolution.ts` | The rule that keeps a published schema compatible |
| `*.test.ts` | The tests, and the check of each real output against its schema |
| `schema`, `vendor` | The JSON Schemas, and the external schemas they need |
| `golden`, `golden-output` | The recorded schemas and outputs that the tests compare with |
