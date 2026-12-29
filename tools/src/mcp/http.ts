/**
 * The Software Design Atlas over HTTP, contract kb-http/1: the tools of the
 * MCP server (tools/src/mcp/server.ts), one per operation of
 * tools/src/kb/ops.ts, as plain JSON routes, for a program that speaks HTTP
 * and not MCP. Every answer comes from the same `Atlas`, one
 * warm corpus in-process, so a route answers what the tool answers.
 *
 *   GET  /                the server's name, version, contract and routes
 *   GET  /healthz         `{ "ok": true }`
 *   GET  /tools           the `tools/list` result of kb-mcp/1
 *   GET  /openapi.json    the routes as an OpenAPI 3.1 document, built from the
 *                         operation table when asked (openapi.ts)
 *   GET  /docs            that document in Swagger UI, which the browser loads
 *                         from a pinned CDN version
 *   POST /tools/<name>    one tool call; the body is its arguments, one JSON object
 *   GET  /tools/<name>    the same, its arguments from the query string, each
 *                         read as the tool's inputSchema types it: an integer
 *                         as a number, a boolean as true or false, an array
 *                         split at commas
 *   POST /mcp             MCP itself over Streamable HTTP, for a client that
 *                         takes a URL: one JSON-RPC message in, its response
 *                         out as JSON
 *
 * A call's answer is the tool's ToolResult unchanged, so the tool budgets of
 * docs/data/tool-budgets.json bound it: 200, or 422 when the knowledge base
 * refuses the call (`isError: true`). Every other failure is
 * `{ "error": { "code", "message" } }` with a JSON-RPC code from protocol.ts:
 * 400 for arguments that do not fit the tool, a body that is not one JSON
 * object or nests deeper than MAX_DEPTH, or a `Host` that is not the bound
 * host; 401 without the bearer token; 403 for an `Origin` not listed; 404 for
 * an unknown path or tool; 405 with `Allow`; 413 over MAX_BODY_BYTES; 414 over
 * MAX_URL_BYTES; 415 for a POST that is not `application/json`; 429 past
 * MAX_IN_FLIGHT calls at once; 500 `internal error` for a crash, whose own
 * message goes to stderr only.
 *
 * A tool that writes (`atlas_reindex`, the one whose operation `writes`) is
 * POST only, 405 on GET; it needs ATLAS_HTTP_TOKEN even on loopback, and a
 * server started without one answers it 403, so no page in a browser can
 * make the server re-embed; it answers its ToolResult with 409 while another
 * reindex holds the store's lock; and it has its own time,
 * ATLAS_HTTP_REINDEX_TIMEOUT seconds (600 when unset), after which the client
 * gets 503 `{ error }` while the reindex runs on to its end and lets go of
 * the lock.
 *
 * `POST /mcp` answers what the stdio server answers, so its kb-mcp/1 holds:
 * 200 with the JSON-RPC response, an error included; 202 and no body for a
 * notification or a response; 400 for a body that is no message, with a
 * JSON-RPC error whose id is null, and for an `MCP-Protocol-Version` this
 * server does not know; 429 past MAX_IN_FLIGHT calls. It keeps no session and
 * opens no event stream, so GET and DELETE are 405, a call reports no
 * progress and cannot be cancelled. The guards below hold for it as for every
 * route, and a call of a tool that writes on a server without a token is an
 * error result that says so.
 *
 * What it holds to, for a server a browser on the same machine can reach:
 *
 *   - it binds 127.0.0.1 unless told otherwise, and an address other than
 *     127.0.0.1, ::1 or localhost needs ATLAS_HTTP_TOKEN, else exit 2;
 *   - with a token, every request carries `Authorization: Bearer <token>`,
 *     the scheme in any case and the token compared in constant time, but a GET of `/openapi.json` or `/docs` with
 *     no `Origin`, which is how a browser opens a page by its address; the
 *     token is never logged;
 *   - the `Host` header names the bound host or localhost, with any port, which
 *     defeats DNS rebinding; a wildcard bind (0.0.0.0, ::) has no one name to
 *     hold `Host` to, and its required token takes that place;
 *   - no CORS unless ATLAS_HTTP_CORS lists origins, and then only for those;
 *     a request with an `Origin` the list lacks is 403, CORS on or off,
 *     unless the Origin names this server itself (a same-origin POST);
 *   - the body cap holds on `content-length` and again while the body
 *     streams, and a 413's socket is destroyed once the answer is out, which
 *     is when the client stops sending or LINGER_MS has passed; the request
 *     has REQUEST_TIMEOUT_MS and its headers HEADERS_TIMEOUT_MS (limits.ts);
 *   - a call holds one of MAX_IN_FLIGHT slots from its start to its end: a
 *     client still sending its body holds none, and a reindex answered 503
 *     holds its slot until it ends;
 *   - no root and no store is ever read from a request: both are the
 *     process's, fixed at start;
 *   - one stderr line per request, method, path, status and time, with the
 *     query and body only under ATLAS_HTTP_LOG=bodies, the body cut at
 *     MAX_LOGGED_BODY_BYTES;
 *   - SIGINT and SIGTERM close the server, idle connections at once and busy
 *     ones after SHUTDOWN_GRACE_MS, and exit 0.
 *
 * It takes no batch, serves no file and writes
 * nothing to the tree but kb.mjs's own derived cache, and, through
 * `atlas_reindex` alone, site/dist/rag and the operator's store.
 *
 * usage: node_modules/.bin/tsx tools/src/mcp/http.ts [--root <dir>] [--host <addr>] [--port <n>]
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import type { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';

import { CONTRACTS } from '../contract/contract.js';
import { textOf } from '../kb/ops.js';
import { isObject } from '../lib/data-json.js';

import { ERR, failureOf, INTERNAL_ERROR, LateCall, messageOf, refusalOf, RpcError } from './errors.js';
import {
  DEFAULT_REINDEX_TIMEOUT_S,
  HEADERS_TIMEOUT_MS,
  KEEP_ALIVE_TIMEOUT_MS,
  LINGER_MS,
  MAX_BODY_BYTES,
  MAX_DEPTH,
  MAX_IN_FLIGHT,
  MAX_LOGGED_BODY_BYTES,
  MAX_URL_BYTES,
  REQUEST_TIMEOUT_MS,
  SHUTDOWN_GRACE_MS,
} from './limits.js';
import { docsHtml, DOCS_CSP, openapiOf } from './openapi.js';
import { depthOf, handleMessage, messageIn, type Handler } from './protocol.js';
import { misuse, rootOf } from './root.js';
import { Atlas, ENV_HELP, KNOWN_VERSIONS, SERVER_NAME, TOOLS, versionOf, type ToolResult } from './server.js';

export {
  DEFAULT_REINDEX_TIMEOUT_S,
  LINGER_MS,
  MAX_BODY_BYTES,
  MAX_DEPTH,
  MAX_IN_FLIGHT,
  MAX_LOGGED_BODY_BYTES,
  MAX_URL_BYTES,
  SHUTDOWN_GRACE_MS,
} from './limits.js';

/** The usage line misuse prints. */
export const HTTP_USAGE = 'usage: node_modules/.bin/tsx tools/src/mcp/http.ts [--root <dir>] [--host <addr>] [--port <n>]';

/** The address bound when neither `--host` nor ATLAS_HTTP_HOST names one. */
export const DEFAULT_HOST = '127.0.0.1';

/** The port bound when neither `--port` nor ATLAS_HTTP_PORT names one. */
export const DEFAULT_PORT = 8787;

/** The addresses that bind to this machine alone, and need no token. */
export const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);

/** The addresses that bind every interface, so no one name is theirs. */
const WILDCARD: ReadonlySet<string> = new Set(['0.0.0.0', '::']);

/** Every route `GET /` lists. */
export const ROUTES: readonly string[] = ['GET /', 'GET /healthz', 'GET /tools', 'GET /openapi.json', 'GET /docs', 'GET /tools/<name>', 'POST /tools/<name>', 'POST /mcp'];

/** The routes that describe the server, which a browser opens by address and so answer a GET with no `Origin` without the token. */
const OPEN_ROUTES: ReadonlySet<string> = new Set(['/openapi.json', '/docs']);

/** The routes that take a GET alone and answer without calling a tool. */
const PAGES: ReadonlySet<string> = new Set(['/', '/healthz', '/tools', ...OPEN_ROUTES]);

/** The headers of a CORS preflight's 204. */
const PREFLIGHT: Readonly<Record<string, string>> = {
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version',
  'access-control-max-age': '600',
};

/** What `createHandler` holds every request to. */
export interface HttpOptions {
  /** The address the server binds; a request's `Host` names it or localhost. */
  readonly host: string;
  /** The bearer token every request carries, or null for none. */
  readonly token: string | null;
  /** The origins CORS answers; empty turns CORS off. */
  readonly cors: readonly string[];
  /** Whether the request line logs the query and the body. */
  readonly logBodies: boolean;
  /** Takes one stderr line. */
  readonly log: (line: string) => void;
  /** How long a call of a tool that writes may take before the client is answered 503, in milliseconds; DEFAULT_REINDEX_TIMEOUT_S when left out. */
  readonly reindexTimeoutMs?: number;
}

/** A failure's HTTP status, its JSON-RPC code and its message. */
type Failure = readonly [status: number, code: number, message: string];

/** The variables of the MCP server's list (server.ts) the help names on one line: the vector store and its embedder. */
const STORE_VARS: ReadonlySet<string> = new Set(['ATLAS_RAG_STORE', 'ATLAS_RAG_EMBED']);

/** One tool the routes call. */
type Tool = (typeof TOOLS)[number];

/** The text of `value` with its port taken off and its IPv6 brackets dropped, lower-cased. */
function hostname(value: string): string {
  const v = value.toLowerCase();
  if (v.startsWith('[')) return v.slice(1, v.indexOf(']'));
  const colon = v.indexOf(':');
  return colon === -1 ? v : v.slice(0, colon);
}

/**
 * Whether a `Host` header names the bound host or localhost, with or without a
 * port. A loopback bind takes each loopback name; a wildcard bind takes any,
 * since its token stands where the name would.
 */
export function hostAllowed(bound: string, header: string | undefined): boolean {
  if (WILDCARD.has(bound)) return true;
  if (header === undefined) return false;
  const name = hostname(header);
  return name === bound.toLowerCase() || name === 'localhost' || (LOOPBACK.has(bound) && LOOPBACK.has(name));
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/**
 * Whether an `Authorization` header carries `Bearer <token>`. The scheme is
 * matched in any case, as RFC 9110 section 11.1 reads an auth scheme; the
 * token is matched exactly. Both sides are hashed first, so timingSafeEqual
 * compares two buffers of one length and the time taken says nothing of the
 * token's length either.
 */
export function bearerMatches(token: string, header: string | undefined): boolean {
  const given = header !== undefined && /^bearer /i.test(header) ? header.slice('Bearer '.length) : '';
  return timingSafeEqual(digest(given), digest(token));
}

/**
 * A query string as a tool's arguments: each value typed as the tool's
 * inputSchema types its key, an integer as a number, a boolean as true or
 * false, an array split at commas with each item trimmed and empty ones
 * dropped, as the CLI reads a list flag. A key the schema does not name, or a value
 * that is not of its type, is kept as the string it is, for `checkArgs` to
 * refuse with its own message.
 */
export function coerce(tool: Tool, query: URLSearchParams): Record<string, unknown> {
  const out: [string, unknown][] = [];
  for (const [key, raw] of query) {
    const type = Object.hasOwn(tool.inputSchema.properties, key) ? (tool.inputSchema.properties[key] as { readonly type: string }).type : undefined;
    let value: unknown = raw;
    if (type === 'integer' && /^-?\d+$/.test(raw)) value = Number(raw);
    else if (type === 'boolean' && (raw === 'true' || raw === 'false')) value = raw === 'true';
    else if (type === 'array') value = raw.split(',').map((s) => s.trim()).filter((s) => s !== '');
    out.push([key, value]);
  }
  return Object.fromEntries(out);
}

/** A body as one log line shows it: whole up to MAX_LOGGED_BODY_BYTES, else its first bytes and an ellipsis. */
function loggedBody(text: string): string {
  const bytes = Buffer.from(text, 'utf8');
  return bytes.length <= MAX_LOGGED_BODY_BYTES ? text : `${bytes.subarray(0, MAX_LOGGED_BODY_BYTES).toString('utf8')}…`;
}

/** A request body read whole, or why it was not: too large, or the client went away. */
type Body = { readonly text: string } | { readonly fail: 'large' | 'gone' };

/**
 * Read a request's body under MAX_BODY_BYTES. Past the cap the rest is read
 * and dropped, not left unread, so that closing the socket after the 413 does
 * not reset it before the client has the answer.
 */
function readBody(req: http.IncomingMessage): Promise<Body> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer): void => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) {
        chunks.push(chunk);
        return;
      }
      req.off('data', onData);
      req.resume();
      resolve({ fail: 'large' });
    };
    req.on('data', onData);
    req.on('end', () => resolve({ text: Buffer.concat(chunks).toString('utf8') }));
    req.on('close', () => resolve({ fail: 'gone' }));
  });
}

/** One request as the handler reads it; `logged` is the body its log line shows under logBodies. */
interface Ask {
  readonly req: http.IncomingMessage;
  readonly res: http.ServerResponse;
  readonly method: string;
  readonly target: string;
  readonly pathname: string;
  readonly query: URLSearchParams;
  readonly origin: string | undefined;
  /** Whether the Origin is one CORS answers. */
  readonly corsOk: boolean;
  logged: string;
}

/** `req` split into what the checks and the routes read. */
function askOf(req: http.IncomingMessage, res: http.ServerResponse, cors: readonly string[]): Ask {
  // A server's request always has both; the types say so of a client's too.
  const method = req.method as string;
  const target = req.url as string;
  const q = target.indexOf('?');
  const origin = req.headers.origin;
  return {
    req,
    res,
    method,
    target,
    pathname: q === -1 ? target : target.slice(0, q),
    query: new URLSearchParams(q === -1 ? '' : target.slice(q + 1)),
    origin,
    corsOk: origin !== undefined && cors.includes(origin),
    logged: '',
  };
}

/** Log one line once the answer is out or the client has gone: method, path, status and time, the target and body only under logBodies. */
function logOnClose(ask: Ask, opts: HttpOptions): void {
  const started = performance.now();
  ask.res.on('close', () => {
    const ms = Math.round(performance.now() - started);
    const shown = opts.logBodies ? `${ask.target}${ask.logged === '' ? '' : ` ${ask.logged}`}` : ask.pathname;
    opts.log(`http: ${ask.method} ${shown} ${String(ask.res.statusCode)} ${String(ms)}ms`);
  });
}

/** The JSON answers one request may get, each with the same safety headers and, for an origin CORS answers, its CORS headers. */
interface Responder {
  /** `value` as JSON with `status`; null sends no body. */
  send(status: number, value: unknown, headers?: Record<string, string>): void;
  /** `{ error: { code, message } }` with the failure's status. */
  fail(failure: Failure, headers?: Record<string, string>): void;
  /** A ToolResult, 422 when it is a refusal and 200 otherwise. */
  result(r: ToolResult): void;
  /** `json`, already JSON text, with `status`. */
  sendText(status: number, json: string, headers?: Record<string, string>): void;
}

/** The Responder over `res`; `corsOrigin` is the Origin CORS answers, or undefined. */
function responderOf(res: http.ServerResponse, corsOrigin: string | undefined): Responder {
  const write = (status: number, body: string | undefined, headers: Record<string, string> = {}): void => {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(corsOrigin === undefined ? {} : { 'access-control-allow-origin': corsOrigin, vary: 'Origin' }),
      ...headers,
    });
    res.end(body);
  };
  const send = (status: number, value: unknown, headers?: Record<string, string>): void => write(status, value === null ? undefined : JSON.stringify(value), headers);
  const fail = ([status, code, message]: Failure, headers: Record<string, string> = {}): void => send(status, { error: { code, message } }, headers);
  return { send, fail, result: (r) => send(r.isError === true ? 422 : 200, r), sendText: write };
}

/**
 * Answer 413 once the client has sent the rest, read and dropped, or once
 * LINGER_MS has passed, and destroy the socket once it is out. Answered while
 * the client still writes, the socket would close with bytes unread, and the
 * reset could reach the client before the answer.
 */
function tooLarge(ask: Ask, r: Responder): void {
  const answer = (): void => {
    clearTimeout(timer);
    ask.req.off('end', answer);
    ask.res.on('finish', () => ask.req.socket.destroy());
    r.fail([413, ERR.invalidRequest, `the body is over ${String(MAX_BODY_BYTES)} bytes`]);
  };
  const timer = setTimeout(answer, LINGER_MS);
  ask.req.once('end', answer);
  ask.req.resume();
}

/**
 * The checks every request meets before its route, in this order: the
 * target's length (414), the Host (400), the Origin (403), a CORS preflight
 * (204), the bearer token (401). True when one of them has answered.
 */
function guards(ask: Ask, opts: HttpOptions, r: Responder): boolean {
  const { req, origin } = ask;
  // A browser sends Origin on a same-origin POST too, so the page at /docs
  // calling its own server carries one; an Origin that names this server
  // (the Host header, already checked) is not cross-origin and passes.
  const sameOrigin = origin !== undefined && req.headers.host !== undefined && origin === `http://${req.headers.host}`;
  const open = ask.method === 'GET' && origin === undefined && OPEN_ROUTES.has(ask.pathname);
  if (Buffer.byteLength(ask.target) > MAX_URL_BYTES) r.fail([414, ERR.invalidRequest, `the request target is over ${String(MAX_URL_BYTES)} bytes`]);
  else if (!hostAllowed(opts.host, req.headers.host)) r.fail([400, ERR.invalidRequest, 'the Host header does not name this server']);
  else if (origin !== undefined && !ask.corsOk && !sameOrigin) r.fail([403, ERR.invalidRequest, `origin ${origin} is not allowed`]);
  else if (ask.method === 'OPTIONS' && ask.corsOk) r.send(204, null, { ...PREFLIGHT });
  else if (opts.token !== null && !open && !bearerMatches(opts.token, req.headers.authorization)) {
    r.fail([401, ERR.invalidRequest, 'this server needs Authorization: Bearer <token>'], { 'www-authenticate': 'Bearer' });
  } else return false;
  return true;
}

/** Where a request goes: a page of the server, MCP itself, a tool, or a failure (404, or 405 with the methods it allows). */
type Route = { readonly page: string } | { readonly mcp: true } | { readonly tool: Tool } | { readonly failure: Failure; readonly headers: Record<string, string> };

/** The route of `method` on `pathname`. A tool that writes takes POST alone. */
function routeOf(method: string, pathname: string): Route {
  const fail = (failure: Failure, headers: Record<string, string> = {}): Route => ({ failure, headers });
  const notAllowed = (allow: string): Route => fail([405, ERR.methodNotFound, `${method} is not allowed on ${pathname}; use ${allow}`], { allow });
  if (PAGES.has(pathname)) return method === 'GET' ? { page: pathname } : notAllowed('GET');
  if (pathname === '/mcp') return method === 'POST' ? { mcp: true } : notAllowed('POST');
  if (!pathname.startsWith('/tools/')) return fail([404, ERR.methodNotFound, `no route ${pathname}; GET / lists them`]);
  if (method !== 'GET' && method !== 'POST') return notAllowed('GET, POST');
  const name = pathname.slice('/tools/'.length);
  const tool = TOOLS.find((t) => t.name === name);
  if (tool === undefined) return fail([404, ERR.methodNotFound, `no tool ${name}; GET /tools lists them`]);
  if (tool.op.writes && method !== 'POST') return notAllowed('POST');
  return { tool };
}

/**
 * The `tools/list` result this server gives. Without a token a tool that
 * writes could only be refused, so the list leaves it out.
 */
async function toolsList(atlas: Atlas, opts: HttpOptions): Promise<unknown> {
  const { tools } = (await atlas.handle('tools/list', {})) as { tools: readonly { readonly annotations: { readonly readOnlyHint: boolean } }[] };
  return { tools: tools.filter((t) => opts.token !== null || t.annotations.readOnlyHint) };
}

/** Answer one of the server's own pages; `GET /tools` asks `atlas` for its list, a crash there a 500. */
function servePage(page: string, ask: Ask, atlas: Atlas, opts: HttpOptions, r: Responder): void {
  if (page === '/') return r.send(200, { name: SERVER_NAME, version: versionOf(), contract: CONTRACTS.http, tools: CONTRACTS.mcp, routes: ROUTES });
  if (page === '/healthz') return r.send(200, { ok: true });
  // The Host header passed hostAllowed, so it names this server as the client reached it.
  if (page === '/openapi.json') return r.send(200, openapiOf(versionOf(), { server: `http://${ask.req.headers.host as string}`, tokenRequired: opts.token !== null }));
  if (page === '/docs') {
    ask.res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': DOCS_CSP });
    ask.res.end(docsHtml(opts.token !== null));
    return undefined;
  }
  toolsList(atlas, opts).then(
    (list) => r.send(200, list),
    (e: unknown) => {
      opts.log(`http: internal error on tools/list: ${messageOf(e)}`);
      r.fail([500, ERR.internal, INTERNAL_ERROR]);
    },
  );
  return undefined;
}

/**
 * The tool calls running, capped at MAX_IN_FLIGHT. A slot is held from the
 * call's start to its end, not the request's: a client still sending its body
 * holds none, and a reindex the client was answered 503 for holds one until
 * it ends.
 */
interface Slots {
  /** Whether MAX_IN_FLIGHT calls are running. */
  full(): boolean;
  /** Take a slot for `call`, given back when it settles; `call` itself is returned. */
  hold<T>(call: Promise<T>): Promise<T>;
}

function slotsOf(): Slots {
  let running = 0;
  const release = (): void => {
    running -= 1;
  };
  return {
    full: () => running >= MAX_IN_FLIGHT,
    hold: (call) => {
      running += 1;
      // Both handlers release, so the chain settles fulfilled and a rejected
      // call is never unhandled here; the caller awaits `call` itself.
      void call.then(release, release);
      return call;
    },
  };
}

/** What a call past MAX_IN_FLIGHT is told, with a 429. */
const BUSY = `${String(MAX_IN_FLIGHT)} calls are running; try again`;

/** The seconds a 429 asks the client to wait. */
const RETRY: Readonly<Record<string, string>> = { 'retry-after': '1' };

/** The 429 past MAX_IN_FLIGHT calls. */
const busy = (r: Responder): void => r.fail([429, ERR.internal, BUSY], { ...RETRY });

/** What a call of a tool that writes is told by a server without a token. */
const needsToken = (tool: Tool): string => `${tool.name} writes the vector store and needs a server started with ATLAS_HTTP_TOKEN`;

/** The checks a POST meets before its body is read: that it is JSON (415), and a `content-length` under the cap (413). True when it may go on. */
function postable(ask: Ask, r: Responder): boolean {
  if (!/^application\/json\s*(;|$)/i.test(ask.req.headers['content-type'] ?? '')) r.fail([415, ERR.invalidRequest, 'a POST body is application/json']);
  else if (Number(ask.req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) tooLarge(ask, r);
  else return true;
  return false;
}

/**
 * The checks a tool call meets before its body is read, in this order: a tool
 * that writes on a server without a token (403), a POST that is not JSON
 * (415), a `content-length` over the cap (413), every slot taken (429). True
 * when the call may go on.
 */
function admitted(ask: Ask, tool: Tool, opts: HttpOptions, slots: Slots, r: Responder): boolean {
  if (tool.op.writes && opts.token === null) r.fail([403, ERR.invalidRequest, needsToken(tool)]);
  else if (ask.method === 'POST' && !postable(ask, r)) return false;
  else if (slots.full()) busy(r);
  else return true;
  return false;
}

/** A POST's body read under the cap, kept for the log line; null when the request has been answered (413), or the client has gone. */
async function readText(ask: Ask, r: Responder): Promise<string | null> {
  const body = await readBody(ask.req);
  if ('fail' in body) {
    if (body.fail === 'large') tooLarge(ask, r);
    return null;
  }
  ask.logged = loggedBody(body.text);
  return body.text;
}

/**
 * A call's arguments: a GET's query typed by `coerce`, a POST's body read
 * under the cap, its nesting under MAX_DEPTH, parsed as one JSON object.
 * Null when the request has been answered, or the client has gone.
 */
async function readArgs(ask: Ask, tool: Tool, r: Responder): Promise<{ readonly args: unknown } | null> {
  if (ask.method !== 'POST') return { args: coerce(tool, ask.query) };
  const text = await readText(ask, r);
  if (text === null) return null;
  const refuse = (failure: Failure): null => {
    r.fail(failure);
    return null;
  };
  if (depthOf(text) > MAX_DEPTH) return refuse([400, ERR.invalidRequest, `the body nests deeper than ${String(MAX_DEPTH)}`]);
  let args: unknown;
  try {
    args = JSON.parse(text);
  } catch {
    return refuse([400, ERR.parse, 'the body is not JSON']);
  }
  if (!isObject(args)) return refuse([400, ERR.invalidParams, 'the body is one JSON object, the tool\'s arguments']);
  return { args };
}

/** `call`, or 'late' once `ms` have passed without it settling. */
function within<T>(call: Promise<T>, ms: number): Promise<T | 'late'> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), ms);
  });
  return Promise.race([call, late]).finally(() => clearTimeout(timer));
}

/** What `dispatch` calls through and answers with. */
interface Dispatch {
  readonly atlas: Atlas;
  readonly slots: Slots;
  readonly reindexMs: number;
  readonly log: (line: string) => void;
  readonly r: Responder;
}

/**
 * Call `tool` with `args` in a slot, and answer as errors.ts classifies the
 * outcome: its ToolResult, 200 or 422; for a tool that writes, 409 while
 * another reindex holds the lock and 503 past `reindexMs`; 400 for arguments
 * that do not fit; 500 for anything else thrown, its message to the log alone.
 */
async function dispatch(tool: Tool, args: unknown, d: Dispatch): Promise<void> {
  const { name } = tool;
  // The slots are counted again here: others may have filled them while this
  // request's body was arriving.
  if (d.slots.full()) return busy(d.r);
  try {
    const call = d.slots.hold(d.atlas.call({ name, arguments: args }));
    const r = tool.op.writes ? await within(call, d.reindexMs) : await call;
    // Each status is written as a number, where openapi.test.ts reads it;
    // which one a ToolResult or a throw gets is the kind errors.ts gives it.
    if (r === 'late') return d.r.fail([503, ERR.internal, new LateCall(name, d.reindexMs).message]);
    if (tool.op.writes && r.isError === true && refusalOf(textOf(r)).kind === 'locked') return d.r.send(409, r);
    return d.r.result(r);
  } catch (e) {
    // Arguments that do not fit are the one throw a caller is told; a KbError
    // never leaves the call as a throw, so one that does is a crash too.
    const f = failureOf(e);
    if (f.kind === 'malformed' && f.rpc !== null) return d.r.fail([f.http, f.rpc.code, f.rpc.message]);
    d.log(`http: internal error on ${name}: ${messageOf(e)}`);
    return d.r.fail([500, ERR.internal, INTERNAL_ERROR]);
  }
}

/**
 * One MCP message, `text`, answered as the file header says. The handler is
 * the stdio server's own, with what an HTTP server adds: the slots, the time
 * a tool that writes may take, and its need of a token.
 */
async function serveMcp(text: string, d: Dispatch, opts: HttpOptions): Promise<void> {
  const { atlas, slots, r } = d;
  const log = (line: string): void => d.log(`http: ${line}`);
  let status = 200;
  const handler: Handler = async (method, params) => {
    if (method === 'tools/list') return toolsList(atlas, opts);
    if (method !== 'tools/call') return atlas.handle(method, params);
    const tool = TOOLS.find((t) => isObject(params) && t.name === params['name']);
    if (tool?.op.writes === true && opts.token === null) return { content: [{ type: 'text', text: needsToken(tool) }], isError: true };
    if (slots.full()) {
      status = 429;
      throw new RpcError(ERR.internal, BUSY);
    }
    const call = slots.hold(atlas.handle(method, params));
    const answer = tool?.op.writes === true ? await within(call, d.reindexMs) : await call;
    if (answer === 'late') throw new LateCall((tool as Tool).name, d.reindexMs);
    return answer;
  };
  const m = messageIn(text, log);
  // A blank line between messages is nothing to answer; a blank body is no message.
  if (text.trim() === '') return r.fail([400, ERR.parse, 'the body is not JSON']);
  const out = await handleMessage(m, handler, log);
  if (out === null) return r.send(202, null);
  if ('out' in m) return r.sendText(400, out);
  return r.sendText(status, out, status === 429 ? { ...RETRY } : {});
}

/** The checks of `POST /mcp` before its body is read: `postable`, and an `MCP-Protocol-Version`, when sent, that this server knows (400). */
function speaksMcp(ask: Ask, r: Responder): boolean {
  if (!postable(ask, r)) return false;
  const version = ask.req.headers['mcp-protocol-version'];
  if (version === undefined || KNOWN_VERSIONS.has(String(version))) return true;
  r.fail([400, ERR.invalidRequest, `MCP-Protocol-Version ${String(version)} is not one this server speaks: ${[...KNOWN_VERSIONS].join(', ')}`]);
  return false;
}

/**
 * The request listener: every check of the header comment, then the route.
 * `atlas` answers each tool call; nothing a request says reaches its root or
 * its store.
 */
export function createHandler(atlas: Atlas, opts: HttpOptions): http.RequestListener {
  const slots = slotsOf();
  const reindexMs = opts.reindexTimeoutMs ?? DEFAULT_REINDEX_TIMEOUT_S * 1000;
  return (req, res) => {
    const ask = askOf(req, res, opts.cors);
    logOnClose(ask, opts);
    const r = responderOf(res, ask.corsOk ? ask.origin : undefined);
    if (guards(ask, opts, r)) return;
    const route = routeOf(ask.method, ask.pathname);
    if ('failure' in route) return r.fail(route.failure, route.headers);
    if ('page' in route) return servePage(route.page, ask, atlas, opts, r);
    const d: Dispatch = { atlas, slots, reindexMs, log: opts.log, r };
    if ('mcp' in route) {
      if (speaksMcp(ask, r)) void readText(ask, r).then((text) => (text === null ? undefined : serveMcp(text, d, opts)));
      return;
    }
    const { tool } = route;
    if (!admitted(ask, tool, opts, slots, r)) return;
    void readArgs(ask, tool, r).then((read) => (read === null ? undefined : dispatch(tool, read.args, d)));
  };
}

/** A server over `createHandler`, with the request, header and keep-alive timeouts set. */
export function createHttpServer(atlas: Atlas, opts: HttpOptions): http.Server {
  const server = http.createServer(createHandler(atlas, opts));
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  return server;
}

/** The help text: the usage line, the flags and the environment. */
export function httpHelpText(): string {
  return [
    'The Software Design Atlas over HTTP: the MCP server\'s tools as JSON routes (kb-http/1), and MCP itself at /mcp.',
    HTTP_USAGE,
    '',
    '  --root <dir>   the tree to serve; KB_ROOT, else this repository, when left out',
    `  --host <addr>  the address to bind; ATLAS_HTTP_HOST, else ${DEFAULT_HOST}`,
    `  --port <n>     the port, 0 for any free one; ATLAS_HTTP_PORT, else ${String(DEFAULT_PORT)}`,
    '',
    'Environment:',
    '  ATLAS_HTTP_TOKEN  a bearer token every request must carry; required to bind beyond loopback',
    '  ATLAS_HTTP_CORS   origins CORS answers, comma-separated; none when unset',
    '  ATLAS_HTTP_LOG    bodies: log each request\'s query and body too',
    `  ATLAS_HTTP_REINDEX_TIMEOUT  seconds a POST /tools/atlas_reindex may take; ${String(DEFAULT_REINDEX_TIMEOUT_S)} when unset`,
    `  ${ENV_HELP.filter((e) => STORE_VARS.has(e.name)).map((e) => e.name).join(', ')}  the vector store and embedder, as for the MCP server`,
    '',
    'Routes:',
    ...ROUTES.map((r) => `  ${r}`),
  ].join('\n');
}

/** The streams a run writes. */
export interface HttpStreams {
  readonly stdout: Writable;
  readonly stderr: Writable;
}

/** The flags and environment of one run, read and checked, beside the root; a string is the misuse to report. */
interface Settings {
  readonly host: string;
  readonly port: number;
  readonly token: string | null;
  readonly cors: readonly string[];
  readonly logBodies: boolean;
  readonly reindexTimeoutMs: number;
}

/** The flags `rootOf` steps over, read here: each takes one value. */
const HTTP_FLAGS: ReadonlySet<string> = new Set(['--host', '--port']);

/**
 * `argv` and `env` as Settings, or why they are not; flags beat the
 * environment. `argv` is one `rootOf` took, so it is flag and value pairs.
 */
function settingsOf(argv: readonly string[], env: NodeJS.ProcessEnv): Settings | string {
  const given: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) given[argv[i] as string] = argv[i + 1] as string;
  const portText = given['--port'] ?? env['ATLAS_HTTP_PORT'] ?? String(DEFAULT_PORT);
  const port = /^\d+$/.test(portText) ? Number(portText) : NaN;
  if (!(port <= 65535)) return `the port is a number from 0 to 65535, not ${portText}`;
  const cors = (env['ATLAS_HTTP_CORS'] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  if (cors.includes('*')) return 'ATLAS_HTTP_CORS lists origins; * is not taken';
  const log = env['ATLAS_HTTP_LOG'] ?? '';
  if (log !== '' && log !== 'bodies') return `ATLAS_HTTP_LOG is bodies or unset, not ${log}`;
  const token = env['ATLAS_HTTP_TOKEN'] ?? '';
  const timeout = env['ATLAS_HTTP_REINDEX_TIMEOUT'] ?? String(DEFAULT_REINDEX_TIMEOUT_S);
  if (!/^[1-9]\d*$/.test(timeout)) return `ATLAS_HTTP_REINDEX_TIMEOUT is a whole number of seconds from 1, not ${timeout}`;
  return {
    host: given['--host'] ?? env['ATLAS_HTTP_HOST'] ?? DEFAULT_HOST,
    port,
    token: token === '' ? null : token,
    cors,
    logBodies: log === 'bodies',
    reindexTimeoutMs: Number(timeout) * 1000,
  };
}

/**
 * The whole program: 0 after `--help`, or once a signal has closed the
 * server; 1 when the port cannot be bound; 2 on misuse, a root that holds no
 * knowledge base, or a bind beyond loopback without ATLAS_HTTP_TOKEN. The
 * flags and the root are read by root.ts, as the MCP server reads them.
 */
export async function serveHttp(argv: readonly string[], io: HttpStreams, env: NodeJS.ProcessEnv): Promise<number> {
  const rootIo = { stdout: io.stdout, stderr: io.stderr, tag: 'http', usage: HTTP_USAGE, help: httpHelpText, valueFlags: HTTP_FLAGS };
  const found = rootOf(argv, env, rootIo);
  if ('code' in found) return found.code;
  const s = settingsOf(argv, env);
  if (typeof s === 'string') return misuse(rootIo, s);
  if (!LOOPBACK.has(s.host) && s.token === null) return misuse(rootIo, `binding ${s.host}, beyond loopback, needs ATLAS_HTTP_TOKEN`);
  const { root } = found;

  const log = (line: string): void => {
    io.stderr.write(`${line}\n`);
  };
  const atlas = new Atlas(root, env, log);
  const server = createHttpServer(atlas, { host: s.host, token: s.token, cors: s.cors, logBodies: s.logBodies, log, reindexTimeoutMs: s.reindexTimeoutMs });
  return new Promise<number>((resolve) => {
    const stop = (): void => {
      atlas.close();
      server.close();
      server.closeIdleConnections();
      setTimeout(server.closeAllConnections.bind(server), SHUTDOWN_GRACE_MS).unref();
    };
    const finish = (code: number): void => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve(code);
    };
    server.once('error', (e: NodeJS.ErrnoException) => {
      log(`http: cannot listen on ${s.host}:${String(s.port)}: ${e.message}`);
      finish(1);
    });
    server.once('close', () => finish(0));
    server.listen(s.port, s.host, () => {
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      const { port } = server.address() as { port: number };
      const shown = s.host.includes(':') ? `[${s.host}]` : s.host;
      const url = `http://${shown}:${String(port)}`;
      log(`http: serving ${root} at ${url}, and MCP at ${url}/mcp`);
    });
  });
}

/** Run as a program when this file is the entry point. */
export function main(moduleUrl: string, argv: readonly string[] = process.argv, io: HttpStreams = { stdout: process.stdout, stderr: process.stderr }): void {
  const entry = argv[1];
  if (entry === undefined || pathToFileURL(path.resolve(entry)).href !== moduleUrl) return;
  void serveHttp(argv.slice(2), io, process.env).then((code) => {
    process.exitCode = code;
  });
}

main(import.meta.url);
