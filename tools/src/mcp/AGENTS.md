---
description: "The rules for the MCP server and the HTTP server."
tags: [agents, tools, mcp]
timestamp: 2026-12-29T16:40:00Z
---

# mcp

**Bottom line:** This feature serves the operations of `kb/ops.ts` over MCP on stdio and over HTTP.

## Why

An agent that cannot run `kb.mjs` gets the same answers through a server.

## How

- **Read [DESIGN.md](DESIGN.md) before you change a rule here.** It gives the reason for each one.
- **An operation is an entry in [ops.ts](../kb/ops.ts), never code here.**
- `limits.ts` holds each limit with its unit. A help text reads the number from there.
- `make mcp-inspect` opens the server in the MCP inspector. `make http` starts the HTTP server.

| File | What it holds |
|---|---|
| `DESIGN.md` | The reasons behind the code, and the traps |
| `agent-eval.ts` | What an agent pays to answer a design question, and if the answer holds |
| `errors.ts` | One classification of a failure for each surface |
| `http.ts`, `openapi.ts` | The HTTP server kb-http/1 and its OpenAPI document |
| `limits.ts` | The limits of the servers |
| `protocol.ts`, `server.ts` | JSON-RPC 2.0 over stdio, and the MCP server |
| `root.ts` | The `--root` flag and the check of the tree |
| `*.test.ts` | The tests |
