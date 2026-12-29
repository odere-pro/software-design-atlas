import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import type { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';

import { CONTRACTS } from '../contract/contract.js';
import { textOf, type Caller } from '../kb/ops.js';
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

export const HTTP_USAGE = 'usage: node_modules/.bin/tsx tools/src/mcp/http.ts [--root <dir>] [--host <addr>] [--port <n>]';

export const DEFAULT_HOST = '127.0.0.1';

export const DEFAULT_PORT = 8787;

export const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);

const WILDCARD: ReadonlySet<string> = new Set(['0.0.0.0', '::']);

export const ROUTES: readonly string[] = ['GET /', 'GET /healthz', 'GET /tools', 'GET /openapi.json', 'GET /docs', 'GET /tools/<name>', 'POST /tools/<name>', 'POST /mcp'];

const OPEN_ROUTES: ReadonlySet<string> = new Set(['/openapi.json', '/docs']);

const PAGES: ReadonlySet<string> = new Set(['/', '/healthz', '/tools', ...OPEN_ROUTES]);

const PREFLIGHT: Readonly<Record<string, string>> = {
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version',
  'access-control-max-age': '600',
};

export interface HttpOptions {
  readonly host: string;
  readonly token: string | null;
  readonly cors: readonly string[];
  readonly logBodies: boolean;
  readonly log: (line: string) => void;
  readonly reindexTimeoutMs?: number;
}

type Failure = readonly [status: number, code: number, message: string];

const STORE_VARS: ReadonlySet<string> = new Set(['ATLAS_RAG_STORE', 'ATLAS_RAG_EMBED']);

type Tool = (typeof TOOLS)[number];

function hostname(value: string): string {
  const v = value.toLowerCase();
  if (v.startsWith('[')) return v.slice(1, v.indexOf(']'));
  const colon = v.indexOf(':');
  return colon === -1 ? v : v.slice(0, colon);
}

export function hostAllowed(bound: string, header: string | undefined): boolean {
  if (WILDCARD.has(bound)) return true;
  if (header === undefined) return false;
  const name = hostname(header);
  return name === bound.toLowerCase() || name === 'localhost' || (LOOPBACK.has(bound) && LOOPBACK.has(name));
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

export function bearerMatches(token: string, header: string | undefined): boolean {
  const given = header !== undefined && /^bearer /i.test(header) ? header.slice('Bearer '.length) : '';
  return timingSafeEqual(digest(given), digest(token));
}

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

function loggedBody(text: string): string {
  const bytes = Buffer.from(text, 'utf8');
  return bytes.length <= MAX_LOGGED_BODY_BYTES ? text : `${bytes.subarray(0, MAX_LOGGED_BODY_BYTES).toString('utf8')}…`;
}

type Body = { readonly text: string } | { readonly fail: 'large' | 'gone' };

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

interface Ask {
  readonly req: http.IncomingMessage;
  readonly res: http.ServerResponse;
  readonly method: string;
  readonly target: string;
  readonly pathname: string;
  readonly query: URLSearchParams;
  readonly origin: string | undefined;
  readonly corsOk: boolean;
  logged: string;
}

function askOf(req: http.IncomingMessage, res: http.ServerResponse, cors: readonly string[]): Ask {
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

function logOnClose(ask: Ask, opts: HttpOptions): void {
  const started = performance.now();
  ask.res.on('close', () => {
    const ms = Math.round(performance.now() - started);
    const shown = opts.logBodies ? `${ask.target}${ask.logged === '' ? '' : ` ${ask.logged}`}` : ask.pathname;
    opts.log(`http: ${ask.method} ${shown} ${String(ask.res.statusCode)} ${String(ms)}ms`);
  });
}

interface Responder {
  send(status: number, value: unknown, headers?: Record<string, string>): void;
  fail(failure: Failure, headers?: Record<string, string>): void;
  result(r: ToolResult): void;
  sendText(status: number, json: string, headers?: Record<string, string>): void;
}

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

function guards(ask: Ask, opts: HttpOptions, r: Responder): boolean {
  const { req, origin } = ask;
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

type Route = { readonly page: string } | { readonly mcp: true } | { readonly tool: Tool } | { readonly failure: Failure; readonly headers: Record<string, string> };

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

async function toolsList(atlas: Atlas, opts: HttpOptions): Promise<unknown> {
  const { tools } = (await atlas.handle('tools/list', {})) as { tools: readonly { readonly annotations: { readonly readOnlyHint: boolean } }[] };
  return { tools: tools.filter((t) => opts.token !== null || t.annotations.readOnlyHint) };
}

function servePage(page: string, ask: Ask, atlas: Atlas, opts: HttpOptions, r: Responder): void {
  if (page === '/') return r.send(200, { name: SERVER_NAME, version: versionOf(), contract: CONTRACTS.http, tools: CONTRACTS.mcp, routes: ROUTES });
  if (page === '/healthz') return r.send(200, { ok: true });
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

interface Slots {
  full(): boolean;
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
      void call.then(release, release);
      return call;
    },
  };
}

const BUSY = `${String(MAX_IN_FLIGHT)} calls are running; try again`;

const RETRY: Readonly<Record<string, string>> = { 'retry-after': '1' };

const busy = (r: Responder): void => r.fail([429, ERR.internal, BUSY], { ...RETRY });

const needsToken = (tool: Tool): string => `${tool.name} writes the vector store and needs a server started with ATLAS_HTTP_TOKEN`;

function postable(ask: Ask, r: Responder): boolean {
  if (!/^application\/json\s*(;|$)/i.test(ask.req.headers['content-type'] ?? '')) r.fail([415, ERR.invalidRequest, 'a POST body is application/json']);
  else if (Number(ask.req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) tooLarge(ask, r);
  else return true;
  return false;
}

function admitted(ask: Ask, tool: Tool, opts: HttpOptions, slots: Slots, r: Responder): boolean {
  if (tool.op.writes && opts.token === null) r.fail([403, ERR.invalidRequest, needsToken(tool)]);
  else if (ask.method === 'POST' && !postable(ask, r)) return false;
  else if (slots.full()) busy(r);
  else return true;
  return false;
}

async function readText(ask: Ask, r: Responder): Promise<string | null> {
  const body = await readBody(ask.req);
  if ('fail' in body) {
    if (body.fail === 'large') tooLarge(ask, r);
    return null;
  }
  ask.logged = loggedBody(body.text);
  return body.text;
}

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

function within<T>(call: Promise<T>, ms: number): Promise<T | 'late'> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), ms);
  });
  return Promise.race([call, late]).finally(() => clearTimeout(timer));
}

function callerOf(res: http.ServerResponse, writes: boolean): Caller {
  const gone = new AbortController();
  if (!writes) {
    res.once('close', () => {
      if (!res.writableFinished) gone.abort(new Error('the client went away'));
    });
  }
  return { signal: gone.signal, progress: null };
}

interface Dispatch {
  readonly atlas: Atlas;
  readonly slots: Slots;
  readonly reindexMs: number;
  readonly log: (line: string) => void;
  readonly r: Responder;
  readonly callerFor: (writes: boolean) => Caller;
}

async function dispatch(tool: Tool, args: unknown, d: Dispatch): Promise<void> {
  const { name } = tool;
  if (d.slots.full()) return busy(d.r);
  try {
    const call = d.slots.hold(d.atlas.call({ name, arguments: args }, d.callerFor(tool.op.writes)));
    const r = tool.op.writes ? await within(call, d.reindexMs) : await call;
    if (r === 'late') return d.r.fail([503, ERR.internal, new LateCall(name, d.reindexMs).message]);
    if (tool.op.writes && r.isError === true && refusalOf(textOf(r)).kind === 'locked') return d.r.send(409, r);
    return d.r.result(r);
  } catch (e) {
    const f = failureOf(e);
    if (f.kind === 'malformed' && f.rpc !== null) return d.r.fail([f.http, f.rpc.code, f.rpc.message]);
    d.log(`http: internal error on ${name}: ${messageOf(e)}`);
    return d.r.fail([500, ERR.internal, INTERNAL_ERROR]);
  }
}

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
    const call = slots.hold(atlas.handle(method, params, d.callerFor(tool?.op.writes === true)));
    const answer = tool?.op.writes === true ? await within(call, d.reindexMs) : await call;
    if (answer === 'late') throw new LateCall((tool as Tool).name, d.reindexMs);
    return answer;
  };
  const m = messageIn(text, log);
  if (text.trim() === '') return r.fail([400, ERR.parse, 'the body is not JSON']);
  const out = await handleMessage(m, handler, log);
  if (out === null) return r.send(202, null);
  if ('out' in m) return r.sendText(400, out);
  return r.sendText(status, out, status === 429 ? { ...RETRY } : {});
}

function speaksMcp(ask: Ask, r: Responder): boolean {
  if (!postable(ask, r)) return false;
  const version = ask.req.headers['mcp-protocol-version'];
  if (version === undefined || KNOWN_VERSIONS.has(String(version))) return true;
  r.fail([400, ERR.invalidRequest, `MCP-Protocol-Version ${String(version)} is not one this server speaks: ${[...KNOWN_VERSIONS].join(', ')}`]);
  return false;
}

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
    const d: Dispatch = { atlas, slots, reindexMs, log: opts.log, r, callerFor: (writes) => callerOf(res, writes) };
    if ('mcp' in route) {
      if (speaksMcp(ask, r)) void readText(ask, r).then((text) => (text === null ? undefined : serveMcp(text, d, opts)));
      return;
    }
    const { tool } = route;
    if (!admitted(ask, tool, opts, slots, r)) return;
    void readArgs(ask, tool, r).then((read) => (read === null ? undefined : dispatch(tool, read.args, d)));
  };
}

export function createHttpServer(atlas: Atlas, opts: HttpOptions): http.Server {
  const server = http.createServer(createHandler(atlas, opts));
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  return server;
}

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

export interface HttpStreams {
  readonly stdout: Writable;
  readonly stderr: Writable;
}

interface Settings {
  readonly host: string;
  readonly port: number;
  readonly token: string | null;
  readonly cors: readonly string[];
  readonly logBodies: boolean;
  readonly reindexTimeoutMs: number;
}

const HTTP_FLAGS: ReadonlySet<string> = new Set(['--host', '--port']);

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

export function main(moduleUrl: string, argv: readonly string[] = process.argv, io: HttpStreams = { stdout: process.stdout, stderr: process.stderr }): void {
  const entry = argv[1];
  if (entry === undefined || pathToFileURL(path.resolve(entry)).href !== moduleUrl) return;
  void serveHttp(argv.slice(2), io, process.env).then((code) => {
    process.exitCode = code;
  });
}

main(import.meta.url);
