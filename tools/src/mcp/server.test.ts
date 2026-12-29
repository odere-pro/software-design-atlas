/**
 * The MCP server (tools/src/mcp/server.ts) end to end: spawned as the program
 * an MCP client starts, over the kb record fixture (`writeRecordFixture` in
 * tools/src/lib/fixtures.ts) and over the real tree, driven with JSON-RPC
 * lines on stdin. The same paths run in-process through `Atlas` and `serve`
 * too, since a child process's lines are not measured for coverage.
 *
 * `atlas_find` is held to its envelope: the compact hit, `fields`, the limit's
 * bounds, the hybrid lane over a fresh store and the keyword envelope it falls
 * back to, with the server's stderr line. The lane itself (a stale store, a
 * store read again after a sync, an embedder that is not the store's or times
 * out) is tools/src/rag/lane.test.ts's.
 * `atlas_get` to its citation footer and its whole-page ceiling, and
 * `atlas_brief` to its ceiling, on the fixture and the real tree.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CONTRACTS } from '../contract/contract.js';
import { run, Session } from '../kb/cli.js';
import { Corpus } from '../kb/corpus.js';
import { argProblem, BRIEF_CEILING, briefText, decideRows, FIND_FIELDS, FIND_LIMIT, GET_CEILING, type BriefJson, type FindEnvelope } from '../kb/ops.js';
import { recordOf } from '../kb/record.js';
import { REAL_TREE_TIMEOUT, writeRecordFixture } from '../lib/fixtures.js';
import { makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { hashEmbedder, setTransport } from '../rag/embed.js';
import { citeOfDoc } from '../rag/lane.js';
import { ragOf, type RagDoc, type RagRow } from '../rag/rag.js';
import { fileStore } from '../rag/store.js';
import { sync } from '../rag/sync.js';

import {
  Atlas,
  compactHeap,
  ENV_HELP,
  helpText,
  INSTRUCTIONS,
  KNOWN_VERSIONS,
  listedTool,
  main,
  PROTOCOL_VERSION,
  serve,
  STAMP_WINDOW_MS,
  stampOf,
  TOOLS,
  USAGE,
  versionOf,
  type Tool,
  type ToolResult,
} from './server.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.ts');
const TSX = path.join(REPO_ROOT, 'node_modules/.bin/tsx');

interface Reply {
  readonly id: number | string | null;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

interface Spawned {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly replies: readonly Reply[];
}

/** Start the server as a client would, write `lines` to its stdin, close it, and read every reply. */
function spawnServer(argv: readonly string[], lines: readonly string[] = []): Spawned {
  const env = { ...process.env };
  delete env['KB_ROOT'];
  const r = spawnSync(TSX, [FILE, ...argv], { cwd: REPO_ROOT, input: lines.map((l) => `${l}\n`).join(''), encoding: 'utf8', env });
  const replies = argv.includes('--help') || r.status !== 0 ? [] : r.stdout.split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Reply);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, replies };
}

const request = (id: number, method: string, params?: unknown): string => JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
const callLine = (id: number, name: string, args: Record<string, unknown>): string => request(id, 'tools/call', { name, arguments: args });
const INIT = request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
const INITIALIZED = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' });

/** The text of a tool result. */
const textOf = (r: ToolResult | Record<string, unknown> | undefined): string => ((r as ToolResult).content[0] as { text: string }).text;

/** The envelope an `atlas_find` result's one text item holds. */
const envOf = (r: ToolResult | Record<string, unknown> | undefined): FindEnvelope => {
  expect((r as ToolResult).content).toHaveLength(1);
  return JSON.parse(textOf(r)) as FindEnvelope;
};

/** The first element id and fingerprint a record holds below its blocks: a citation to check. */
function citeOf(id: string, value: unknown): string {
  const seek = (v: unknown): string | null => {
    if (Array.isArray(v)) return v.map(seek).find((x) => x !== null) ?? null;
    if (typeof v !== 'object' || v === null) return null;
    const o = v as Record<string, unknown>;
    if (typeof o['id'] === 'string' && typeof o['fp'] === 'string') return `${id}#${o['id']}@${o['fp']}`;
    return seek(Object.values(o));
  };
  return seek((value as { blocks: unknown }).blocks) as string;
}

let sb: Sandbox;
let root: string;
let cite: string;

beforeAll(() => {
  sb = makeSandbox();
  root = sb.dir;
  writeRecordFixture(root);
  cite = citeOf('breaker', recordOf(new Corpus(root), 'breaker', { blocks: ['tradeoffs'] }));
});
afterAll(() => sb.cleanup());

describe('the program over the fixture, through stdio', () => {
  let s: Spawned;
  const reply = (id: number): Reply => s.replies.find((r) => r.id === id) as Reply;

  beforeAll(() => {
    s = spawnServer(
      ['--root', root],
      [
        INIT,
        INITIALIZED,
        request(2, 'ping'),
        request(3, 'tools/list'),
        callLine(10, 'atlas_find', { q: 'threads hang dependency', limit: 3 }),
        callLine(11, 'atlas_brief', { q: 'threads hang dependency' }),
        callLine(12, 'atlas_get', { id: 'breaker', block: 'tradeoffs' }),
        callLine(13, 'atlas_record', { id: 'breaker', block: 'tradeoffs' }),
        callLine(14, 'atlas_related', { id: 'breaker' }),
        callLine(15, 'atlas_resolve', { cite }),
        callLine(16, 'atlas_doc', { doc: 'breaker/card' }),
        callLine(17, 'atlas_ls', { tag: 'messaging' }),
        callLine(20, 'atlas_get', { id: 'nope' }),
        callLine(21, 'atlas_get', { id: 'breaker', block: 'nope' }),
        callLine(22, 'atlas_resolve', { cite: 'breaker#tradeoffs-zzz' }),
        callLine(23, 'atlas_doc', { doc: 'breaker/nope' }),
        callLine(24, 'atlas_nope', {}),
        callLine(25, 'atlas_find', { q: 'x', limit: 0 }),
        callLine(26, 'atlas_get', {}),
        request(27, 'resources/list'),
        '{"jsonrpc":"2.0","id":28,',
      ],
    );
  }, REAL_TREE_TIMEOUT);

  it('exits 0 when stdin ends, writes only JSON-RPC to stdout and says what it serves on stderr', () => {
    expect(s.status, s.stderr).toBe(0);
    expect(s.stderr).toBe(`mcp: serving ${root}\n`);
    // A quick request passes a slower one, so the ids arrive in no fixed order; each arrives once.
    expect(s.replies.map((r) => r.id).sort((a, b) => Number(a) - Number(b))).toEqual([null, 1, 2, 3, 10, 11, 12, 13, 14, 15, 16, 17, 20, 21, 22, 23, 24, 25, 26, 27]);
  });

  it('completes the handshake and answers ping', () => {
    expect(reply(1).result).toEqual({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'software-design-atlas', version: versionOf(), contract: 'kb-mcp/1', title: 'Software Design Atlas' }, instructions: INSTRUCTIONS });
    expect(reply(2).result).toEqual({});
  });

  it('lists every tool with a description and an object schema', () => {
    const tools = (reply(3).result as { tools: { name: string; description: string; inputSchema: { type: string; properties: object } }[] }).tools;
    expect(tools.map((t) => t.name)).toEqual(['atlas_find', 'atlas_brief', 'atlas_get', 'atlas_record', 'atlas_related', 'atlas_resolve', 'atlas_doc', 'atlas_ls']);
    for (const t of tools) {
      expect(t.description.length, t.name).toBeGreaterThan(80);
      expect(t.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
    }
  });

  it('answers each tool as kb.mjs does', () => {
    const found = envOf(reply(10).result);
    expect(found).toMatchObject({ lane: 'keyword', store: null, fallback: null, settings: null });
    expect(found.hits[0]).toEqual({ id: 'breaker', kind: 'pattern', essence: 'The breaker page', why: 'A dependency stops answering and your threads wait.', doc: null });
    expect(textOf(reply(11).result)).toContain('# brief: threads hang dependency');
    expect(textOf(reply(12).result)).toMatch(/^\n## tradeoffs\n/);
    expect(textOf(reply(12).result)).toContain(`\n\n## cites\n\n${cite}\n`);
    expect(JSON.parse(textOf(reply(13).result))).toMatchObject({ contract: 'kb-record/1', id: 'breaker', scope: ['tradeoffs'] });
    expect(textOf(reply(13).result)).toContain(cite.split('@')[1] as string);
    expect(textOf(reply(14).result)).toContain('Combines with:\n  retry — Retry transient errors');
    expect(reply(15).result?.['isError']).toBeUndefined();
    expect(JSON.parse(textOf(reply(15).result))).toMatchObject([{ ref: cite, status: 'ok' }]);
    expect(textOf(reply(16).result)).toMatch(/^---\ndoc: breaker\/card\npage: breaker\n/);
    expect(textOf(reply(17).result)).toBe('queue                        The queue page\nqueues                       The queues page\n\n2 entries.');
  });

  it('answers an unknown id, block, citation or document as an error result with the CLI message', () => {
    expect(reply(20).result).toEqual({ content: [{ type: 'text', text: 'unknown id: nope' }], isError: true });
    expect(reply(21).result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('no block "nope" on breaker. has: ') }] });
    expect(reply(22).result).toMatchObject({ isError: true });
    expect(JSON.parse(textOf(reply(22).result))).toMatchObject([{ ref: 'breaker#tradeoffs-zzz', status: 'gone' }]);
    expect(reply(23).result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/^no document "breaker\/nope" on breaker\. has: breaker\/card, /) }] });
  });

  it('answers bad arguments with an error result, an unknown tool with -32602, an unknown method with -32601 and a broken line with -32700', () => {
    expect(reply(24).error).toMatchObject({ code: -32602, message: expect.stringContaining('unknown tool: atlas_nope') });
    expect(reply(25).result).toEqual({ content: [{ type: 'text', text: 'atlas_find: "limit" is 1 or more' }], isError: true });
    expect(reply(26).result).toEqual({ content: [{ type: 'text', text: 'atlas_get: missing argument "id"' }], isError: true });
    expect(reply(27).error).toEqual({ code: -32601, message: 'method not found: resources/list' });
    expect(s.replies.find((r) => r.id === null)).toMatchObject({ error: { code: -32700 } });
  });
});

describe('the command line', () => {
  it('prints the tools on --help and exits 0', () => {
    const r = spawnServer(['--help']);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`${helpText()}\n`);
    for (const t of TOOLS) expect(r.stdout).toContain(`  ${t.name}`);
    for (const v of ['ATLAS_RAG_STORE', 'ATLAS_RAG_EMBED', 'OLLAMA_HOST', 'ATLAS_EMBED_URL', 'ATLAS_EMBED_KEY']) expect(r.stdout).toContain(`  ${v} `);
  }, REAL_TREE_TIMEOUT);

  it('writes nothing to stdout before the first JSON-RPC response', async () => {
    const env = { ...process.env };
    delete env['KB_ROOT'];
    const child = spawn(TSX, [FILE, '--root', root], { cwd: REPO_ROOT, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
    try {
      await vi.waitFor(() => expect(stderr).toContain('mcp: serving'), { timeout: REAL_TREE_TIMEOUT, interval: 50 });
      // Give a stray startup write the chance to land before the stream is judged empty.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(stdout).toBe('');
      child.stdin.write(`${request(1, 'ping')}\n`);
      await vi.waitFor(() => expect(stdout).toBe('{"jsonrpc":"2.0","id":1,"result":{}}\n'), { timeout: REAL_TREE_TIMEOUT, interval: 50 });
    } finally {
      child.stdin.end();
      await new Promise((resolve) => child.on('close', resolve));
    }
  }, REAL_TREE_TIMEOUT);

  it('exits 2 on misuse, with the usage on stderr and nothing on stdout', () => {
    for (const argv of [['--port', '1'], ['--root'], ['--root', path.join(root, 'docs')]]) {
      const r = spawnServer(argv);
      expect(r.status, argv.join(' ')).toBe(2);
      expect(r.stdout).toBe('');
      expect(r.stderr).toContain(USAGE);
    }
  }, REAL_TREE_TIMEOUT);
});

describe('the real tree', () => {
  // The ranking is kb.mjs's (tools/src/kb/relevance.test.ts holds it); this
  // holds the server to it: the same list, and the page within the default 8.
  it('ranks a symptom as kb.mjs ranks it, in a compact envelope, and serves a card, a cited block, a refusal and a brief', async () => {
    const q = 'one slow dependency blocks my threads';
    const s = spawnServer(
      [],
      [
        INIT,
        INITIALIZED,
        callLine(2, 'atlas_find', { q, limit: 8 }),
        callLine(3, 'atlas_doc', { doc: 'circuit-breaker/card' }),
        callLine(4, 'atlas_get', { id: 'circuit-breaker', block: 'usage' }),
        callLine(5, 'atlas_get', { id: 'circuit-breaker' }),
        callLine(6, 'atlas_brief', { q }),
      ],
    );
    expect(s.status, s.stderr).toBe(0);
    const [found, card, usage, whole, brief] = [2, 3, 4, 5, 6].map((id) => s.replies.find((r) => r.id === id));
    const out: string[] = [];
    expect(await run(['find', q, '--json', '--n', '8'], { out: (l) => out.push(l), err: () => undefined }, REPO_ROOT)).toBe(0);
    const env = envOf(found?.result);
    expect(env).toEqual(JSON.parse(out.join('\n')));
    expect(env.hits.map((h) => h['id'])).toContain('circuit-breaker');
    // Eight compact hits fit an agent's context: about 700 tokens.
    expect(textOf(found?.result).length).toBeLessThan(2800);
    expect(textOf(card?.result)).toMatch(/^---\ndoc: circuit-breaker\/card\npage: circuit-breaker\ntitle: Circuit Breaker\n/);
    expect(textOf(usage?.result)).toMatch(/\n## cites\n\n(circuit-breaker#usage-[a-z0-9-]+@[0-9a-f]{8}\n?)+$/);
    expect(whole?.result?.['isError']).toBeUndefined();
    expect(textOf(whole?.result)).toMatch(/^# Circuit Breaker {2}\[circuit-breaker\]\n[^]*\n## blocks\n\nThe page is [\d,]+ characters, so this is its outline\./);
    expect(textOf(whole?.result)).toMatch(/\n {2}usage +[\d,]+\n/);
    expect(textOf(whole?.result).length).toBeLessThan(GET_CEILING);
    expect(textOf(brief?.result).length).toBeLessThan(BRIEF_CEILING);
    expect(textOf(brief?.result)).toMatch(/^# brief: one slow dependency blocks my threads\n\n## matches\n/);
  }, REAL_TREE_TIMEOUT);
});

describe('Atlas, in-process', () => {
  let atlas: Atlas;
  const call = (name: string, args?: unknown): Promise<unknown> => atlas.handle('tools/call', { name, ...(args === undefined ? {} : { arguments: args }) });

  beforeAll(() => {
    atlas = new Atlas(root);
  });

  it('answers the handshake with the version asked for when it knows it, else its own', async () => {
    for (const v of KNOWN_VERSIONS) expect(await atlas.handle('initialize', { protocolVersion: v })).toMatchObject({ protocolVersion: v });
    expect(await atlas.handle('initialize', { protocolVersion: '1999-01-01' })).toMatchObject({ protocolVersion: PROTOCOL_VERSION });
    expect(await atlas.handle('initialize', undefined)).toMatchObject({ protocolVersion: PROTOCOL_VERSION, serverInfo: { name: 'software-design-atlas' } });
    expect(await atlas.handle('notifications/initialized', undefined)).toBeNull();
    expect(await atlas.handle('notifications/cancelled', { requestId: 1 })).toBeNull();
    expect(PROTOCOL_VERSION).toBe('2025-11-25');
    expect(await atlas.handle('ping', undefined)).toEqual({});
    await expect(atlas.handle('prompts/list', undefined)).rejects.toMatchObject({ code: -32601 });
  });

  it('reports a released version, the root package.json\'s and the tools workspace\'s alike, and names the contract its tools keep', async () => {
    const { serverInfo } = (await atlas.handle('initialize', undefined)) as { serverInfo: { version: string; contract: string } };
    expect(serverInfo.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(serverInfo.version).not.toBe('0.0.0');
    expect(serverInfo.version).toBe(versionOf(path.join(REPO_ROOT, 'tools')));
    expect(serverInfo.contract).toBe(CONTRACTS.mcp);
  });

  it('tells the model in the handshake which tool to start with and how to cite, naming only tools it has, in under 700 characters', async () => {
    const { instructions, serverInfo } = (await atlas.handle('initialize', undefined)) as { instructions: string; serverInfo: { title: string } };
    expect(instructions).toBe(INSTRUCTIONS);
    expect(instructions.length).toBeLessThan(700);
    const names = TOOLS.map((t) => t.name);
    for (const named of instructions.match(/atlas_[a-z]+/g) ?? []) expect(names).toContain(named);
    expect(instructions.indexOf('atlas_brief')).toBeLessThan(instructions.indexOf('atlas_get'));
    expect(serverInfo.title).toBe('Software Design Atlas');
  });

  it('reads the pages ahead once the client is ready, one at a time, so a request meanwhile is answered first', async () => {
    const a = new Atlas(root);
    const read: string[] = [];
    // Another server's read-ahead may still run in this process, so only this one's pages count.
    const body = vi.spyOn(Session.prototype, 'body').mockImplementation(function (this: Session, n) {
      if (this.corpus === a.corpus()) read.push(n.id);
      return { terms: [] } as never;
    });
    try {
      const warmed = a.warm();
      expect(await a.handle('ping', undefined)).toEqual({});
      expect(read).toHaveLength(1);
      await warmed;
      expect(read).toHaveLength(12);
      expect(await a.handle('notifications/initialized', undefined)).toBeNull();
      await vi.waitFor(() => expect(read).toHaveLength(24));
      // A server that is closing reads no further.
      a.close();
      await a.warm();
      expect(read).toHaveLength(24);
    } finally {
      body.mockRestore();
    }
  });

  it('says on stderr why the pages could not be read ahead, and goes on', async () => {
    const lines: string[] = [];
    const a = new Atlas(root, {}, (l) => lines.push(l));
    const body = vi.spyOn(Session.prototype, 'body').mockImplementation(() => {
      throw new Error('disk on fire');
    });
    try {
      await a.warm();
    } finally {
      body.mockRestore();
    }
    expect(lines).toEqual(['mcp: reading the pages ahead failed: disk on fire']);
  });

  it('runs every tool, with and without its optional arguments', async () => {
    expect(envOf((await call('atlas_find', { q: 'the page', kind: 'pattern', band: 'distributed', limit: 2 })) as ToolResult).hits).toHaveLength(2);
    expect(textOf((await call('atlas_get', { id: 'breaker' })) as ToolResult)).toMatch(/^# Breaker {2}\[breaker\]/);
    expect(JSON.parse(textOf((await call('atlas_get', { id: 'breaker', block: 'usage', json: true })) as ToolResult))).toMatchObject({ id: 'breaker' });
    expect(textOf((await call('atlas_get', { id: 'breaker', json: false })) as ToolResult)).toMatch(/^# Breaker/);
    expect(JSON.parse(textOf((await call('atlas_record', { id: 'breaker' })) as ToolResult))).toMatchObject({ id: 'breaker' });
    expect(textOf((await call('atlas_related', { id: 'breaker' })) as ToolResult)).toContain('In themes:');
    expect(textOf((await call('atlas_brief', { q: 'threads hang dependency' })) as ToolResult)).toContain('breaker');
    expect(textOf((await call('atlas_ls')) as ToolResult)).toContain('12 entries.');
    expect(textOf((await call('atlas_ls', { kind: 'hazard' })) as ToolResult)).toContain('storm');
    expect(textOf((await call('atlas_resolve', { cite })) as ToolResult)).toContain('"status": "ok"');
  });

  it('answers what the CLI refuses as an error result (exit 1, its stderr) and what it reads as malformed (exit 2) alike', async () => {
    expect(await call('atlas_related', { id: 'nope' })).toEqual({ content: [{ type: 'text', text: 'unknown id: nope' }], isError: true });
    expect(await call('atlas_get', { id: 'nope' })).toEqual({ content: [{ type: 'text', text: 'unknown id: nope' }], isError: true });
    expect(await call('atlas_resolve', { cite: 'breaker#tradeoffs-zzz@abc' })).toEqual({
      content: [{ type: 'text', text: 'breaker#tradeoffs-zzz@abc: the fingerprint after @ is 8 lower-case hex digits' }],
      isError: true,
    });
    const gone = (await call('atlas_resolve', { cite: 'breaker#tradeoffs-zzz' })) as ToolResult;
    expect(gone.isError).toBe(true);
    expect(JSON.parse(textOf(gone))).toMatchObject([{ status: 'gone' }]);
    expect(await call('atlas_doc', { doc: 'nope/card' })).toMatchObject({ isError: true, content: [{ text: 'unknown id: nope' }] });
    expect(await call('atlas_doc', { doc: 'breaker' })).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/^no document "breaker" on breaker\. has: breaker\/card, /) }] });
  });

  it('lists the tools as TOOLS holds them, without their handlers, and the one that writes only with a store', async () => {
    const listed = async (env: Record<string, string>): Promise<Record<string, unknown>[]> => ((await new Atlas(root, env).handle('tools/list', {})) as { tools: Record<string, unknown>[] }).tools;
    const all = await listed({ ATLAS_RAG_STORE: 'file:tmp/none.json' });
    expect(all).toEqual(TOOLS.map(listedTool));
    for (const t of all) expect(Object.keys(t), String(t['name'])).toEqual(['name', 'description', 'inputSchema', 'annotations', 'title', ...(['atlas_find', 'atlas_reindex'].includes(t['name'] as string) ? ['outputSchema'] : [])]);
    expect(await listed({})).toEqual(all.filter((t) => t['name'] !== 'atlas_reindex'));
    // It is a tool all the same: a call says why it cannot run.
    expect(await refused('atlas_reindex', { dry: true })).toMatch(/ATLAS_RAG_STORE/);
  });

  it('carries the object of a tool that publishes an output schema beside its text, and of no other', async () => {
    const found = (await call('atlas_find', { q: 'threads hang dependency' })) as ToolResult;
    expect(found.structuredContent).toEqual(JSON.parse(textOf(found)));
    expect(await call('atlas_related', { id: 'breaker', json: true })).not.toHaveProperty('structuredContent');
    expect(await call('atlas_find', { q: 'x', kind: 'nope' })).not.toHaveProperty('structuredContent');
    // HTTP's route answers the call's own result, whose text is the object.
    expect(await atlas.call({ name: 'atlas_find', arguments: { q: 'threads hang dependency' } })).not.toHaveProperty('structuredContent');
  });

  it('annotates every tool read-only but atlas_reindex, none destructive, every one idempotent and closed-world, titled from its operation', () => {
    for (const t of TOOLS) {
      expect(t.annotations, t.name).toEqual({ title: t.op.title, readOnlyHint: t.name !== 'atlas_reindex', destructiveHint: false, idempotentHint: true, openWorldHint: false });
    }
  });

  it('reads the corpus afresh when a file under docs/ changes after the stamp window', () => {
    const tree = makeSandbox();
    try {
      writeRecordFixture(tree.dir);
      let clock = 0;
      const a = new Atlas(tree.dir, {}, () => undefined, (r) => stampOf(r, () => clock));
      const first = a.corpus();
      expect(a.corpus()).toBe(first);
      const page = path.join(tree.dir, 'docs/patterns/distributed/resilience/breaker.md');
      fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('title: Breaker', 'title: Fuse'));
      clock += STAMP_WINDOW_MS;
      expect(a.corpus()).not.toBe(first);
    } finally {
      tree.cleanup();
    }
  });

  /** The message of an error result; a call that answers is a failure. */
  const refused = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const r = (await call(name, args)) as ToolResult;
    expect(r.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
    return textOf(r);
  };

  it('refuses a value kb.mjs would read as a flag, and never answers every record', async () => {
    expect(await refused('atlas_record', { id: '--all' })).toBe('atlas_record: "id" is lower-case letters, digits and hyphens, not starting with a hyphen');
    expect(await refused('atlas_get', { id: '--json' })).toMatch(/^atlas_get: "id" is /);
    expect(await refused('atlas_ls', { band: '--all' })).toMatch(/^atlas_ls: "band" is /);
    expect(await refused('atlas_record', { id: 'breaker', block: '--all' })).toMatch(/^atlas_record: "block" is block names/);
    expect(await refused('atlas_find', { q: '--all', lane: 'keyword' })).toBe('"--all" starts with "-", which kb.mjs would read as a flag');
    expect(await refused('atlas_brief', { q: '-n 3' })).toBe('"-n 3" starts with "-", which kb.mjs would read as a flag');
    expect(await refused('atlas_resolve', { cite: '--json' })).toMatch(/^atlas_resolve: "cite" is <page id>#/);
    expect(await refused('atlas_doc', { doc: '../card' })).toMatch(/^atlas_doc: "doc" is <page id>\/<document>/);
  });

  it('names the page words stand for when an id is not written as one, and the argument a stray one was meant for', async () => {
    const shape = 'atlas_get: "id" is lower-case letters, digits and hyphens, not starting with a hyphen';
    expect(await refused('atlas_get', { id: 'Breaker' })).toBe(`${shape}; did you mean "breaker"`);
    expect(await refused('atlas_get', { id: 'The Queue!' })).toBe(`${shape}; did you mean "queue"`);
    expect(await refused('atlas_get', { id: 'Zzyzx Qwvx' })).toBe(shape);
    expect(await refused('atlas_get', { id: '--' })).toBe(shape);
    expect(await refused('atlas_get', { page: 'breaker' })).toBe('atlas_get: missing argument "id"; it has no "page", and takes id, block, json, full');
    // A tool that takes no id gets no page suggested for one.
    expect(await refused('atlas_doc', { id: 'breaker/card' })).toBe('atlas_doc: missing argument "doc"; it has no "id", and takes doc, json');
    // Thrown past the JSON-RPC surface, the same words are HTTP's 400.
    await expect(atlas.call({ name: 'atlas_get', arguments: { id: 'Breaker' } })).rejects.toMatchObject({ code: -32602, message: `${shape}; did you mean "breaker"` });
  });

  it('refuses a filter no page could match, with the values there are, rather than answer nothing', async () => {
    expect(await refused('atlas_ls', { kind: 'patterns' })).toBe('unknown kind: patterns\nthe kinds are: pattern, hazard, theme, principle, design, capability, comparison');
    expect(await refused('atlas_find', { q: 'the page', band: 'distribted' })).toMatch(/^unknown band: distribted\nthe bands are: .*\bdistributed\b/);
    expect(await refused('atlas_brief', { q: 'the page', tag: 'queue' })).toMatch(/^unknown tag: queue\nthe tags are: .*\bmessaging\b/);
  });

  it('refuses a string over its length, and takes one at its length', async () => {
    const q = 'retry '.repeat(400).slice(0, 2000);
    expect(q).toHaveLength(2000);
    expect(envOf((await call('atlas_find', { q, lane: 'keyword' })) as ToolResult).lane).toBe('keyword');
    expect(await refused('atlas_find', { q: `${q}x` })).toBe('atlas_find: "q" is at most 2000 characters long');
    expect(await refused('atlas_get', { id: 'a'.repeat(129) })).toBe('atlas_get: "id" is at most 128 characters long');
    expect(await refused('atlas_resolve', { cite: `breaker#${'a'.repeat(250)}` })).toBe('atlas_resolve: "cite" is at most 256 characters long');
  });

  it('takes every citation form kb.mjs resolve reads, and a block list on atlas_record', async () => {
    expect(textOf((await call('atlas_resolve', { cite: 'breaker#usage' })) as ToolResult)).toContain('"status"');
    const path_ = (await call('atlas_resolve', { cite: `docs/patterns/distributed/resilience/${cite}` })) as ToolResult;
    expect(textOf(path_)).toContain('"status": "ok"');
    const scope = (JSON.parse(textOf((await call('atlas_record', { id: 'breaker', block: 'usage,tradeoffs' })) as ToolResult)) as { scope: string[] }).scope;
    expect([...scope].sort()).toEqual(['tradeoffs', 'usage']);
  });

  it('stamps docs/ once per call, however many times the call reads the corpus', async () => {
    let stamps = 0;
    const counted = new Atlas(root, {}, () => undefined, (r) => {
      stamps += 1;
      return stampOf(r);
    });
    const each = async (name: string, args: Record<string, unknown>): Promise<number> => {
      const before = stamps;
      await counted.handle('tools/call', { name, arguments: args });
      return stamps - before;
    };
    expect(await each('atlas_get', { id: 'breaker', block: 'usage' })).toBe(1);
    expect(await each('atlas_get', { id: 'breaker' })).toBe(1);
    expect(await each('atlas_find', { q: 'threads hang dependency', lane: 'hybrid' })).toBe(1);
    expect(await each('atlas_doc', { doc: 'breaker/card' })).toBe(1);
    expect(await each('atlas_brief', { q: 'threads hang dependency' })).toBe(1);
  });

  it('compacts the heap in place: what is still referenced survives it', () => {
    const kept = Array.from({ length: 1000 }, (_, i) => ({ i }));
    compactHeap();
    compactHeap();
    expect(kept[999]).toEqual({ i: 999 });
  });

  it('refuses a call that names no tool, an unknown tool or arguments that are no object with -32602', async () => {
    for (const params of [undefined, [], { name: 3 }, { name: 'atlas_get', arguments: [] }, { name: 'atlas_get', arguments: 'id' }, { name: 'toString' }]) {
      await expect(atlas.handle('tools/call', params), JSON.stringify(params)).rejects.toMatchObject({ code: -32602 });
    }
    expect(await refused('atlas_get', { id: 'breaker', n: 1 })).toBe('atlas_get: unknown argument "n"; this tool takes id, block, json, full');
  });
});

describe('atlas_find on the hybrid lane, in-process', () => {
  const STORE = 'tmp/rag.json';
  let fingerprint: string;
  const find = (atlas: Atlas, args: Record<string, unknown>): Promise<ToolResult> => atlas.handle('tools/call', { name: 'atlas_find', arguments: args }) as Promise<ToolResult>;
  /** An Atlas whose stderr lines are kept. */
  const logged = (env: Record<string, string>): { atlas: Atlas; lines: string[] } => {
    const lines: string[] = [];
    return { atlas: new Atlas(root, env, (l) => lines.push(l)), lines };
  };
  const treeDocs = (): { row: RagRow; body: string }[] => {
    const set = ragOf(new Corpus(root));
    return set.rows.map((row, i) => ({ row, body: set.docs[i]?.body as string }));
  };

  beforeAll(async () => {
    fingerprint = ragOf(new Corpus(root)).header.fingerprint;
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, STORE)), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint });
  });

  it('keeps the keyword ranking where the keyword lane is sure of its first page, over a fresh store', async () => {
    const { atlas, lines } = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    // The keyword lane matches one page alone, so the gate trusts it and the vectors add nothing.
    const r = envOf(await find(atlas, { q: 'threads hang dependency', lane: 'hybrid', limit: 3 }));
    const keyword = envOf(await find(new Atlas(root), { q: 'threads hang dependency', limit: 3 }));
    expect(r.hits.map((h) => h['id'])).toEqual(keyword.hits.map((h) => h['id']));
    expect(r).toMatchObject({
      lane: 'hybrid',
      store: { path: `file:${STORE}`, embedder: 'hash', fingerprint, fresh: true, staleDocs: 0 },
      fallback: null,
      settings: 'confidence-gated, k=10, weight=0.95, threshold=1.025, slot=2; the keyword ranking kept, sure of its first page',
    });
    expect(r.hits[0]).toMatchObject({ id: 'breaker', kind: 'pattern', why: 'A dependency stops answering and your threads wait.' });
    const doc = r.hits[0]?.['doc'] as { id: string; path: string; cite: string | null };
    expect(doc.id).toMatch(/^breaker\//);
    expect(doc.path).toMatch(/^patterns\/.*\.md$/);
    const live = new Atlas(root).pageDocs('breaker').find((d) => d.meta.doc === doc.id) as RagDoc;
    expect(doc.cite).toBe(citeOfDoc(live));
    expect(lines).toEqual([]);
  });

  it('compacts the heap after a call that loaded the store or cut a retrieval set, once per load, a refused call included', async () => {
    let compactions = 0;
    const counted = new Atlas(root, { ATLAS_RAG_STORE: `file:${STORE}` }, () => undefined, stampOf, null, () => {
      compactions += 1;
    });
    await counted.handle('tools/call', { name: 'atlas_get', arguments: { id: 'breaker', block: 'usage' } });
    await counted.handle('tools/call', { name: 'atlas_find', arguments: { q: 'retry', lane: 'keyword' } });
    expect(compactions).toBe(0);
    await counted.handle('tools/call', { name: 'atlas_find', arguments: { q: 'threads hang dependency' } });
    expect(compactions).toBe(1);
    await counted.handle('tools/call', { name: 'atlas_find', arguments: { q: 'retry storm' } });
    expect(compactions).toBe(1);
    const fresh = new Atlas(root, { ATLAS_RAG_STORE: `file:${STORE}` }, () => undefined, stampOf, null, () => {
      compactions += 1;
    });
    await fresh.lane.cut(fresh.corpus());
    await expect(fresh.handle('tools/call', { name: 'atlas_get', arguments: { id: 'no-such-page' } })).resolves.toMatchObject({ isError: true });
    expect(compactions).toBe(2);
  });

  it('fuses the store\'s vectors in where the keyword lane is not sure, under the filters and the default limit', async () => {
    const { atlas } = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    const all = envOf(await find(atlas, { q: 'zzyzx qwvx plugh', lane: 'hybrid' }));
    expect(envOf(await find(new Atlas(root), { q: 'zzyzx qwvx plugh' })).hits).toEqual([]);
    expect(all.hits).toHaveLength(FIND_LIMIT);
    expect(all.hits.every((x) => x['why'] === null && x['doc'] !== null)).toBe(true);
    expect(all.settings).toBe('confidence-gated, k=10, weight=0.95, threshold=1.025, slot=2; fused with the vector ranking');
    const hazards = envOf(await find(atlas, { q: 'zzyzx qwvx plugh', lane: 'hybrid', kind: 'hazard', fields: ['band', 'name'] }));
    expect(hazards.hits.length).toBeGreaterThan(0);
    expect(hazards.hits.every((x) => x['kind'] === 'hazard' && x['band'] === 'hazard' && typeof x['name'] === 'string')).toBe(true);
  });

  it('places the vectors\' first case study second where the scorer damped every case study, and says so', async () => {
    const SLOT_STORE = 'tmp/slot.json';
    const store = fileStore(path.join(root, SLOT_STORE));
    await store.reset('hash');
    const near: Record<string, number[]> = { shortener: [1, 0], breaker: [-1, 0] };
    await store.upsert(treeDocs().map((d) => ({ ...d, vector: near[d.row.page] ?? [0, 1] })));
    const spy = vi.spyOn(hashEmbedder, 'embed').mockImplementation((texts) => Promise.resolve(texts.map(() => [1, 0])));
    try {
      const r = envOf(await find(new Atlas(root, { ATLAS_RAG_STORE: `file:${SLOT_STORE}` }), { q: 'threads hang dependency', limit: 2 }));
      expect(r.hits.map((x) => x['id'])).toEqual(['breaker', 'shortener']);
      expect(r.hits[1]?.['why']).toBeNull();
      expect(r.settings).toBe('confidence-gated, k=10, weight=0.95, threshold=1.025, slot=2; the keyword ranking kept, sure of its first page; case study shortener placed at rank 2');
      // A store synced without a fingerprint is not fresh, though it holds every document.
      expect(r.store).toMatchObject({ fingerprint: null, fresh: false, staleDocs: 0 });
    } finally {
      spy.mockRestore();
    }
  });

  it('embeds the query as written and scores it lower-cased', async () => {
    const spy = vi.spyOn(hashEmbedder, 'embed');
    try {
      await find(new Atlas(root, { ATLAS_RAG_STORE: `file:${STORE}` }), { q: '  Threads HANG ', lane: 'hybrid' });
      expect(spy).toHaveBeenCalledWith(['Threads HANG'], 'query', undefined);
    } finally {
      spy.mockRestore();
    }
  });

  it('answers the keyword envelope with a fallback and one stderr line when no store is set, or the store or the embedder fails', async () => {
    const keyword = envOf(await find(new Atlas(root), { q: 'threads hang dependency' })).hits;
    const cases: [Record<string, string>, string][] = [
      [{}, 'the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set'],
      [{ ATLAS_RAG_STORE: '' }, 'the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set'],
      [{ ATLAS_RAG_STORE: 'ftp:x' }, 'the hybrid lane failed: the store is named in a form this program cannot open'],
      [{ ATLAS_RAG_STORE: 'file:tmp/nothing.json' }, 'the hybrid lane failed: the store holds no vectors; fill it with make rag-sync'],
    ];
    for (const [env, why] of cases) {
      const { atlas, lines } = logged(env);
      const r = envOf(await find(atlas, { q: 'threads hang dependency', lane: 'hybrid' }));
      expect(r, JSON.stringify(env)).toEqual({ lane: 'keyword', store: null, fallback: why, settings: null, hits: keyword });
      expect(lines.at(-1)).toBe(`mcp: atlas_find answered on the keyword lane: ${why}`);
    }
    // A store read before the embedder failed is still reported; the embedder's own words reach stderr alone.
    const spy = vi.spyOn(hashEmbedder, 'embed').mockRejectedValueOnce('no route to host');
    const { atlas, lines } = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    const r = envOf(await find(atlas, { q: 'threads hang dependency', lane: 'hybrid' }));
    spy.mockRestore();
    expect(r).toMatchObject({ lane: 'keyword', fallback: 'the hybrid lane failed: the embedder failed', store: { fresh: true }, hits: keyword });
    expect(lines).toEqual(['mcp: the hybrid lane failed: no route to host', 'mcp: atlas_find answered on the keyword lane: the hybrid lane failed: the embedder failed']);
  });

  it('prefixes a store read again with mcp: on stderr', async () => {
    const LIVE = 'tmp/live.json';
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, LIVE)), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint });
    const { atlas, lines } = logged({ ATLAS_RAG_STORE: `file:${LIVE}` });
    await find(atlas, { q: 'retry' });
    const file = path.join(root, LIVE);
    const t = fs.statSync(file).mtime;
    fs.utimesSync(file, t, new Date(t.getTime() + 5000));
    expect(envOf(await find(atlas, { q: 'retry' })).lane).toBe('hybrid');
    expect(lines).toEqual([`mcp: file:${LIVE} changed on disk; read ${String(treeDocs().length)} vectors again`]);
  });

  it('answers the keyword lane when asked, with no store and no fallback', async () => {
    const r = envOf(await find(new Atlas(root, { ATLAS_RAG_STORE: `file:${STORE}` }), { q: 'threads hang dependency', lane: 'keyword' }));
    expect(r).toMatchObject({ lane: 'keyword', store: null, fallback: null, settings: null });
  });

  it('takes the hybrid lane by default when a store is set, and the keyword lane when none is', async () => {
    const withStore = new Atlas(root, { ATLAS_RAG_STORE: `file:${STORE}` });
    expect(withStore.lane.defaultLane()).toBe('hybrid');
    expect(envOf(await find(withStore, { q: 'zzyzx qwvx plugh' })).lane).toBe('hybrid');
    for (const env of [{}, { ATLAS_RAG_STORE: '' }]) {
      const atlas = new Atlas(root, env);
      expect(atlas.lane.defaultLane()).toBe('keyword');
      expect(envOf(await find(atlas, { q: 'threads hang dependency' }))).toMatchObject({ lane: 'keyword', fallback: null });
    }
  });
});

describe('atlas_find, the envelope', () => {
  const find = (args: Record<string, unknown>): Promise<unknown> => new Atlas(root).handle('tools/call', { name: 'atlas_find', arguments: args });

  it('gives each hit id, kind, essence, why and doc, and the facts fields names, in a fixed order', async () => {
    const compact = envOf((await find({ q: 'threads hang dependency' })) as ToolResult);
    expect(Object.keys(compact.hits[0] as object)).toEqual(['id', 'kind', 'essence', 'why', 'doc']);
    const full = envOf((await find({ q: 'threads hang dependency', fields: [...FIND_FIELDS].reverse() })) as ToolResult);
    expect(Object.keys(full.hits[0] as object)).toEqual(['id', 'kind', 'essence', 'why', 'doc', ...FIND_FIELDS]);
    expect(full.hits[0]).toMatchObject({ name: 'Breaker', band: 'distributed', path: expect.stringMatching(/breaker/) as string });
    expect(Array.isArray(full.hits[0]?.['aliases'])).toBe(true);
    // A page with no aliases, tags or solves lines carries an empty list, never a missing key.
    const every = envOf((await find({ q: 'the page', limit: 50, fields: ['aliases', 'solves', 'tags'] })) as ToolResult).hits;
    expect(every.every((h) => Array.isArray(h['aliases']) && Array.isArray(h['solves']) && Array.isArray(h['tags']))).toBe(true);
    expect(every.some((h) => (h['aliases'] as unknown[]).length === 0)).toBe(true);
    // The keyword lane reaches no document, so it has none to quote.
    expect((full.hits[0] as Record<string, unknown>)['passage']).toBeNull();
  });

  it('cuts a long matched line as kb.mjs prints it', async () => {
    const atlas = new Atlas(root);
    const long = 'word '.repeat(60).trim();
    const page = path.join(root, 'docs/patterns/distributed/resilience/breaker.md');
    const before = fs.readFileSync(page, 'utf8');
    try {
      fs.writeFileSync(page, before.replace('A dependency stops answering and your threads wait.', `A dependency stops answering and your threads wait, ${long}.`));
      const why = envOf((await atlas.handle('tools/call', { name: 'atlas_find', arguments: { q: 'threads hang dependency' } })) as ToolResult).hits[0]?.['why'] as string;
      expect(why).toHaveLength(151);
      expect(why.endsWith('…')).toBe(true);
    } finally {
      fs.writeFileSync(page, before);
    }
  });

  it('refuses a limit outside 1 to 50 and a field it does not know, as an error result', async () => {
    const why = async (args: Record<string, unknown>): Promise<unknown> => ((r) => (r.isError === true ? textOf(r) : null))((await find(args)) as ToolResult);

    expect(envOf((await find({ q: 'the page', limit: 50 })) as ToolResult).hits.length).toBeLessThanOrEqual(50);
    expect(await why({ q: 'x', limit: 51 })).toBe('atlas_find: "limit" is 50 or less');
    expect(await why({ q: 'x', limit: 0 })).toBe('atlas_find: "limit" is 1 or more');
    expect(await why({ q: 'x', fields: ['essence'] })).toBe(`atlas_find: "fields" holds only ${FIND_FIELDS.join(', ')}, not "essence"`);
    expect(await why({ q: 'x', fields: 'band' })).toBe('atlas_find: "fields" is an array');
  });

  it('refuses a query kb.mjs find would read as a flag, before kb.mjs runs', async () => {
    expect(await find({ q: '--bogus' })).toMatchObject({ isError: true, content: [{ text: '"--bogus" starts with "-", which kb.mjs would read as a flag' }] });
  });
});

describe('atlas_get and atlas_brief, sized for a context', () => {
  const call = (atlas: Atlas, name: string, args: Record<string, unknown>): Promise<ToolResult> => atlas.handle('tools/call', { name, arguments: args }) as Promise<ToolResult>;

  it('ends a block with each element it pins, one a line, and names the block where it pins none', async () => {
    const atlas = new Atlas(root);
    const t = textOf(await call(atlas, 'atlas_get', { id: 'breaker', block: 'tradeoffs' }));
    const cites = t.slice(t.indexOf('\n\n## cites\n\n') + '\n\n## cites\n\n'.length).split('\n');
    expect(cites).toContain(cite);
    expect(cites.every((c) => /^breaker#tradeoffs[a-z0-9-]*@[0-9a-f]{8}$/.test(c))).toBe(true);
    expect(new Set(cites).size).toBe(cites.length);
    const rels = textOf(await call(atlas, 'atlas_get', { id: 'breaker', block: 'relationships' }));
    expect(rels.endsWith('\n\n## cites\n\nbreaker#relationships')).toBe(true);
    // JSON keeps kb.mjs's shape, so a parser sees no footer.
    expect(JSON.parse(textOf(await call(atlas, 'atlas_get', { id: 'breaker', block: 'tradeoffs', json: true })))).toMatchObject({ id: 'breaker' });
  });

  it('answers a whole page over the ceiling as its outline, and with full or a block the words themselves, never cut', async () => {
    const tree = makeSandbox();
    try {
      writeRecordFixture(tree.dir);
      const page = path.join(tree.dir, 'docs/patterns/distributed/resilience/breaker.md');
      const long = 'A long paragraph that the whole page carries. '.repeat(500);
      fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('<!--meta block=usage-->\n', `<!--meta block=usage-->\n\n${long}\n`));
      const atlas = new Atlas(tree.dir);
      const out: string[] = [];
      expect(await run(['get', 'breaker', '--json'], { out: (l) => out.push(l), err: () => undefined }, tree.dir)).toBe(0);
      const { blocks } = JSON.parse(out.join('\n')) as { blocks: Record<string, string> };
      const { description, ...others } = blocks;
      const whole = await call(atlas, 'atlas_get', { id: 'breaker' });
      expect(whole.isError).toBeUndefined();
      expect(textOf(whole)).toContain(`\n## description\n\n${String(description)}\n`);
      const listed = textOf(whole).split('\n').filter((l) => /^ {2}[a-z]+ +[\d,]+$/.test(l)).map((l) => l.trim().split(/ +/) as [string, string]);
      expect(listed).toEqual(Object.entries(others).map(([b, t]) => [b, t.length.toLocaleString('en-US')]));
      expect(textOf(await call(atlas, 'atlas_get', { id: 'breaker', block: 'usage' }))).toContain(long.trim());
      expect(textOf(await call(atlas, 'atlas_get', { id: 'breaker', full: true }))).toContain(long.trim());
      // With full, the JSON is the payload every surface shares, kb.mjs's own.
      const json = JSON.parse(textOf(await call(atlas, 'atlas_get', { id: 'breaker', json: true }))) as { outline: { blocks: Record<string, number> } };
      expect(json.outline.blocks).toEqual(Object.fromEntries(Object.entries(blocks).map(([b, t]) => [b, t.length])));
      expect((JSON.parse(textOf(await call(atlas, 'atlas_get', { id: 'breaker', json: true, full: true }))) as { blocks: Record<string, string> }).blocks).toEqual(blocks);
    } finally {
      tree.cleanup();
    }
  });

  it('cites every block a call names under one footer, and refuses the ones the page lacks by name', async () => {
    const atlas = new Atlas(root);
    const t = textOf(await call(atlas, 'atlas_get', { id: 'breaker', block: 'relationships,tradeoffs' }));
    const cites = t.slice(t.indexOf('\n\n## cites\n\n') + '\n\n## cites\n\n'.length).split('\n');
    expect(cites[0]).toBe('breaker#relationships');
    expect(cites).toContain(cite);
    const refused = await call(atlas, 'atlas_get', { id: 'breaker', block: 'usage,nope,neither' });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/^no block "nope", "neither" on breaker\. has: /);
  });

  it('briefs under the ceiling on the fixture, and passes a refusal through', async () => {
    const atlas = new Atlas(root);
    const t = textOf(await call(atlas, 'atlas_brief', { q: 'threads hang dependency' }));
    expect(t.length).toBeLessThan(BRIEF_CEILING);
    expect(t).toMatch(/^# brief: threads hang dependency\n\n## matches\n\nbreaker {2}\(pattern\/distributed\)/);
    expect(t).toContain('| Stop calling a failing thing | Breaker |');
    expect(t).not.toContain('Ride out a blip');
    expect(t).toContain('\n## related: breaker\n\nCombines with:\n  retry — Retry transient errors');
    expect(textOf(await call(atlas, 'atlas_brief', { q: 'zzyzx qwvx plugh' }))).toBe('no match for "zzyzx qwvx plugh"');
    expect((await call(atlas, 'atlas_brief', { q: '--bogus' })).isError).toBe(true);
  });
});

describe('briefText', () => {
  const match = (id: string, why: string | null = null): BriefJson['matches'][number] => ({ id, name: id, kind: 'pattern', band: 'b', essence: `the ${id} page`, path: `${id}.html`, why });
  const rel = (label: string, to: string, note = ''): BriefJson['related'][string][number] => ({ type: 'x', verb: 'x', label, to, note });
  const b: BriefJson = {
    query: 'q',
    matches: [match('alpha', 'the line that matched'), match('beta')],
    theme: { id: 'th', decide: 'Lead.\n| Situation | Reach for |\n| Need alpha | Alpha |\n| Need gamma | Gamma |' },
    related: { alpha: [rel('Combines with', 'beta', 'with a note'), rel('Combines with', 'gamma'), rel('Prevents', 'storm', 'a hazard')], beta: [rel('Combines with', 'alpha')] },
  };

  it('prints the matches, the decide rows naming them and the first page\'s relations, then the next step', () => {
    expect(briefText(b)).toBe(
      [
        '# brief: q',
        '',
        '## matches',
        '',
        'alpha  (pattern/b)  — the alpha page',
        '    ↳ the line that matched',
        'beta  (pattern/b)  — the beta page',
        '',
        '## theme: th — decide rows naming these pages',
        '',
        '| Situation | Reach for |',
        '| Need alpha | Alpha |',
        '',
        '## related: alpha',
        '',
        'Combines with:',
        '  beta — with a note',
        '  gamma',
        'Prevents:',
        '  storm — a hazard',
        '',
        "Next: atlas_get <id> with block usage or tradeoffs; it ends with the block's citations.",
      ].join('\n'),
    );
  });

  it('says when the theme has no decide block or no row names a page, and leaves out what it lacks', () => {
    expect(briefText({ ...b, theme: { id: 'th', decide: null } })).toContain('\n(no decide block on this theme)\n');
    expect(briefText({ ...b, theme: { id: 'th', decide: '| A | B |\n| other | row |' } })).toContain('\n(no decide row names these pages)\n');
    const bare = briefText({ ...b, theme: null, related: {} });
    expect(bare).not.toContain('## theme');
    expect(bare).not.toContain('## related');
    expect(briefText({ ...b, matches: [] })).toBe('no match for "q"');
  });

  it('cuts a section at the ceiling with a pointer to the rest, and drops one that cannot start', () => {
    const full = briefText(b);
    const cut = briefText(b, full.length - 5);
    expect(cut.length).toBeLessThanOrEqual(full.length - 5);
    expect(cut).toContain('  … more: atlas_related alpha');
    expect(cut).not.toContain('storm');
    const tight = briefText(b, briefText({ ...b, theme: null, related: {} }).length + 1);
    expect(tight).not.toContain('## theme');
    expect(tight).not.toContain('more rows');
  });
});

describe('decideRows', () => {
  it('keeps the header and the rows naming a page by id, by id in words or by name', () => {
    const table = '| S | R |\n| a | Circuit Breaker |\n| b | the read-through cache |\n| c | read through cache |\n| d | none |';
    expect(decideRows(table, [{ id: 'circuit-breaker', name: 'Circuit Breaker' }])).toEqual(['| S | R |', '| a | Circuit Breaker |']);
    expect(decideRows(table, [{ id: 'read-through-cache', name: 'Read-Through' }])).toEqual(['| S | R |', '| b | the read-through cache |', '| c | read through cache |']);
    expect(decideRows(table, [{ id: 'zz', name: 'Zz' }])).toBeNull();
  });
});

describe('argProblem', () => {
  const find = TOOLS[0] as Tool;
  const get = TOOLS[2] as Tool;
  const reindex = TOOLS.find((t) => t.name === 'atlas_reindex') as Tool;

  it('publishes a length for every string argument of every tool, and a pattern for every name of a thing in the tree', () => {
    for (const t of TOOLS) {
      for (const [key, p] of Object.entries(t.inputSchema.properties)) {
        if (p['type'] !== 'string') continue;
        if (p['enum'] === undefined) expect(p['maxLength'], `${t.name}.${key}`).toBeGreaterThan(0);
        if (key !== 'q' && p['enum'] === undefined) expect(typeof p['pattern'], `${t.name}.${key}`).toBe('string');
      }
      // What the table keeps for itself is never published.
      for (const p of Object.values(t.inputSchema.properties)) for (const own of ['shape', 'value', 'default']) expect(Object.keys(p), `${t.name} ${own}`).not.toContain(own);
    }
    expect(argProblem(get.op, { id: 'x'.repeat(128) })).toBeNull();
    expect(argProblem(get.op, { id: 'Breaker' })).toBe('"id" is lower-case letters, digits and hyphens, not starting with a hyphen');
  });

  it('passes arguments that fit and names the first that does not', () => {
    expect(argProblem(find.op, { q: 'x', limit: 3, kind: 'pattern' })).toBeNull();
    expect(argProblem(find.op, {})).toBe('missing argument "q"');
    expect(argProblem(find.op, { q: 'x', n: 3 })).toBe('unknown argument "n"; this tool takes q, kind, band, limit, lane, fields, tag');
    expect(argProblem(find.op, { q: 'x', limit: 50, fields: [] })).toBeNull();
    expect(argProblem(find.op, { q: 'x', limit: 51 })).toBe('"limit" is 50 or less');
    expect(argProblem(find.op, { q: 'x', fields: ['tags', 3] })).toBe('"fields" holds only name, band, path, tags, aliases, solves, passage, not 3');
    expect(argProblem(find.op, { q: 'x', lane: 'hybrid' })).toBeNull();
    expect(argProblem(find.op, { q: 'x', lane: 'vector' })).toBe('"lane" is one of keyword, hybrid');
    expect(argProblem(find.op, { q: 'x', constructor: 3 })).toMatch(/^unknown argument "constructor"/);
    expect(argProblem(find.op, { q: 'x', limit: 2.5 })).toBe('"limit" is an integer');
    expect(argProblem(find.op, { q: 'x', limit: '3' })).toBe('"limit" is an integer');
    expect(argProblem(find.op, { q: 7 })).toBe('"q" is a string');
    expect(argProblem(find.op, { q: '' })).toBe('"q" is not empty');
    expect(argProblem(find.op, { q: 'x', limit: 0 })).toBe('"limit" is 1 or more');
    expect(argProblem(get.op, { id: 'x', json: 'yes' })).toBe('"json" is a boolean');
  });

  it('holds a list of ids to its length and each id to the pattern of a page id', () => {
    expect(argProblem(reindex.op, {})).toBeNull();
    expect(argProblem(reindex.op, { ids: ['breaker', 'retry'], dry: true })).toBeNull();
    expect(argProblem(reindex.op, { ids: [] })).toBe('"ids" holds at least 1');
    expect(argProblem(reindex.op, { ids: Array.from({ length: 65 }, (_, i) => `p${String(i)}`) })).toBe('"ids" holds at most 64');
    expect(argProblem(reindex.op, { ids: ['Breaker'] })).toBe('"ids" holds lower-case letters, digits and hyphens, not starting with a hyphen, not "Breaker"');
    expect(argProblem(reindex.op, { ids: ['--all'] })).toMatch(/^"ids" holds lower-case/);
    expect(argProblem(reindex.op, { ids: [3] })).toMatch(/^"ids" holds lower-case/);
    expect(argProblem(reindex.op, { ids: ['a'.repeat(129)] })).toMatch(/^"ids" holds lower-case/);
    expect(argProblem(reindex.op, { ids: 'breaker' })).toBe('"ids" is an array');
  });
});

describe('stampOf', () => {
  it('changes when a file under docs/ changes, and only then', () => {
    const at = (t: number) => (): number => t;
    const before = stampOf(root, at(0));
    expect(stampOf(root, at(STAMP_WINDOW_MS))).toBe(before);
    const file = path.join(root, 'docs/data/tags.json');
    const t = fs.statSync(file).mtime;
    fs.utimesSync(file, t, new Date(t.getTime() + 5000));
    try {
      expect(stampOf(root, at(2 * STAMP_WINDOW_MS))).not.toBe(before);
    } finally {
      fs.utimesSync(file, t, t);
    }
  });

  it('answers a burst from one walk, and walks again after the window, in either direction of the clock', () => {
    const walks = vi.spyOn(fs, 'readdirSync');
    try {
      const a = stampOf(root, () => 10_000);
      const n = walks.mock.calls.length;
      expect(stampOf(root, () => 10_000 + STAMP_WINDOW_MS - 1)).toBe(a);
      expect(stampOf(root, () => 10_000 - STAMP_WINDOW_MS + 1)).toBe(a);
      expect(walks.mock.calls.length).toBe(n);
      stampOf(root, () => 10_000 + STAMP_WINDOW_MS);
      expect(walks.mock.calls.length).toBeGreaterThan(n);
    } finally {
      walks.mockRestore();
    }
  });

  it('keeps one window per root', () => {
    const other = makeSandbox();
    try {
      writeRecordFixture(other.dir);
      expect(stampOf(other.dir, () => 20_000)).not.toBe(stampOf(root, () => 20_000));
    } finally {
      other.cleanup();
    }
  });
});

describe('versionOf', () => {
  it('reads package.json once per directory', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), '{"version":"9.9.9"}');
      expect(versionOf(dir)).toBe('9.9.9');
      fs.writeFileSync(path.join(dir, 'package.json'), '{"version":"1.0.0"}');
      expect(versionOf(dir)).toBe('9.9.9');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('ENV_HELP', () => {
  it('lists every variable once and the help prints each', () => {
    const names = ENV_HELP.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    for (const e of ENV_HELP) expect(helpText()).toContain(`  ${e.name}  ${e.text}\n`);
  });
});

/** A writable that keeps what is written to it. */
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

describe('serve and main, in-process', () => {
  it('serves over the given streams until stdin ends, from --root or KB_ROOT', async () => {
    for (const [argv, env] of [[['--root', root], {}], [[], { KB_ROOT: root }]] as const) {
      const stdin = new PassThrough();
      const out = sink();
      const err = sink();
      const done = serve(argv, { stdin, stdout: out.stream, stderr: err.stream }, env);
      stdin.end(`${request(1, 'ping')}\n`);
      expect(await done).toBe(0);
      expect(out.text()).toBe('{"jsonrpc":"2.0","id":1,"result":{}}\n');
      expect(err.text()).toBe(`mcp: serving ${root}\n`);
    }
  });

  it('answers a ping while a reindex embeds, reports its progress, and ends the embedding of a cancelled find', async () => {
    const own = makeSandbox();
    writeRecordFixture(own.dir);
    /** The embedder's requests as they come, each answered when the test says. */
    const asked: { readonly signal: AbortSignal; answer(): void }[] = [];
    const restore = setTransport({
      fetch: (url, init) => {
        if (String(url).endsWith('/api/tags')) return Promise.resolve(Response.json({ models: [] }));
        const { input } = JSON.parse(init?.body as string) as { input: string[] };
        const signal = init?.signal as AbortSignal;
        return new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason as Error));
          asked.push({ signal, answer: () => void hashEmbedder.embed(input).then((embeddings) => resolve(Response.json({ embeddings }))) });
        });
      },
    });
    try {
      const stdin = new PassThrough();
      const out = sink();
      const err = sink();
      const done = serve(['--root', own.dir], { stdin, stdout: out.stream, stderr: err.stream }, { ATLAS_RAG_STORE: 'file:tmp/flight.json', ATLAS_RAG_EMBED: 'ollama:m' });
      const lines = (): Record<string, unknown>[] => out.text().split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Record<string, unknown>);
      stdin.write(`${request(1, 'tools/call', { name: 'atlas_reindex', arguments: {}, _meta: { progressToken: 'r' } })}\n`);
      await vi.waitFor(() => expect(asked).toHaveLength(1), { timeout: 20_000 });
      stdin.write(`${request(2, 'ping')}\n`);
      await vi.waitFor(() => expect(lines()).toEqual([{ jsonrpc: '2.0', id: 2, result: {} }]));
      let next = 0;
      await vi.waitFor(
        () => {
          for (; next < asked.length; next += 1) (asked[next] as { answer(): void }).answer();
          expect(lines().at(-1)).toMatchObject({ id: 1 });
        },
        { timeout: 20_000 },
      );
      const reindexed = (lines().at(-1) as { result: ToolResult }).result.structuredContent as { added: number; fresh: boolean };
      expect(reindexed.fresh).toBe(true);
      const progress = lines().filter((l) => l['method'] === 'notifications/progress').map((l) => l['params'] as { progressToken: string; progress: number; total: number });
      expect(progress.length).toBeGreaterThan(0);
      expect(progress.at(-1)).toEqual({ progressToken: 'r', progress: reindexed.added, total: reindexed.added });

      const before = asked.length;
      stdin.write(`${callLine(3, 'atlas_find', { q: 'threads hang dependency' })}\n`);
      await vi.waitFor(() => expect(asked).toHaveLength(before + 1), { timeout: 20_000 });
      stdin.end(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 3 } })}\n`);
      expect(await done).toBe(0);
      expect(asked.at(-1)?.signal.aborted).toBe(true);
      expect(asked).toHaveLength(before + 1);
      expect(lines().map((l) => l['id'])).not.toContain(3);
    } finally {
      restore();
      own.cleanup();
    }
  }, 60_000);

  it('writes a fallback to the given stderr, and an Atlas built without one to the process\'s', async () => {
    const stdin = new PassThrough();
    const out = sink();
    const err = sink();
    const done = serve(['--root', root], { stdin, stdout: out.stream, stderr: err.stream }, { ATLAS_RAG_STORE: 'ftp:x' });
    stdin.end(`${callLine(1, 'atlas_find', { q: 'retry' })}\n`);
    expect(await done).toBe(0);
    expect(err.text()).toBe(
      `mcp: serving ${root}\nmcp: the hybrid lane failed: --store ftp:x names no store; known schemes: file:<path>, sqlite:<path>\nmcp: atlas_find answered on the keyword lane: the hybrid lane failed: the store is named in a form this program cannot open\n`,
    );
    expect(out.text()).not.toContain('--store ftp:x');
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      await new Atlas(root, { ATLAS_RAG_STORE: 'ftp:x' }).handle('tools/call', { name: 'atlas_find', arguments: { q: 'retry' } });
      expect(write).toHaveBeenCalledWith(expect.stringMatching(/^mcp: atlas_find answered on the keyword lane: .*\n$/));
    } finally {
      write.mockRestore();
    }
  });

  it('prints the help on --help and -h, and exits 2 on misuse', async () => {
    for (const flag of ['--help', '-h']) {
      const out = sink();
      expect(await serve([flag], { stdin: new PassThrough(), stdout: out.stream, stderr: sink().stream }, {})).toBe(0);
      expect(out.text()).toBe(`${helpText()}\n`);
    }
    for (const argv of [['--port'], ['--root'], ['--root', path.join(root, 'nowhere')]]) {
      const out = sink();
      const err = sink();
      expect(await serve(argv, { stdin: new PassThrough(), stdout: out.stream, stderr: err.stream }, {})).toBe(2);
      expect(out.text()).toBe('');
      expect(err.text()).toMatch(new RegExp(`^mcp: .+\\n${USAGE.replace(/[[\]]/g, '\\$&')}\\n$`));
    }
  });

  it('runs only as the entry point, sets the exit code, and reports a crash with exit 2', async () => {
    const url = pathToFileURL(FILE).href;
    main(url, ['node', '/elsewhere.js']);
    main(url, ['node']);
    const before = process.exitCode;
    try {
      const out = sink();
      main(url, ['node', FILE, '--help'], { stdin: new PassThrough(), stdout: out.stream, stderr: sink().stream });
      await vi.waitFor(() => expect(out.text()).toContain('Tools:'));
      await vi.waitFor(() => expect(process.exitCode).toBe(0));
      const stdin = new PassThrough();
      const err = sink();
      const broken = new Writable({
        write(_c, _e, done) {
          done();
        },
      });
      broken.write = (): never => {
        throw new Error('stdout closed');
      };
      main(url, ['node', FILE, '--root', root], { stdin, stdout: broken, stderr: err.stream });
      stdin.end(`${request(1, 'ping')}\n`);
      await vi.waitFor(() => expect(err.text()).toContain('mcp: Error: stdout closed'));
      await vi.waitFor(() => expect(process.exitCode).toBe(2));
    } finally {
      process.exitCode = before;
    }
  });
});
