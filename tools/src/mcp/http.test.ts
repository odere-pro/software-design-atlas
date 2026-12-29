import http from 'node:http';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { KbError, KbUsageError } from '../kb/corpus.js';
import type { Caller } from '../kb/ops.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { LOCK_HELD, ReindexRefusal } from '../rag/reindex.js';
import { makeSandbox, type Sandbox } from '../lib/sandbox.js';

import {
  bearerMatches,
  coerce,
  createHttpServer,
  hostAllowed,
  HTTP_USAGE,
  httpHelpText,
  main,
  MAX_BODY_BYTES,
  MAX_DEPTH,
  MAX_IN_FLIGHT,
  MAX_LOGGED_BODY_BYTES,
  MAX_URL_BYTES,
  ROUTES,
  serveHttp,
  type HttpOptions,
} from './http.js';
import { docsHtml, DOCS_CSP, openapiOf } from './openapi.js';
import { Atlas, TOOLS, versionOf, type ToolResult } from './server.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'http.ts');

let sb: Sandbox;
let atlas: Atlas;

beforeAll(() => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  atlas = new Atlas(sb.dir, {}, () => undefined);
});
afterAll(() => sb.cleanup());

interface Answer {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly text: string;
  readonly json: unknown;
}

interface Running {
  readonly port: number;
  readonly lines: string[];
  close(): Promise<void>;
}

async function start(opts: Partial<HttpOptions> = {}, a: Atlas = atlas): Promise<Running> {
  const lines: string[] = [];
  const server = createHttpServer(a, { host: '127.0.0.1', token: null, cors: [], logBodies: false, log: (l) => lines.push(l), ...opts });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return {
    port,
    lines,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function readAll(res: http.IncomingMessage): Promise<Answer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const isJson = text !== '' && (res.headers['content-type'] ?? '').startsWith('application/json');
      resolve({ status: res.statusCode as number, headers: res.headers, text, json: isJson ? (JSON.parse(text) as unknown) : null });
    });
  });
}

function ask(port: number, method: string, target: string, headers: http.OutgoingHttpHeaders = {}, body?: string | Buffer): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers, agent: false }, (res) => void readAll(res).then(resolve));
    req.on('error', reject);
    req.end(body);
  });
}

const JSON_TYPE = { 'content-type': 'application/json' };

const post = (port: number, tool: string, args: unknown, headers: http.OutgoingHttpHeaders = {}): Promise<Answer> =>
  ask(port, 'POST', `/tools/${tool}`, { ...JSON_TYPE, ...headers }, JSON.stringify(args));

const textOf = (a: Answer): string => ((a.json as ToolResult).content[0] as { text: string }).text;

function sink(): { stream: Writable; text: () => string } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      chunks.push(chunk.toString());
      done();
    },
  });
  return { stream, text: () => chunks.join('') };
}

describe('the routes', () => {
  let s: Running;
  beforeAll(async () => {
    s = await start();
  });
  afterAll(() => s.close());

  it('answers GET / with the name, the version, both contracts and the routes, as JSON', async () => {
    const a = await ask(s.port, 'GET', '/');
    expect(a.status).toBe(200);
    expect(a.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(a.headers['access-control-allow-origin']).toBeUndefined();
    expect(a.json).toEqual({ name: 'software-design-atlas', version: versionOf(), contract: 'kb-http/1', tools: 'kb-mcp/1', routes: ROUTES });
  });

  it('answers GET /healthz, and GET /tools with the tools/list result', async () => {
    expect((await ask(s.port, 'GET', '/healthz')).json).toEqual({ ok: true });
    const list = await ask(s.port, 'GET', '/tools');
    expect(list.status).toBe(200);
    expect(list.json).toEqual(await atlas.handle('tools/list', {}));
  });

  it('answers GET /openapi.json with the document, naming the server as the client reached it, and GET /docs with the Swagger UI page under its policy', async () => {
    const doc = await ask(s.port, 'GET', '/openapi.json');
    expect(doc.status).toBe(200);
    expect(doc.json).toEqual(openapiOf(versionOf(), { server: `http://127.0.0.1:${String(s.port)}`, tokenRequired: false }));
    const page = await ask(s.port, 'GET', '/docs');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(page.headers['content-security-policy']).toBe(DOCS_CSP);
    expect(page.text).toBe(docsHtml(false));
    expect((await ask(s.port, 'POST', '/docs', JSON_TYPE, '{}')).status).toBe(405);
  });

  it('calls a tool with a POSTed JSON object, and logs one line without the body', async () => {
    const a = await post(s.port, 'atlas_find', { q: 'threads hang dependency', lane: 'keyword', limit: 2 }, { 'content-type': 'application/json; charset=utf-8' });
    expect(a.status).toBe(200);
    const envelope = JSON.parse(textOf(a)) as { lane: string; hits: unknown[] };
    expect(envelope.lane).toBe('keyword');
    expect(envelope.hits.length).toBeGreaterThan(0);
    expect(envelope.hits.length).toBeLessThanOrEqual(2);
    await vi.waitFor(() => expect(s.lines.at(-1)).toMatch(/^http: POST \/tools\/atlas_find 200 \d+ms$/));
  });

  it('calls a tool with GET, each query value typed as the tool\'s schema types it', async () => {
    const a = await ask(s.port, 'GET', '/tools/atlas_find?q=threads+hang+dependency&limit=1&lane=keyword&fields=name,tags');
    expect(a.status).toBe(200);
    const envelope = JSON.parse(textOf(a)) as { hits: Record<string, unknown>[] };
    expect(envelope.hits).toHaveLength(1);
    expect(Object.keys(envelope.hits[0] as object)).toEqual(['id', 'kind', 'essence', 'why', 'doc', 'name', 'tags']);
    const id = (envelope.hits[0] as { id: string }).id;
    const page = await ask(s.port, 'GET', `/tools/atlas_get?id=${id}&block=usage&json=true`);
    expect(page.status, page.text).toBe(200);
    expect((JSON.parse(textOf(page)) as { id: string }).id).toBe(id);
    await vi.waitFor(() => expect(s.lines.at(-1)).toMatch(/^http: GET \/tools\/atlas_get 200 \d+ms$/));
    expect((await ask(s.port, 'GET', '/tools/atlas_ls')).status).toBe(200);
  });

  it('answers 422 with the ToolResult when the knowledge base refuses the call', async () => {
    const a = await post(s.port, 'atlas_get', { id: 'no-such-page' });
    expect(a.status).toBe(422);
    expect((a.json as ToolResult).isError).toBe(true);
    expect(textOf(a)).toContain('no-such-page');
  });

  it('answers 400 for arguments that do not fit, a body that is not JSON or not one object, and a root or store asked for', async () => {
    const cases: [Promise<Answer>, number, RegExp][] = [
      [post(s.port, 'atlas_find', {}), -32602, /missing argument "q"/],
      [ask(s.port, 'GET', '/tools/atlas_find?q=x&limit=many'), -32602, /"limit" is an integer/],
      [ask(s.port, 'GET', '/tools/atlas_get?id=x&json=maybe'), -32602, /"json" is a boolean/],
      [ask(s.port, 'POST', '/tools/atlas_find', JSON_TYPE, '{"q": '), -32700, /not JSON/],
      [ask(s.port, 'POST', '/tools/atlas_find', JSON_TYPE, ''), -32700, /not JSON/],
      [ask(s.port, 'POST', '/tools/atlas_find', JSON_TYPE, '[1]'), -32602, /one JSON object/],
      [ask(s.port, 'POST', '/tools/atlas_find', JSON_TYPE, 'null'), -32602, /one JSON object/],
      [post(s.port, 'atlas_find', { q: 'x', root: '/etc' }), -32602, /unknown argument "root"/],
      [ask(s.port, 'GET', '/tools/atlas_find?q=x&store=sqlite:/tmp/x'), -32602, /unknown argument "store"/],
    ];
    for (const [pending, code, message] of cases) {
      const a = await pending;
      expect(a.status, message.source).toBe(400);
      expect((a.json as { error: { code: number } }).error.code, message.source).toBe(code);
      expect((a.json as { error: { message: string } }).error.message).toMatch(message);
    }
    expect(atlas.root).toBe(sb.dir);
  });

  it('answers 400 for a body nested deeper than MAX_DEPTH, and reads one that is not', async () => {
    const nest = (n: number): string => `{"q":"x","fields":${'['.repeat(n - 1)}${']'.repeat(n - 1)}}`;
    const deep = await ask(s.port, 'POST', '/tools/atlas_find', JSON_TYPE, nest(MAX_DEPTH + 1));
    expect(deep.status).toBe(400);
    expect(deep.json).toEqual({ error: { code: -32600, message: `the body nests deeper than ${String(MAX_DEPTH)}` } });
    const flat = await ask(s.port, 'POST', '/tools/atlas_find', JSON_TYPE, nest(MAX_DEPTH));
    expect(flat.status).toBe(400);
    expect((flat.json as { error: { code: number } }).error.code).toBe(-32602);
  });

  it('answers 404 for an unknown path or tool, and 405 with Allow for a method the route does not take', async () => {
    expect((await ask(s.port, 'GET', '/nowhere')).status).toBe(404);
    const tool = await ask(s.port, 'GET', '/tools/atlas_nope');
    expect(tool.status).toBe(404);
    expect(tool.json).toEqual({ error: { code: -32601, message: 'no tool atlas_nope; GET /tools lists them' } });
    const root = await ask(s.port, 'DELETE', '/');
    expect([root.status, root.headers['allow']]).toEqual([405, 'GET']);
    const call = await ask(s.port, 'PUT', '/tools/atlas_find', JSON_TYPE, '{}');
    expect([call.status, call.headers['allow']]).toEqual([405, 'GET, POST']);
    const preflight = await ask(s.port, 'OPTIONS', '/healthz');
    expect(preflight.status).toBe(405);
  });

  it('answers 415 for a POST that is not application/json', async () => {
    for (const headers of [{ 'content-type': 'text/plain' }, { 'content-type': 'application/jsonp' }, {}]) {
      const a = await ask(s.port, 'POST', '/tools/atlas_find', headers, '{"q":"x"}');
      expect(a.status, JSON.stringify(headers)).toBe(415);
    }
  });

  it('answers 414 for a target over MAX_URL_BYTES', async () => {
    const a = await ask(s.port, 'GET', `/tools/atlas_find?q=${'x'.repeat(MAX_URL_BYTES)}`);
    expect(a.status).toBe(414);
  });

  it('answers 413 for a content-length over MAX_BODY_BYTES, and closes the socket', async () => {
    const closed = new Promise<Answer>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: s.port, method: 'POST', path: '/tools/atlas_find', headers: { ...JSON_TYPE, 'content-length': String(MAX_BODY_BYTES + 1) }, agent: false },
        (res) => {
          void readAll(res).then((a) => res.socket.once('close', () => resolve(a)));
        },
      );
      req.on('error', reject);
      req.write('{"q":');
    });
    const a = await closed;
    expect(a.status).toBe(413);
  });

  it('answers 413 for a streamed body that grows past MAX_BODY_BYTES, and closes the socket once the client has sent it', async () => {
    const a = await new Promise<Answer>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: s.port, method: 'POST', path: '/tools/atlas_find', headers: JSON_TYPE, agent: false }, (res) => {
        void readAll(res).then((answer) => res.socket.once('close', () => resolve(answer)));
      });
      req.on('error', reject);
      req.write(Buffer.alloc(MAX_BODY_BYTES / 2, 0x20));
      req.end(Buffer.alloc(MAX_BODY_BYTES, 0x20));
    });
    expect(a.status).toBe(413);
    expect((a.json as { error: { message: string } }).error.message).toBe(`the body is over ${String(MAX_BODY_BYTES)} bytes`);
  });

  it('answers nothing to a client that goes away mid-body, and still logs the request', async () => {
    const before = s.lines.length;
    const req = http.request({ host: '127.0.0.1', port: s.port, method: 'POST', path: '/tools/atlas_find', headers: { ...JSON_TYPE, 'content-length': '100' }, agent: false });
    req.on('error', () => undefined);
    req.write('{"q":');
    await new Promise((r) => setTimeout(r, 50));
    req.destroy();
    await vi.waitFor(() => expect(s.lines.length).toBe(before + 1));
  });
});

describe('POST /mcp', () => {
  let s: Running;
  beforeAll(async () => {
    s = await start();
  });
  afterAll(() => s.close());
  const send = (port: number, body: unknown, headers: http.OutgoingHttpHeaders = {}): Promise<Answer> =>
    ask(port, 'POST', '/mcp', { ...JSON_TYPE, accept: 'application/json, text/event-stream', ...headers }, typeof body === 'string' ? body : JSON.stringify(body));
  const request = (id: number, method: string, params?: unknown): unknown => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
  const calling = (id: number, name: string, args: unknown): unknown => request(id, 'tools/call', { name, arguments: args });

  it('answers the handshake, a ping, the list and a call as the stdio server does, 200 with the JSON-RPC response', async () => {
    const init = await send(s.port, request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } }));
    expect(init.status).toBe(200);
    expect(init.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(init.json).toEqual({ jsonrpc: '2.0', id: 1, result: await atlas.handle('initialize', { protocolVersion: '2025-06-18' }) });
    expect((await send(s.port, request(2, 'ping'), { 'mcp-protocol-version': '2025-06-18' })).json).toEqual({ jsonrpc: '2.0', id: 2, result: {} });
    expect((await send(s.port, request(3, 'tools/list'))).json).toEqual({ jsonrpc: '2.0', id: 3, result: await atlas.handle('tools/list', {}) });
    const params = { name: 'atlas_find', arguments: { q: 'threads hang dependency' } };
    const found = await send(s.port, request(4, 'tools/call', params));
    expect(found.json).toEqual({ jsonrpc: '2.0', id: 4, result: await atlas.handle('tools/call', params) });
    await vi.waitFor(() => expect(s.lines.at(-1)).toMatch(/^http: POST \/mcp 200 \d+ms$/));
  });

  it('answers a refusal, arguments that do not fit, an unknown tool and an unknown method with 200, as MCP says each', async () => {
    expect((await send(s.port, calling(1, 'atlas_get', { id: 'no-such-page' }))).json).toMatchObject({ id: 1, result: { isError: true } });
    expect((await send(s.port, calling(2, 'atlas_get', {}))).json).toMatchObject({ id: 2, result: { isError: true, content: [{ text: 'atlas_get: missing argument "id"' }] } });
    for (const [body, code] of [[calling(3, 'atlas_nope', {}), -32602], [request(3, 'tools/call'), -32602], [request(3, 'resources/list'), -32601]] as const) {
      const a = await send(s.port, body);
      expect([a.status, a.json]).toEqual([200, { jsonrpc: '2.0', id: 3, error: { code, message: expect.any(String) as string } }]);
    }
  });

  it('answers a notification and a response with 202 and no body', async () => {
    for (const body of [{ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }, { jsonrpc: '2.0', method: 'nope' }, { jsonrpc: '2.0', id: 1, result: {} }]) {
      const a = await send(s.port, body);
      expect([a.status, a.text], JSON.stringify(body)).toEqual([202, '']);
    }
  });

  it('answers 400 for a body that is no message, and for a protocol version it does not know', async () => {
    const cases: [unknown, number][] = [['{"jsonrpc": ', -32700], ['[]', -32600], [{ id: 1 }, -32600], [{ jsonrpc: '2.0', id: {}, method: 'ping' }, -32600], [`${'['.repeat(MAX_DEPTH + 1)}${']'.repeat(MAX_DEPTH + 1)}`, -32600]];
    for (const [body, code] of cases) {
      const a = await send(s.port, body);
      expect(a.status, String(body)).toBe(400);
      expect(a.json, String(body)).toMatchObject({ jsonrpc: '2.0', error: { code } });
    }
    const blank = await send(s.port, ' ');
    expect([blank.status, blank.json]).toEqual([400, { error: { code: -32700, message: 'the body is not JSON' } }]);
    const old = await send(s.port, request(1, 'ping'), { 'mcp-protocol-version': '1999-01-01' });
    expect(old.status).toBe(400);
    expect((old.json as { error: { message: string } }).error.message).toMatch(/^MCP-Protocol-Version 1999-01-01 is not one this server speaks: 2024-11-05, /);
  });

  it('takes POST alone, as JSON, under the body cap, from an allowed Origin and with the token', async () => {
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const a = await ask(s.port, method, '/mcp');
      expect([a.status, a.headers['allow']], method).toEqual([405, 'POST']);
    }
    expect((await send(s.port, request(1, 'ping'), { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await send(s.port, ' '.repeat(MAX_BODY_BYTES + 1))).status).toBe(413);
    expect((await send(s.port, request(1, 'ping'), { origin: 'http://evil.example' })).status).toBe(403);
    expect((await send(s.port, request(1, 'ping'), { host: 'evil.example' })).status).toBe(400);
    const locked = await start({ token: 'tok' });
    try {
      expect((await send(locked.port, request(1, 'ping'))).status).toBe(401);
      expect((await send(locked.port, request(1, 'ping'), { authorization: 'Bearer tok' })).status).toBe(200);
    } finally {
      await locked.close();
    }
  });

  it('answers a call past MAX_IN_FLIGHT with 429, and a ping meanwhile', async () => {
    const gates: (() => void)[] = [];
    const slow = new Atlas(sb.dir, {}, () => undefined);
    slow.call = () => new Promise((resolve) => void gates.push(() => resolve({ content: [{ type: 'text', text: '{}' }] })));
    const t = await start({}, slow);
    try {
      const running = Array.from({ length: MAX_IN_FLIGHT }, (_, i) => send(t.port, calling(i, 'atlas_ls', {})));
      await vi.waitFor(() => expect(gates).toHaveLength(MAX_IN_FLIGHT));
      const more = await send(t.port, calling(9, 'atlas_ls', {}));
      expect([more.status, more.headers['retry-after']]).toEqual([429, '1']);
      expect(more.json).toEqual({ jsonrpc: '2.0', id: 9, error: { code: -32603, message: `${String(MAX_IN_FLIGHT)} calls are running; try again` } });
      expect((await send(t.port, request(10, 'ping'))).status).toBe(200);
      for (const open of gates) open();
      for (const a of await Promise.all(running)) expect(a.status).toBe(200);
      const next = send(t.port, calling(11, 'atlas_ls', {}));
      await vi.waitFor(() => expect(gates).toHaveLength(MAX_IN_FLIGHT + 1));
      gates.at(-1)?.();
      expect((await next).status).toBe(200);
    } finally {
      await t.close();
    }
  });

  it('answers a crash with -32603 and its message on stderr alone', async () => {
    const broken = new Atlas(sb.dir, {}, () => undefined);
    broken.call = () => Promise.reject(new Error('/home/x: boom'));
    const t = await start({}, broken);
    try {
      expect((await send(t.port, calling(1, 'atlas_ls', {}))).json).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'internal error' } });
      expect(t.lines).toContain('http: tools/call failed: /home/x: boom');
    } finally {
      await t.close();
    }
  });

  it('lists and calls atlas_reindex only with a token, and answers one past its time while it runs on', async () => {
    const env = { ATLAS_RAG_STORE: 'file:tmp/mcp-http.json', ATLAS_RAG_EMBED: 'hash' };
    const writer = new Atlas(sb.dir, env, () => undefined);
    const names = async (port: number, headers = {}): Promise<string[]> => ((await send(port, request(1, 'tools/list'), headers)).json as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    const BEARER = { authorization: 'Bearer tok' };
    const open = await start({}, writer);
    const locked = await start({ token: 'tok' }, writer);
    try {
      expect(await names(open.port)).not.toContain('atlas_reindex');
      expect(((await ask(open.port, 'GET', '/tools')).json as { tools: { name: string }[] }).tools.map((t) => t.name)).not.toContain('atlas_reindex');
      expect((await send(open.port, calling(2, 'atlas_reindex', { dry: true }))).json).toEqual({
        jsonrpc: '2.0',
        id: 2,
        result: { content: [{ type: 'text', text: 'atlas_reindex writes the vector store and needs a server started with ATLAS_HTTP_TOKEN' }], isError: true },
      });
      expect(await names(locked.port, BEARER)).toContain('atlas_reindex');
      expect((await send(locked.port, calling(3, 'atlas_reindex', { dry: true }), BEARER)).json).toMatchObject({ id: 3, result: { structuredContent: { fresh: false } } });
    } finally {
      await open.close();
      await locked.close();
    }
    let end: () => void = () => undefined;
    writer.call = () => new Promise((resolve) => void (end = () => resolve({ content: [{ type: 'text', text: '{}' }] })));
    const brief = await start({ token: 'tok', reindexTimeoutMs: 20 }, writer);
    try {
      expect((await send(brief.port, calling(4, 'atlas_reindex', {}), BEARER)).json).toMatchObject({ id: 4, error: { code: -32603, message: expect.stringContaining('did not finish within 0.02 s') as string } });
    } finally {
      end();
      await brief.close();
    }
  });
});

describe('the security checks', () => {
  it('answers 400 for a Host that names another server, and takes localhost and the loopback names', async () => {
    const s = await start();
    try {
      const bad = await ask(s.port, 'GET', '/healthz', { host: 'evil.example:8787' });
      expect(bad.status).toBe(400);
      expect(bad.json).toEqual({ error: { code: -32600, message: 'the Host header does not name this server' } });
      for (const host of ['localhost', `localhost:${String(s.port)}`, '127.0.0.1', '[::1]:9']) expect((await ask(s.port, 'GET', '/healthz', { host })).status, host).toBe(200);
    } finally {
      await s.close();
    }
  });

  it('holds a Host to the bound name, any port, with no header refused and a wildcard bind taking any', () => {
    expect(hostAllowed('10.0.0.5', '10.0.0.5:8787')).toBe(true);
    expect(hostAllowed('10.0.0.5', 'LOCALHOST')).toBe(true);
    expect(hostAllowed('10.0.0.5', '127.0.0.1')).toBe(false);
    expect(hostAllowed('10.0.0.5', 'evil.example')).toBe(false);
    expect(hostAllowed('::1', '[::1]:8787')).toBe(true);
    expect(hostAllowed('127.0.0.1', undefined)).toBe(false);
    expect(hostAllowed('0.0.0.0', 'anything.example')).toBe(true);
    expect(hostAllowed('::', undefined)).toBe(true);
  });

  it('passes an Origin that names this server, as a same-origin POST from /docs carries, with CORS off', async () => {
    const s = await start();
    try {
      const a = await ask(s.port, 'GET', '/healthz', { origin: `http://127.0.0.1:${String(s.port)}`, host: `127.0.0.1:${String(s.port)}` });
      expect([a.status, a.headers['access-control-allow-origin']]).toEqual([200, undefined]);
    } finally {
      await s.close();
    }
  });

  it('answers 403 for an Origin, with CORS off, and sends no CORS header', async () => {
    const s = await start();
    try {
      const a = await ask(s.port, 'GET', '/healthz', { origin: 'http://evil.example' });
      expect(a.status).toBe(403);
      expect(a.headers['access-control-allow-origin']).toBeUndefined();
      expect(a.json).toEqual({ error: { code: -32600, message: 'origin http://evil.example is not allowed' } });
    } finally {
      await s.close();
    }
  });

  it('answers CORS for the listed origins alone, preflight 204, and 403 for any other', async () => {
    const s = await start({ cors: ['http://app.example', 'http://other.example'] });
    try {
      const ok = await ask(s.port, 'GET', '/healthz', { origin: 'http://app.example' });
      expect([ok.status, ok.headers['access-control-allow-origin'], ok.headers['vary']]).toEqual([200, 'http://app.example', 'Origin']);
      const pre = await ask(s.port, 'OPTIONS', '/tools/atlas_find', { origin: 'http://other.example', 'access-control-request-method': 'POST' });
      expect(pre.status).toBe(204);
      expect(pre.text).toBe('');
      expect(pre.headers['access-control-allow-origin']).toBe('http://other.example');
      expect(pre.headers['access-control-allow-methods']).toBe('GET, POST, OPTIONS');
      expect(pre.headers['access-control-allow-headers']).toBe('authorization, content-type, mcp-protocol-version');
      const evil = await ask(s.port, 'OPTIONS', '/tools/atlas_find', { origin: 'http://evil.example' });
      expect([evil.status, evil.headers['access-control-allow-origin']]).toEqual([403, undefined]);
    } finally {
      await s.close();
    }
  });

  it('answers GET /openapi.json and /docs without the token when no Origin is sent, as a browser opening the page does, and asks for it otherwise', async () => {
    const s = await start({ token: 'tok', cors: ['http://localhost:5173'] });
    try {
      const doc = await ask(s.port, 'GET', '/openapi.json');
      expect(doc.status).toBe(200);
      expect((doc.json as { security: unknown }).security).toEqual([{ bearer: [] }]);
      const page = await ask(s.port, 'GET', '/docs');
      expect(page.status).toBe(200);
      expect(page.text).toBe(docsHtml(true));
      expect((await ask(s.port, 'GET', '/openapi.json', { origin: 'http://localhost:5173' })).status).toBe(401);
      expect((await ask(s.port, 'GET', '/docs', { origin: 'http://evil.example' })).status).toBe(403);
      expect((await ask(s.port, 'GET', '/healthz')).status).toBe(401);
    } finally {
      await s.close();
    }
  });

  it('answers 401 without the bearer token or with another, 200 with it in any scheme case, and never logs it', async () => {
    const token = 's3cret-token-value';
    const s = await start({ token, logBodies: true });
    try {
      for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: `Basic ${token}` }, { authorization: 'Bearer ' }]) {
        const a = await ask(s.port, 'GET', '/healthz', headers);
        expect(a.status, JSON.stringify(headers)).toBe(401);
        expect(a.headers['www-authenticate']).toBe('Bearer');
      }
      expect((await ask(s.port, 'GET', '/healthz', { authorization: `Bearer ${token}` })).status).toBe(200);
      expect((await ask(s.port, 'GET', '/healthz', { authorization: `bearer ${token}` })).status).toBe(200);
      expect((await post(s.port, 'atlas_find', { q: 'threads', lane: 'keyword' }, { authorization: `Bearer ${token}` })).status).toBe(200);
      await vi.waitFor(() => expect(s.lines).toHaveLength(7));
      expect(s.lines.join('\n')).not.toContain(token);
    } finally {
      await s.close();
    }
  });

  it('compares a bearer token in constant time over hashes, so a length tells nothing', () => {
    expect(bearerMatches('abc', 'Bearer abc')).toBe(true);
    expect(bearerMatches('abc', 'Bearer abcd')).toBe(false);
    expect(bearerMatches('abc', undefined)).toBe(false);
  });

  it('reads the Bearer scheme in any case, as RFC 9110 does, and the token exactly', () => {
    expect(bearerMatches('abc', 'bearer abc')).toBe(true);
    expect(bearerMatches('abc', 'BEARER abc')).toBe(true);
    expect(bearerMatches('abc', 'bearer ABC')).toBe(false);
    expect(bearerMatches('abc', 'Bearerabc')).toBe(false);
  });

  it('logs the query and the body only under logBodies', async () => {
    const quiet = await start();
    const loud = await start({ logBodies: true });
    try {
      for (const s of [quiet, loud]) {
        await ask(s.port, 'GET', '/tools/atlas_find?q=secret+words&lane=keyword');
        await post(s.port, 'atlas_find', { q: 'private question', lane: 'keyword' });
      }
      await vi.waitFor(() => expect([quiet.lines.length, loud.lines.length]).toEqual([2, 2]));
      expect(quiet.lines.join('\n')).not.toMatch(/secret|private/);
      expect(loud.lines[0]).toMatch(/^http: GET \/tools\/atlas_find\?q=secret\+words&lane=keyword 200 \d+ms$/);
      expect(loud.lines[1]).toMatch(/^http: POST \/tools\/atlas_find {"q":"private question","lane":"keyword"} 200 \d+ms$/);
    } finally {
      await quiet.close();
      await loud.close();
    }
  });

  it('logs a body over MAX_LOGGED_BODY_BYTES cut there, with an ellipsis', async () => {
    const s = await start({ logBodies: true });
    try {
      const body = JSON.stringify({ q: `${'a'.repeat(MAX_LOGGED_BODY_BYTES)}TAIL` });
      await ask(s.port, 'POST', '/tools/atlas_find', JSON_TYPE, body);
      await vi.waitFor(() => expect(s.lines).toHaveLength(1));
      expect(s.lines[0]).toMatch(/^http: POST \/tools\/atlas_find \S+… \d{3} \d+ms$/);
      expect(s.lines[0]).toContain(`http: POST /tools/atlas_find ${body.slice(0, MAX_LOGGED_BODY_BYTES)}… `);
      expect(s.lines[0]).not.toContain('TAIL');
    } finally {
      await s.close();
    }
  });

  it('answers 429 with Retry-After past MAX_IN_FLIGHT calls at once', async () => {
    const slow = new Atlas(sb.dir, {}, () => undefined);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const call = vi.spyOn(slow, 'call').mockImplementation(async () => {
      await gate;
      return { content: [{ type: 'text', text: 'slow' }] };
    });
    const s = await start({}, slow);
    try {
      const first = Array.from({ length: MAX_IN_FLIGHT }, () => post(s.port, 'atlas_find', { q: 'x' }));
      await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(MAX_IN_FLIGHT));
      const busy = await post(s.port, 'atlas_find', { q: 'x' });
      expect([busy.status, busy.headers['retry-after']]).toEqual([429, '1']);
      release();
      expect((await Promise.all(first)).map((a) => a.status)).toEqual(Array.from({ length: MAX_IN_FLIGHT }, () => 200));
      expect((await post(s.port, 'atlas_find', { q: 'x' })).status).toBe(200);
    } finally {
      await s.close();
    }
  });

  it('drops the read calls of clients that have gone and gives their slots back, and lets a write run on', async () => {
    const slow = new Atlas(sb.dir, { ATLAS_RAG_STORE: 'file:tmp/none.json' }, () => undefined);
    const heard: { name: string; signal: AbortSignal }[] = [];
    vi.spyOn(slow, 'call').mockImplementation((params, caller) => {
      const { signal } = caller as Caller;
      heard.push({ name: (params as { name: string }).name, signal });
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ content: [{ type: 'text', text: 'dropped' }] })));
    });
    const auth = { authorization: 'Bearer t' };
    const s = await start({ token: 't' }, slow);
    const sent = (target: string, body: unknown): http.ClientRequest => {
      const req = http.request({ host: '127.0.0.1', port: s.port, method: 'POST', path: target, headers: { ...JSON_TYPE, ...auth }, agent: false });
      req.on('error', () => undefined);
      req.end(JSON.stringify(body));
      return req;
    };
    try {
      const write = sent('/tools/atlas_reindex', {});
      const reads = [sent('/tools/atlas_find', { q: 'x' }), sent('/tools/atlas_find', { q: 'y' }), sent('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'atlas_find', arguments: { q: 'z' } } })];
      await vi.waitFor(() => expect(heard).toHaveLength(MAX_IN_FLIGHT));
      for (const r of [write, ...reads]) r.destroy();
      await vi.waitFor(() => expect(heard.filter((h) => h.signal.aborted).map((h) => h.name)).toEqual(['atlas_find', 'atlas_find', 'atlas_find']));
      const next = sent('/tools/atlas_find', { q: 'w' });
      await vi.waitFor(() => expect(heard).toHaveLength(MAX_IN_FLIGHT + 1));
      next.destroy();
      expect(heard.find((h) => h.name === 'atlas_reindex')?.signal.aborted).toBe(false);
    } finally {
      await s.close();
    }
  });

  it('holds no slot while a body arrives, and counts the slots again once it has', async () => {
    const slow = new Atlas(sb.dir, {}, () => undefined);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const call = vi.spyOn(slow, 'call').mockImplementation(async () => {
      await gate;
      return { content: [{ type: 'text', text: 'slow' }] };
    });
    const s = await start({}, slow);
    try {
      const body = '{"q":"x"}';
      let sending: http.ClientRequest | undefined;
      const late = new Promise<Answer>((resolve, reject) => {
        sending = http.request({ host: '127.0.0.1', port: s.port, method: 'POST', path: '/tools/atlas_find', headers: { ...JSON_TYPE, 'content-length': String(body.length) }, agent: false }, (res) => void readAll(res).then(resolve));
        sending.on('error', reject);
        sending.write(body.slice(0, 3));
      });
      await new Promise((r) => setTimeout(r, 50));
      const first = Array.from({ length: MAX_IN_FLIGHT }, () => post(s.port, 'atlas_find', { q: 'x' }));
      await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(MAX_IN_FLIGHT));
      (sending as http.ClientRequest).end(body.slice(3));
      const busy = await late;
      expect([busy.status, busy.headers['retry-after']]).toEqual([429, '1']);
      expect(busy.json).toEqual({ error: { code: -32603, message: `${String(MAX_IN_FLIGHT)} calls are running; try again` } });
      release();
      expect((await Promise.all(first)).map((a) => a.status)).toEqual(Array.from({ length: MAX_IN_FLIGHT }, () => 200));
    } finally {
      await s.close();
    }
  });

  it('answers 500 internal error when the tool list crashes, its message on stderr alone', async () => {
    const broken = new Atlas(sb.dir, {}, () => undefined);
    vi.spyOn(broken, 'handle').mockRejectedValueOnce(new Error('list on fire')).mockRejectedValueOnce('a list string');
    const s = await start({}, broken);
    try {
      for (const said of ['list on fire', 'a list string']) {
        const a = await ask(s.port, 'GET', '/tools');
        expect(a.status).toBe(500);
        expect(a.json).toEqual({ error: { code: -32603, message: 'internal error' } });
        expect(s.lines).toContain(`http: internal error on tools/list: ${said}`);
      }
    } finally {
      await s.close();
    }
  });

  it('answers 500 internal error for a crash, a KbError thrown past the call included, its message on stderr alone', async () => {
    const broken = new Atlas(sb.dir, {}, () => undefined);
    const thrown = [new Error('disk on fire'), 'a string', new KbUsageError('bad flag'), new KbError('no page'), new ReindexRefusal(`${LOCK_HELD}x.lock`)];
    const call = vi.spyOn(broken, 'call');
    for (const e of thrown) call.mockRejectedValueOnce(e);
    const s = await start({}, broken);
    try {
      for (const said of ['disk on fire', 'a string', 'bad flag', 'no page', `${LOCK_HELD}x.lock`]) {
        const a = await post(s.port, 'atlas_find', { q: 'x' });
        expect(a.status).toBe(500);
        expect(a.json).toEqual({ error: { code: -32603, message: 'internal error' } });
        expect(s.lines).toContain(`http: internal error on atlas_find: ${said}`);
      }
      expect(call).toHaveBeenCalledTimes(thrown.length);
    } finally {
      await s.close();
    }
  });

  it('sets the request, header and keep-alive timeouts', () => {
    const server = createHttpServer(atlas, { host: '127.0.0.1', token: null, cors: [], logBodies: false, log: () => undefined });
    expect([server.requestTimeout, server.headersTimeout, server.keepAliveTimeout]).toEqual([30_000, 10_000, 5_000]);
  });
});

describe('the tool that writes', () => {
  const writer = (): Atlas => new Atlas(sb.dir, { ATLAS_RAG_STORE: 'file:tmp/http-store.json', ATLAS_RAG_EMBED: 'hash' }, () => undefined);
  const BEARER = { authorization: 'Bearer tok' };

  it('answers 403 without ATLAS_HTTP_TOKEN, even on loopback, and 405 with Allow: POST on GET', async () => {
    const s = await start({}, writer());
    try {
      const refused = await post(s.port, 'atlas_reindex', { dry: true });
      expect(refused.status).toBe(403);
      expect(refused.json).toEqual({ error: { code: -32600, message: 'atlas_reindex writes the vector store and needs a server started with ATLAS_HTTP_TOKEN' } });
      const get = await ask(s.port, 'GET', '/tools/atlas_reindex?dry=true');
      expect([get.status, get.headers['allow']]).toEqual([405, 'POST']);
      expect(sb.exists('tmp/http-store.json')).toBe(false);
    } finally {
      await s.close();
    }
  });

  it('reindexes with the token, answers 409 with the ToolResult while another holds the lock, and 422 for another refusal', async () => {
    const s = await start({ token: 'tok' }, writer());
    try {
      const done = await post(s.port, 'atlas_reindex', { ids: ['breaker'] }, BEARER);
      expect(done.status, done.text).toBe(200);
      expect(JSON.parse(textOf(done))).toMatchObject({ store: 'file:tmp/http-store.json', embedder: 'hash', removed: 0 });
      sb.write('tmp/http-store.json.lock', `${String(process.ppid)}\n`);
      const busy = await post(s.port, 'atlas_reindex', { dry: true }, BEARER);
      expect(busy.status).toBe(409);
      expect(busy.json).toEqual({ content: [{ type: 'text', text: `another reindex holds tmp/http-store.json.lock (pid ${String(process.ppid)}); try again when it finishes` }], isError: true });
      sb.rm('tmp/http-store.json.lock');
      const unknown = await post(s.port, 'atlas_reindex', { ids: ['nope'] }, BEARER);
      expect([unknown.status, textOf(unknown)]).toEqual([422, 'unknown id: nope']);
    } finally {
      await s.close();
    }
  });

  it('answers 503 past its own timeout while the reindex runs on', async () => {
    const a = writer();
    let finish: (r: ToolResult) => void = () => undefined;
    vi.spyOn(a, 'call').mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const s = await start({ token: 'tok', reindexTimeoutMs: 20 }, a);
    try {
      const late = await post(s.port, 'atlas_reindex', { dry: true }, BEARER);
      expect(late.status).toBe(503);
      expect(late.json).toEqual({ error: { code: -32603, message: 'atlas_reindex did not finish within 0.02 s; it runs on and holds the store\'s lock until it ends' } });
      finish({ content: [{ type: 'text', text: '{}' }] });
    } finally {
      await s.close();
    }
  });

  it('keeps the slot of a reindex answered 503 until the reindex ends', async () => {
    const a = writer();
    let finish: (r: ToolResult) => void = () => undefined;
    const reindexing = new Promise<ToolResult>((resolve) => (finish = resolve));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const call = vi.spyOn(a, 'call').mockImplementation(async (params: unknown) => {
      if ((params as { name: string }).name === 'atlas_reindex') return reindexing;
      await gate;
      return { content: [{ type: 'text', text: 'slow' }] };
    });
    const s = await start({ token: 'tok', reindexTimeoutMs: 20 }, a);
    try {
      expect((await post(s.port, 'atlas_reindex', { dry: true }, BEARER)).status).toBe(503);
      const others = Array.from({ length: MAX_IN_FLIGHT - 1 }, () => post(s.port, 'atlas_find', { q: 'x' }, BEARER));
      await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(MAX_IN_FLIGHT));
      expect((await post(s.port, 'atlas_find', { q: 'x' }, BEARER)).status).toBe(429);
      finish({ content: [{ type: 'text', text: '{}' }] });
      await reindexing;
      const next = post(s.port, 'atlas_find', { q: 'x' }, BEARER);
      await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(MAX_IN_FLIGHT + 1));
      release();
      expect((await Promise.all([...others, next])).map((x) => x.status)).toEqual(Array.from({ length: MAX_IN_FLIGHT }, () => 200));
    } finally {
      await s.close();
    }
  });
});

describe('the helpers', () => {
  it('types a query by the tool\'s schema and keeps what does not fit as text', () => {
    const find = TOOLS.find((t) => t.name === 'atlas_find') as (typeof TOOLS)[number];
    expect(coerce(find, new URLSearchParams('q=a+b&limit=3&fields=name,,+tags+&extra=1&limit2=x'))).toEqual({ q: 'a b', limit: 3, fields: ['name', 'tags'], extra: '1', limit2: 'x' });
    expect(coerce(find, new URLSearchParams('limit=-2&__proto__=x'))).toEqual(JSON.parse('{"limit":-2,"__proto__":"x"}'));
    const get = TOOLS.find((t) => t.name === 'atlas_get') as (typeof TOOLS)[number];
    expect(coerce(get, new URLSearchParams('json=false'))).toEqual({ json: false });
  });
});

describe('serveHttp and main', () => {
  async function serving(argv: readonly string[], env: NodeJS.ProcessEnv = {}): Promise<{ port: number; done: Promise<number>; err: () => string }> {
    const err = sink();
    const done = serveHttp(argv, { stdout: sink().stream, stderr: err.stream }, env);
    await vi.waitFor(() => expect(err.text()).toMatch(/at http:\/\//));
    const port = Number(/:(\d+)\/mcp\n/.exec(err.text())?.[1]);
    return { port, done, err: err.text };
  }

  it('serves from --root, then closes on SIGTERM and on SIGINT with exit 0', async () => {
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      const before = process.listenerCount(signal);
      const run = await serving(['--root', sb.dir, '--port', '0']);
      expect(run.err()).toBe(`http: serving ${sb.dir} at http://127.0.0.1:${String(run.port)}, and MCP at http://127.0.0.1:${String(run.port)}/mcp\n`);
      expect((await ask(run.port, 'GET', '/healthz')).status).toBe(200);
      expect(process.listenerCount(signal)).toBe(before + 1);
      process.emit(signal, signal);
      expect(await run.done).toBe(0);
      expect(process.listenerCount(signal)).toBe(before);
    }
  });

  it('reads KB_ROOT and the ATLAS_HTTP_ variables, a flag beating its variable', async () => {
    const run = await serving(['--host', '127.0.0.1', '--port', '0'], {
      KB_ROOT: sb.dir,
      ATLAS_HTTP_HOST: '0.0.0.0',
      ATLAS_HTTP_PORT: 'not a port',
      ATLAS_HTTP_TOKEN: 'tok',
      ATLAS_HTTP_CORS: ' http://app.example ,,',
      ATLAS_HTTP_LOG: 'bodies',
      ATLAS_HTTP_REINDEX_TIMEOUT: '900',
    });
    expect((await ask(run.port, 'GET', '/healthz')).status).toBe(401);
    const ok = await ask(run.port, 'GET', '/healthz?probe=1', { authorization: 'Bearer tok', origin: 'http://app.example' });
    expect([ok.status, ok.headers['access-control-allow-origin']]).toEqual([200, 'http://app.example']);
    await vi.waitFor(() => expect(run.err()).toContain('http: GET /healthz?probe=1 200'));
    process.emit('SIGTERM', 'SIGTERM');
    expect(await run.done).toBe(0);
  });

  it('serves an IPv6 loopback with the address in brackets, taking ATLAS_HTTP_HOST and ATLAS_HTTP_PORT', async () => {
    const run = await serving([], { KB_ROOT: sb.dir, ATLAS_HTTP_HOST: '::1', ATLAS_HTTP_PORT: '0' });
    expect(run.err()).toBe(`http: serving ${sb.dir} at http://[::1]:${String(run.port)}, and MCP at http://[::1]:${String(run.port)}/mcp\n`);
    process.emit('SIGTERM', 'SIGTERM');
    expect(await run.done).toBe(0);
  });

  it('exits 1 when the port is taken', async () => {
    const taken = await start();
    try {
      const err = sink();
      expect(await serveHttp(['--root', sb.dir, '--port', String(taken.port)], { stdout: sink().stream, stderr: err.stream }, {})).toBe(1);
      expect(err.text()).toMatch(new RegExp(`^http: cannot listen on 127\\.0\\.0\\.1:${String(taken.port)}: .*EADDRINUSE`));
    } finally {
      await taken.close();
    }
  });

  it('exits 2 for a bind beyond loopback without ATLAS_HTTP_TOKEN, naming the variable', async () => {
    for (const [argv, env] of [[['--host', '0.0.0.0'], {}], [[], { ATLAS_HTTP_HOST: '192.168.1.10' }]] as const) {
      const err = sink();
      expect(await serveHttp(['--root', sb.dir, '--port', '0', ...argv], { stdout: sink().stream, stderr: err.stream }, env)).toBe(2);
      expect(err.text()).toMatch(/^http: binding .+, beyond loopback, needs ATLAS_HTTP_TOKEN\n/);
    }
  });

  it('prints the help on --help and -h, and exits 2 on misuse with the usage line', async () => {
    for (const flag of ['--help', '-h']) {
      const out = sink();
      expect(await serveHttp([flag], { stdout: out.stream, stderr: sink().stream }, {})).toBe(0);
      expect(out.text()).toBe(`${httpHelpText()}\n`);
    }
    expect(httpHelpText()).toContain('\n  ATLAS_RAG_STORE, ATLAS_RAG_EMBED  the vector store and embedder, as for the MCP server\n');
    const misuse: [readonly string[], NodeJS.ProcessEnv, string][] = [
      [['--bogus'], {}, 'unknown argument: --bogus'],
      [['--port'], {}, '--port needs a value'],
      [['--port', 'abc'], {}, 'the port is a number from 0 to 65535, not abc'],
      [['--port', '70000'], {}, 'the port is a number from 0 to 65535, not 70000'],
      [['--root', path.join(sb.dir, 'nowhere')], {}, `${path.join(sb.dir, 'nowhere')} holds no knowledge base: no docs/data/site-structure.json`],
      [[], { ATLAS_HTTP_CORS: 'http://a.example,*' }, 'ATLAS_HTTP_CORS lists origins; * is not taken'],
      [[], { ATLAS_HTTP_LOG: 'all' }, 'ATLAS_HTTP_LOG is bodies or unset, not all'],
      [[], { ATLAS_HTTP_REINDEX_TIMEOUT: '0' }, 'ATLAS_HTTP_REINDEX_TIMEOUT is a whole number of seconds from 1, not 0'],
      [[], { ATLAS_HTTP_REINDEX_TIMEOUT: '10m' }, 'ATLAS_HTTP_REINDEX_TIMEOUT is a whole number of seconds from 1, not 10m'],
    ];
    for (const [argv, env, why] of misuse) {
      const out = sink();
      const err = sink();
      expect(await serveHttp(argv, { stdout: out.stream, stderr: err.stream }, env)).toBe(2);
      expect(out.text()).toBe('');
      expect(err.text()).toBe(`http: ${why}\n${HTTP_USAGE}\n`);
    }
  });

  it('runs only as the entry point, and sets the exit code', async () => {
    const url = pathToFileURL(FILE).href;
    main(url, ['node', '/elsewhere.js']);
    main(url, ['node']);
    const before = process.exitCode;
    try {
      const out = sink();
      main(url, ['node', FILE, '--help'], { stdout: out.stream, stderr: sink().stream });
      await vi.waitFor(() => expect(out.text()).toContain('Routes:'));
      await vi.waitFor(() => expect(process.exitCode).toBe(0));
    } finally {
      process.exitCode = before;
    }
  });
});
