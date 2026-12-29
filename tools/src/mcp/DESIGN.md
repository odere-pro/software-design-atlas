---
description: "The reasons behind the MCP server, the HTTP server, their limits, their failures and their security rules."
tags: [design, tools, mcp]
timestamp: 2026-12-29T17:00:00Z
---

# Design of mcp

**Bottom line:** One `Atlas` answers each surface from one warm corpus. This file gives the reason for each rule of the two servers.

## One table of failures, `errors.ts`

| Kind | From | `JSON-RPC` | HTTP | Exit |
|---|---|---|---|---|
| `malformed` | `RpcError` -32602, `KbUsageError`, exit 2 | -32602 | 400 | 2 |
| `malformed` | `MisfitCall`, one of the above | a result | 400 | 2 |
| `missing` | `RpcError` -32601 | -32601 | 404 | 2 |
| `invalid` | `RpcError` -32600 or -32700 | its own | 400 | 2 |
| `rpc` | an `RpcError` with another code | its own | 500 | 2 |
| `refused` | a `KbError`, the text of a refusal | a result | 422 | 1 |
| `locked` | a `ReindexRefusal` for a held lock | a result | 409 | 1 |
| `late` | a `LateCall` | -32603 | 503 | 1 |
| `internal` | all other failures | -32603 | 500 | 2 |

- A refusal is not a JSON Remote Procedure Call (RPC) error. MCP answers a result with `isError: true`, and HTTP sends that result with its status.
- Arguments that do not fit a known tool are also a result over MCP. A client shows a result to its model, but it can keep a JSON-RPC error to itself. The model is the one that can correct the call.
- An unknown tool stays a JSON-RPC error, as the protocol asks.
- `ReindexRefusal` and the `LOCK_HELD` words tell a held lock from another refusal. Where only the text is at hand, `isLockHeld` reads it.
- A crash answers `internal error` and never its own message. That message can name a path or carry the answer of a provider, so it goes to stderr alone.
- `errors.ts` holds the JSON-RPC codes and imports nothing from `protocol.ts`. `protocol.ts` exports them again.

## The line protocol, `protocol.ts`

- A request gets one response line, unless the client cancels it. A notification gets none, also when its handler throws.
- A line that is not JSON is -32700. A message that is not a request is -32600. The two have a null id when the server can read no id.
- The server never holds a line over `MAX_LINE_BYTES` whole. It drops the bytes and reads on from the next newline, so a client cannot grow the memory without a limit.
- `depthOf` measures the depth before the parse. A bracket inside a string does not count.
- The server drops a `\r` before the `\n`, so the two line endings read the same.
- The server takes no batch, because MCP sends none. It ignores a response line, because it sends no request of its own.
- Requests run side by side. A tool call waits for one of `MAX_IN_FLIGHT` slots, and another request, such as a ping, gets its answer while the calls run. Answers thus leave in no fixed order.
- The server handles a notification before it reads the next line.
- `notifications/cancelled` aborts the request that it names. A call that waits for a slot never starts, and no response goes out. A cancel for an unknown id is ignored, because it can cross the answer on the way.
- `MAX_OPEN` limits the requests with no answer before the server reads another line.
- When a write throws, the server ends the input, and the read loop throws the error on.
- A client can use one id two times. The later request then owns the id in `open`, so the earlier one must not delete it.
- One message over HTTP (`handleMessage`) reports no progress, and no notification can cancel it. The end of its connection does (`callerOf`).

## The MCP server, `server.ts`

- The arguments, the text and the handler of a tool belong to its operation, so a tool and a flag of `kb.mjs` cannot differ.
- The server refuses a value that starts with `-` before `kb.mjs` runs. That program reads such a word as a flag. The arguments `{id: "--all"}` then answer each record of the tree.
- `tools/list` leaves out `atlas_reindex` when no store is set. A call of it still answers why it cannot run.
- A tool that answers one JSON object on each call publishes `outputSchema` and sends the object as `structuredContent` beside the text. An error result is text alone.
- `INSTRUCTIONS` tells what no single tool description can: the order of the calls and how to cite. A client can put it in the context of each session, so it stays under 700 characters.
- `serverInfo` carries `contract`. MCP lets that object hold more keys, and a client that does not know the key ignores it.
- `PROTOCOL_VERSION` is the answer when the server does not know the revision that the client asks for. A revision in `KNOWN_VERSIONS` is answered as asked.
- `ENV_HELP` lists each environment variable. The help prints the list in its order.

### The corpus of a call

- The server keeps one corpus. At the start of each call it takes a stamp of `docs/`: the path, the size and the modified time of each file. If the stamp moved, the server reads the corpus again.
- An `AsyncLocalStorage` holds the corpus of the call. The whole call answers from one corpus, and two calls at the same time each keep their own.
- One walk of `docs/` answers for `STAMP_WINDOW_MS`, so a burst of calls walks the tree one time. The first call after the window sees an edit.
- The order of the stamp is the directory order of the file system. A new order costs one more read of the corpus and nothing else.
- A caller can give a corpus that it already read (`seed`). A program that drives more than one surface then parses the pages one time.

### Memory and the warm start

- `warm` starts `WARM_DELAY_MS` after the handshake, so the first requests of the client go first. It reads one page at a time, and a request gets its answer between two pages.
- `warm` does not read the vectors. They take some hundred megabytes, and a session that never searches must not pay for them.
- `compactHeap` runs one full collection after the lane read the vectors or cut the corpus. The cut allocates about 1,000 times the size of the Markdown, and V8 keeps the pages of its heap at the peak. The collection gives them back.
- `compactHeap` gets `gc` from a new context, because `--expose-gc` at run time works only for contexts that start after it. The global scope of the program does not change.

## The HTTP server, `http.ts`

The routes answer with the `Atlas` of the MCP server, so a route answers what the tool answers. `GET /` lists them.

- `POST /tools/<name>` takes one JSON object. `GET /tools/<name>` reads the query, and `coerce` types each value from the `inputSchema`. A value that does not fit stays a string, so `checkArgs` refuses it with its own message.
- `POST /mcp` carries one MCP message. It keeps no session and opens no event stream, so `GET` and `DELETE` are 405.
- A blank line between two stdio messages needs no answer. A blank HTTP body is not a message and gets 400.
- Each status is a number in the source, because `openapi.test.ts` reads the source to compare it with the document.

### Security rules

A browser on the same machine can reach this server, so these rules hold:

- The server binds 127.0.0.1 by default. Another address that is not loopback needs `ATLAS_HTTP_TOKEN`, or the program exits 2.
- With a token, each request carries it. The exceptions are a `GET` of `/openapi.json` and of `/docs` with no `Origin`, because a browser opens a page by its address with no header.
- `bearerMatches` hashes the two sides first. `timingSafeEqual` then compares buffers of one length, and the time says nothing about the length of the token. The scheme matches in each case (Request for Comments (RFC) 9110). The token is never logged.
- The `Host` header must name the bound host or localhost. This rule stops DNS rebinding. A bind to all interfaces has no one name, so its token takes that place.
- The server answers cross-origin requests only for the origins of `ATLAS_HTTP_CORS`. Another `Origin` is 403, unless it names this server. A browser sends `Origin` on a `POST` to its own server, and `/docs` does that.
- A tool that writes takes `POST` only and needs a token on loopback too. A page in a browser thus cannot start an embed run.
- No request can name a root or a store. The process fixes the two at its start.
- The log has one line for each request. It holds the query and the body only with `ATLAS_HTTP_LOG=bodies`, and the body is cut at `MAX_LOGGED_BODY_BYTES`.

### Limits and slots

- The body cap holds on `content-length` and again while the body comes in.
- After the cap, `readBody` reads the rest and drops it. A socket that closes with unread bytes resets the connection. The client can then lose the 413. `tooLarge` waits for the end of the body or for `LINGER_MS`. It then sends the answer and closes the socket.
- A call holds a slot from its start to its end. A client that still sends its body holds none. The server counts the slots again after the body arrived, because other calls can take them in that time.
- A reindex that got 503 runs on to its end. It holds its slot and the lock of the store until then.
- `callerOf` aborts a read when its connection closes before the answer. Without that, calls that nobody waits for hold all slots until the embedder times out.
- `callerOf` never aborts a write, because a reindex that stops leaves the store behind the corpus.
- `Slots.hold` releases on success and on failure, so its own chain never rejects. The caller waits for the call itself.
- `SIGINT` and `SIGTERM` close idle connections at once and busy ones after `SHUTDOWN_GRACE_MS`.

## The OpenAPI document, `openapi.ts`

- `openapiOf` builds the document from the operation table for each request, so it cannot differ from the routes.
- A parameter carries the JSON Schema that the MCP tool publishes, so one bound holds on the three surfaces.
- The components are copies of the definitions in `kb-http-1.json`. The module reads that file from beside itself, never from the tree that it serves.
- `/docs` loads Swagger UI from a pinned version on a public file host, so the server has no dependency. Each file has a subresource-integrity digest, and the browser refuses other bytes.
- Change `SWAGGER_UI_VERSION` and `SWAGGER_UI_SRI` together. This command gives a digest: `curl -sL <url> | openssl dgst -sha384 -binary | openssl base64 -A`.
- The policy of `/docs` names the start script by its hash. Images can come from `data:`, because Swagger UI holds its icons there.

## The agent eval, `agent-eval.ts`

- The eval costs tokens, and two runs never give the same result. A person runs it, and it is never a gate. It exits 1 only when a question got no answer.
- `paths` in `docs/data/tool-budgets.json` holds the part that is deterministic: what fixed ways through the tools cost.
- The questions come from the `core` and `paraphrase` sets of the search oracle. A question that is read here is no longer blind, so the blind sets stay out.
- The model runs in an empty folder with no settings, no built-in tool and no other MCP server. Nothing on the machine but the Atlas then shapes an answer.
- `PARENT_SESSION` lists the variables that tie a child to the session that started it. The eval removes them, so each question is a session of its own.
- `SESSION_TIMEOUT_MS` and `SESSION_BUDGET_USD` stop one session that runs too long or costs too much.

## The root, `root.ts`

- `--root` wins over `KB_ROOT`, and `KB_ROOT` wins over this repo.
- `rootOf` never throws. It writes to a stream only for `--help` and for misuse, and the caller makes the exit code.
- `valueFlags` names the flags that the program reads in another place, and `rootOf` steps over them.

## The tests

- A child process gives no coverage. `server.test.ts` thus runs the same paths in the process too.
- `server.test.ts` sorts the ids of the replies, because answers arrive in no fixed order.
- `http.test.ts` writes the pid of the parent into the lock file. That process is alive and is not this one, so the lock is held and not stale.
- `openapi.test.ts` checks the document against the schema in `contract/vendor`. It writes `$dynamicRef: "#meta"` as the `$ref` that it stands for. ajv resolves the dynamic reference against the wrong schema.
