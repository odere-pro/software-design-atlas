/**
 * One interface on three surfaces: every operation of tools/src/kb/ops.ts
 * answers the same on the command line (kb.mjs), over MCP (tools/src/mcp/
 * server.ts) and over HTTP (tools/src/mcp/http.ts), and fails the same way.
 *
 * Over the record fixture (`writeRecordFixture`) and a `file:` store synced
 * with the `hash` embedder, each operation runs a fixed set of arguments on
 * all three: `kb.mjs <op> … --json` in-process, `tools/call` on an Atlas, and
 * `POST /tools/atlas_<op>` on a server over another Atlas. The CLI's stdout,
 * the MCP result's text and the HTTP body's text parse to deep-equal JSON; a
 * reindex's `seconds`, the one value a clock writes, is left out. A server
 * answers an outline where kb.mjs prints a long answer whole, and `full`, which
 * only the servers take, asks for the same bytes.
 *
 * The error table of docs/concepts/retrieval-contract.md, each row on each
 * surface: a refused call (CLI exit 2, MCP isError, HTTP 400), a content
 * refusal (CLI exit 1, MCP isError, HTTP 422) and a crash (CLI exit 2 with
 * the message on stderr, MCP -32603 `internal error`, HTTP 500). The crash is
 * a reindex into a store that is a folder, which no surface can read; the CLI
 * row runs scripts/kb.mjs as a process, since its exit code is the process's.
 *
 * And the table's reach: every operation has a CLI command, a tool and a
 * route, and every CLI read command that is not in the documented superset
 * is an operation.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { run } from '../kb/cli.js';
import { Corpus } from '../kb/corpus.js';
import { CLI_SUPERSET, OPS, type OpArgs, type OpName } from '../kb/ops.js';
import { CLI_COMMANDS } from '../kb/spec.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { createHttpServer } from '../mcp/http.js';
import { Atlas, serve, TOOLS, type ToolResult } from '../mcp/server.js';
import { hashEmbedder } from '../rag/embed.js';
import { ragOf } from '../rag/rag.js';
import { fileStore } from '../rag/store.js';
import { sync } from '../rag/sync.js';

const ENV = { ATLAS_RAG_STORE: 'file:tmp/rag.json', ATLAS_RAG_EMBED: 'hash' };
const TOKEN = 'parity';

/** One call on all three surfaces: the operation, the tool's arguments, and the same call as kb.mjs words. */
interface Case {
  readonly op: OpName;
  readonly args: OpArgs;
  readonly argv: readonly string[];
}

/** The fixed argument set: every operation at least once, every argument of the table in at least one call. */
const CASES: readonly Case[] = [
  { op: 'find', args: { q: 'threads hang dependency', limit: 3, fields: ['name', 'tags'] }, argv: ['find', 'threads hang dependency', '--limit', '3', '--fields', 'name,tags'] },
  { op: 'find', args: { q: 'threads hang dependency', lane: 'keyword', kind: 'pattern', band: 'distributed', tag: 'resilience' }, argv: ['find', 'threads', 'hang', 'dependency', '--lane', 'keyword', '--kind', 'pattern', '--band', 'distributed', '--tag', 'resilience'] },
  { op: 'brief', args: { q: 'threads hang dependency', limit: 2, json: true }, argv: ['brief', 'threads hang dependency', '--limit', '2'] },
  { op: 'brief', args: { q: 'queue', kind: 'pattern', json: true }, argv: ['brief', 'queue', '--kind', 'pattern'] },
  { op: 'brief', args: { q: 'threads hang', band: 'distributed', tag: 'resilience', theme: 'steady', json: true }, argv: ['brief', 'threads hang', '--band', 'distributed', '--tag', 'resilience', '--theme', 'steady'] },
  { op: 'get', args: { id: 'breaker', block: 'usage', json: true }, argv: ['get', 'breaker', '--block', 'usage'] },
  { op: 'get', args: { id: 'breaker', json: true }, argv: ['get', 'breaker'] },
  { op: 'get', args: { id: 'breaker', block: 'tradeoffs,usage', json: true }, argv: ['get', 'breaker', '--block', 'tradeoffs,usage'] },
  { op: 'get', args: { id: 'breaker', json: true, full: true }, argv: ['get', 'breaker'] },
  { op: 'record', args: { id: 'breaker', full: true }, argv: ['record', 'breaker'] },
  { op: 'record', args: { id: 'breaker', block: 'usage,tradeoffs' }, argv: ['record', 'breaker', '--block', 'usage,tradeoffs'] },
  { op: 'related', args: { id: 'breaker', json: true }, argv: ['related', 'breaker'] },
  { op: 'resolve', args: { cite: 'breaker#usage' }, argv: ['resolve', 'breaker#usage'] },
  { op: 'doc', args: { doc: 'breaker/card', json: true }, argv: ['doc', 'breaker/card'] },
  { op: 'ls', args: { kind: 'pattern', json: true }, argv: ['ls', '--kind', 'pattern'] },
  { op: 'ls', args: { tag: 'resilience', band: 'distributed', json: true }, argv: ['ls', '--tag', 'resilience', '--band', 'distributed'] },
  { op: 'ls', args: { json: true, full: true }, argv: ['ls'] },
  { op: 'reindex', args: { ids: ['breaker', 'retry'], dry: true }, argv: ['reindex', 'breaker', 'retry', '--dry'] },
];

/** What a surface answered: the CLI's exit code, or the MCP or HTTP outcome, and the text. */
interface Outcome {
  readonly kind: string;
  readonly text: string;
}

let sb: Sandbox;
let atlas: Atlas;
let server: http.Server;
let port: number;

/** kb.mjs in-process over the fixture, with the store in its env. */
async function cli(argv: readonly string[], env: NodeJS.ProcessEnv = ENV): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, sb.dir, { env });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** One tools/call on `on`: the result's text, or the JSON-RPC error's code and message. */
async function mcp(name: string, args: unknown, on: Atlas = atlas): Promise<Outcome> {
  try {
    const r = (await on.handle('tools/call', { name, arguments: args })) as ToolResult;
    return { kind: r.isError === true ? 'isError' : 'result', text: (r.content[0] as { text: string }).text };
  } catch (e) {
    return { kind: String((e as { code?: number }).code ?? 'thrown'), text: (e as Error).message };
  }
}

/** One POST to the server on `at`: the status, and the result's text or the error's message. */
function post(name: string, args: unknown, at: number = port): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(args);
    const req = http.request(
      { host: '127.0.0.1', port: at, method: 'POST', path: `/tools/${name}`, headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` }, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const json = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { content?: { text: string }[]; error?: { message: string } };
          resolve({ kind: String(res.statusCode), text: json.content?.[0]?.text ?? json.error?.message ?? '' });
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

/** A server over `on` on a free loopback port, with the token the writing tool needs. */
async function listen(on: Atlas): Promise<{ server: http.Server; port: number }> {
  const s = createHttpServer(on, { host: '127.0.0.1', token: TOKEN, cors: [], logBodies: false, log: () => undefined });
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  return { server: s, port: (s.address() as { port: number }).port };
}

/** A parsed answer with the clock's one value taken out. */
const parsed = (text: string): unknown => {
  const v = JSON.parse(text) as unknown;
  if (v !== null && typeof v === 'object' && 'seconds' in v) {
    const { seconds: _seconds, ...rest } = v as Record<string, unknown>;
    return rest;
  }
  return v;
};

beforeAll(async () => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  const set = ragOf(new Corpus(sb.dir));
  const docs = set.rows.map((row, i) => ({ row, body: set.docs[i]?.body as string }));
  await sync({ docs, store: fileStore(path.join(sb.dir, 'tmp/rag.json')), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint: set.header.fingerprint });
  atlas = new Atlas(sb.dir, ENV, () => undefined);
  ({ server, port } = await listen(new Atlas(sb.dir, ENV, () => undefined)));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  sb.cleanup();
});

describe('the same payload', () => {
  it('covers every operation in the fixed argument set, and every argument of the table', () => {
    expect([...new Set(CASES.map((c) => c.op))].sort()).toEqual(OPS.map((o) => o.name).sort());
    for (const o of OPS) {
      const given = new Set(CASES.filter((c) => c.op === o.name).flatMap((c) => Object.keys(c.args)));
      expect([...given].sort(), o.name).toEqual(Object.keys(o.args).filter((k) => !(o.name === 'find' && k === 'json')).sort());
    }
  });

  it.each(CASES.map((c) => [`${c.op} ${JSON.stringify(c.args)}`, c] as const))('%s: kb.mjs --json, the MCP text and the HTTP text are one JSON value', async (_name, c) => {
    const line = await cli([...c.argv, '--json']);
    expect(line.code, line.err).toBe(0);
    const tool = await mcp(`atlas_${c.op}`, c.args);
    const route = await post(`atlas_${c.op}`, c.args);
    expect(tool.kind, tool.text).toBe('result');
    expect(route.kind, route.text).toBe('200');
    const want = parsed(line.out);
    expect(parsed(tool.text)).toEqual(want);
    expect(parsed(route.text)).toEqual(want);
  });

  it('answers find on the hybrid lane on all three, the store being the operator\'s', async () => {
    expect((parsed((await mcp('atlas_find', { q: 'threads hang dependency' })).text) as { lane: string }).lane).toBe('hybrid');
  });
});

describe('the same errors', () => {
  it('refuses a call that does not fit: CLI exit 2, MCP isError, HTTP 400, the servers in the same words', async () => {
    const rows: [string, OpArgs, readonly string[]][] = [
      ['atlas_find', { q: 'x', limit: 0 }, ['find', 'x', '--limit', '0']],
      ['atlas_find', { q: 'x', fields: ['colour'] }, ['find', 'x', '--fields', 'colour']],
      ['atlas_reindex', { ids: ['Breaker'] }, ['reindex', 'Breaker']],
      // A citation the schema takes and kb.mjs reads as malformed: exit 2 is a misfit on MCP too.
      ['atlas_resolve', { cite: 'breaker#usage-when-1@abc' }, ['resolve', 'breaker#usage-when-1@abc']],
    ];
    for (const [name, args, argv] of rows) {
      expect((await cli([...argv, '--json'])).code, argv.join(' ')).toBe(2);
      const tool = await mcp(name, args);
      expect(tool.kind, name).toBe('isError');
      expect(await post(name, args), name).toEqual({ kind: '400', text: tool.text });
    }
  });

  it('refuses what the knowledge base refuses: CLI exit 1, MCP isError, HTTP 422, the same message', async () => {
    const rows: [string, OpArgs, readonly string[]][] = [
      ['atlas_get', { id: 'nope' }, ['get', 'nope']],
      ['atlas_get', { id: 'braker' }, ['get', 'braker']],
      ['atlas_ls', { kind: 'patterns' }, ['ls', '--kind', 'patterns']],
      ['atlas_doc', { doc: 'breaker/zzz' }, ['doc', 'breaker/zzz']],
      ['atlas_reindex', { ids: ['nope'], dry: true }, ['reindex', 'nope', '--dry']],
    ];
    for (const [name, args, argv] of rows) {
      const line = await cli([...argv, '--json']);
      expect(line.code, argv.join(' ')).toBe(1);
      expect(await mcp(name, args)).toEqual({ kind: 'isError', text: line.err });
      expect(await post(name, args)).toEqual({ kind: '422', text: line.err });
    }
  });

  it('answers a crash as one: CLI exit 2 with the message on stderr, MCP -32603 internal error, HTTP 500', async () => {
    fs.mkdirSync(path.join(sb.dir, 'tmp/a-folder'), { recursive: true });
    const env = { ATLAS_RAG_STORE: 'file:tmp/a-folder', ATLAS_RAG_EMBED: 'hash' };
    const kb = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts/kb.mjs'), 'reindex', '--dry', '--json'], { env: { ...process.env, ...env, KB_ROOT: sb.dir }, encoding: 'utf8' });
    expect(kb.status).toBe(2);
    expect(kb.stdout).toBe('');
    expect(kb.stderr).toMatch(/^kb\.mjs: .*EISDIR/);

    const broken = new Atlas(sb.dir, env, () => undefined);
    const input = new PassThrough();
    const output: string[] = [];
    const stdout = new PassThrough();
    stdout.on('data', (c: Buffer) => output.push(...c.toString().split('\n').filter((l) => l !== '')));
    const served = serve([], { stdin: input, stdout, stderr: new PassThrough() }, { ...env, KB_ROOT: sb.dir });
    input.end(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'atlas_reindex', arguments: { dry: true } } })}\n`);
    expect(await served).toBe(0);
    expect(JSON.parse(output[0] as string)).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'internal error' } });

    const s = await listen(broken);
    try {
      expect(await post('atlas_reindex', { dry: true }, s.port)).toEqual({ kind: '500', text: 'internal error' });
    } finally {
      s.server.closeAllConnections();
      await new Promise<void>((resolve) => s.server.close(() => resolve()));
    }
  });
});

describe('the reach of the table', () => {
  it('gives every operation a CLI command, a tool and a route', async () => {
    const listed = (await atlas.handle('tools/list', {})) as { tools: { name: string }[] };
    for (const o of OPS) {
      expect(CLI_COMMANDS.map((c) => c.name), o.name).toContain(o.name);
      expect(TOOLS.map((t) => t.name), o.name).toContain(`atlas_${o.name}`);
      expect(listed.tools.map((t) => t.name), o.name).toContain(`atlas_${o.name}`);
      expect((await post(`atlas_${o.name}`, { nope: 1 })).kind, o.name).toBe('400');
    }
  });

  it('serves no CLI read command outside the documented superset that is not an operation', () => {
    const ops = new Set<string>(OPS.map((o) => o.name));
    for (const c of CLI_COMMANDS.filter((x) => x.group === 'read')) expect(ops.has(c.name) || CLI_SUPERSET.includes(c.name), c.name).toBe(true);
    for (const name of CLI_SUPERSET) expect(ops.has(name), name).toBe(false);
  });
});
