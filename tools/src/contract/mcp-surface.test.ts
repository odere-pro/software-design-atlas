/**
 * The MCP tool surface, contract kb-mcp/1 (schema/kb-mcp-1.json), held to a
 * run of the server. The server (tools/src/mcp/server.ts) runs in-process over
 * the record fixture tree (`writeRecordFixture`), which has no vector store,
 * and answers `tools/list` and three `atlas_find` calls on the keyword lane:
 * one compact, one naming every field, and one asking for the hybrid lane,
 * which falls back and says why. What it answers is held two ways.
 *
 * Against the schema, in the form the repo checks (every object closed, every
 * key in the order the schema lists it), together with the handshake's
 * `serverInfo` and one hybrid envelope over a store synced with the hash
 * embedder, which the golden leaves out because its words follow the hybrid
 * strategy's settings rather than the contract.
 *
 * Against tools/src/contract/golden-output/kb-mcp-1.json, byte for byte and
 * line by line, so a changed tool description, argument, envelope key or key
 * order fails with the line that moved and is reviewed in the golden's diff.
 * The golden sits beside golden/ and not in it: golden/ holds the frozen
 * copies of the schemas, one per schema file, and evolution.ts names any
 * other file there.
 *
 *   KB_GOLDEN=update   write the golden from what the server answers now, in
 *                      place of comparing: `KB_GOLDEN=update make tools-test T=mcp-surface`
 *
 * A missing golden is a failure, never a file written quietly.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Corpus } from '../kb/corpus.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { formatFinding, readSchemaDir, type SchemaSet } from '../lib/json-schema.js';
import { makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { keyOrderProblemsOf } from '../lib/schema-order.js';
import { Atlas, TOOLS, type ToolResult } from '../mcp/server.js';
import { hashEmbedder } from '../rag/embed.js';
import { ragOf } from '../rag/rag.js';
import { fileStore } from '../rag/store.js';
import { sync } from '../rag/sync.js';

import { CONTRACTS, contractSchemas, SCHEMA_BASES, schemaDir, schemaUrl } from './contract.js';

const UPDATE = (process.env['KB_GOLDEN'] ?? '') === 'update';

/** The golden of the server's answers. */
const GOLDEN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'golden-output', `${SCHEMA_BASES.mcp}.json`);

/** The `atlas_find` calls the golden holds, each answered on the keyword lane of a tree with no store. */
const FIND_CALLS: readonly Readonly<Record<string, unknown>>[] = [
  { q: 'threads hang dependency', limit: 3 },
  { q: 'threads hang dependency', limit: 2, fields: ['name', 'band', 'path', 'tags', 'aliases', 'solves', 'passage'] },
  { q: 'threads hang dependency', limit: 1, lane: 'hybrid' },
];

/** The id of one definition of kb-mcp-1.json, as `SchemaSet.validate` takes it. */
const def = (name: string): string => `${schemaUrl(SCHEMA_BASES.mcp)}#/$defs/${name}`;

/** The text of a tool result, parsed. */
const parsed = (r: unknown): unknown => JSON.parse(((r as ToolResult).content[0] as { text: string }).text) as unknown;

/** What the server answers, in the shape the golden is written in. */
interface Surface {
  readonly 'tools/list': unknown;
  readonly atlas_find: readonly { readonly arguments: Readonly<Record<string, unknown>>; readonly envelope: unknown }[];
}

/** The golden's text: two-space JSON with one newline at the end. */
const textOf = (surface: Surface): string => `${JSON.stringify(surface, null, 2)}\n`;

/**
 * Hold `text` to the golden at `file`, line by line so that a failure names
 * the line, or write it when `update` is set. A golden that is not there is a
 * failure.
 */
function holdToGolden(file: string, text: string, update: boolean): void {
  if (update) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return;
  }
  if (!fs.existsSync(file)) throw new Error(`no golden: ${file} is missing; write it with KB_GOLDEN=update`);
  expect(text.split('\n')).toEqual(fs.readFileSync(file, 'utf8').split('\n'));
}

let sb: Sandbox;
let atlas: Atlas;
let surface: Surface;
let schemas: SchemaSet;
const logged: string[] = [];

/** What is wrong with `value` against the definition `name`: the closed form's findings, then the key-order problems. */
const problems = (name: string, value: unknown): string[] => [
  ...schemas.validate(def(name), value).map(formatFinding),
  ...keyOrderProblemsOf(readSchemaDir(schemaDir(REPO_ROOT)), def(name), value),
];

beforeAll(async () => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  atlas = new Atlas(sb.dir, {}, (line) => logged.push(line));
  const findings = [];
  for (const args of FIND_CALLS) findings.push({ arguments: args, envelope: parsed(await atlas.handle('tools/call', { name: 'atlas_find', arguments: args })) });
  surface = { 'tools/list': await atlas.handle('tools/list', undefined), atlas_find: findings };
  schemas = contractSchemas(REPO_ROOT, { closed: true });
});
afterAll(() => sb.cleanup());

describe('the server, against kb-mcp-1', () => {
  it('lists every tool as toolsList describes them, each by its own definition', () => {
    expect(problems('toolsList', surface['tools/list'])).toEqual([]);
    const branches = (JSON.parse(fs.readFileSync(path.join(schemaDir(REPO_ROOT), `${SCHEMA_BASES.mcp}.json`), 'utf8')) as {
      $defs: { toolsList: { properties: { tools: { items: { anyOf: { $ref: string }[] } } } } } & Record<string, { properties: { name: { const: string } } }>;
    }).$defs;
    const named = branches.toolsList.properties.tools.items.anyOf.map((b) => (branches[b.$ref.replace('#/$defs/', '')] as { properties: { name: { const: string } } }).properties.name.const);
    expect(named).toEqual(TOOLS.map((t) => t.name));
  });

  it('answers each atlas_find call with an envelope find describes, on the keyword lane, the hybrid call saying why it fell back', () => {
    for (const { arguments: args, envelope } of surface.atlas_find) expect(problems('find', envelope), JSON.stringify(args)).toEqual([]);
    expect(surface.atlas_find.map((f) => (f.envelope as { lane: string }).lane)).toEqual(['keyword', 'keyword', 'keyword']);
    expect((surface.atlas_find[2]?.envelope as { fallback: string }).fallback).toBe('the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set');
    expect(logged).toEqual(['mcp: atlas_find answered on the keyword lane: the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set']);
  });

  it('names kb-mcp/1 in the handshake, as serverInfo describes it', async () => {
    const { serverInfo } = (await atlas.handle('initialize', undefined)) as { serverInfo: { contract: string } };
    expect(problems('serverInfo', serverInfo)).toEqual([]);
    expect(serverInfo.contract).toBe(CONTRACTS.mcp);
  });

  it('answers on the hybrid lane, over a store, with the store and each hit\'s document find describes', async () => {
    const STORE = 'tmp/rag.json';
    const set = ragOf(new Corpus(sb.dir));
    const docs = set.rows.map((row, i) => ({ row, body: set.docs[i]?.body as string }));
    await sync({ docs, store: fileStore(path.join(sb.dir, STORE)), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint: set.header.fingerprint });
    const hybrid = new Atlas(sb.dir, { ATLAS_RAG_STORE: `file:${STORE}` }, () => undefined);
    const envelope = parsed(await hybrid.handle('tools/call', { name: 'atlas_find', arguments: { q: 'zzyzx qwvx plugh', fields: ['name', 'tags'] } })) as {
      lane: string;
      hits: { doc: unknown }[];
    };
    expect(envelope.lane).toBe('hybrid');
    expect(envelope.hits.length).toBeGreaterThan(0);
    expect(envelope.hits.every((h) => h.doc !== null)).toBe(true);
    expect(problems('find', envelope)).toEqual([]);
  });

  it('is refused where it breaks the contract: an unknown tool, a missing envelope key, an extra hit key or argument, a key out of order', () => {
    const list = structuredClone(surface['tools/list']) as { tools: Record<string, unknown>[] };
    const unknown = { ...list, tools: [...list.tools, { ...list.tools[1], name: 'atlas_nope' }] };
    expect(problems('toolsList', unknown).length).toBeGreaterThan(0);
    const extraArgument = structuredClone(list);
    ((extraArgument.tools[1] as { inputSchema: { properties: Record<string, unknown> } }).inputSchema.properties)['extra'] = { type: 'string', minLength: 1, description: 'x' };
    expect(problems('toolsList', extraArgument)).toContain('/tools/1: must match a schema in anyOf (anyOf)');

    const envelope = structuredClone(surface.atlas_find[0]?.envelope) as Record<string, unknown> & { hits: Record<string, unknown>[] };
    const { fallback: _dropped, ...noFallback } = envelope;
    expect(problems('find', noFallback)).toContain("/: must have required property 'fallback' (required)");
    const extraKey = structuredClone(envelope);
    (extraKey.hits[0] as Record<string, unknown>)['score'] = 1;
    expect(problems('find', extraKey)).toContain('/hits/0: must NOT have additional property "score" (additionalProperties)');
    const { lane, ...rest } = envelope;
    expect(problems('find', { ...rest, lane })).toEqual(['/: from key 1 printed store, fallback, settings, hits, … where the schema lists lane, store, fallback, settings, …']);
  });
});

describe('the golden of the server\'s answers', () => {
  it('holds what the server answers byte for byte', () => {
    holdToGolden(GOLDEN, textOf(surface), UPDATE);
  });

  it('fails on a missing golden, and on one that differs by one character', () => {
    const odd = makeSandbox();
    try {
      const file = path.join(odd.dir, 'kb-mcp-1.json');
      expect(() => holdToGolden(file, textOf(surface), false)).toThrow(/no golden: .*kb-mcp-1\.json is missing/);
      holdToGolden(file, textOf(surface).replace('"atlas_find"', '"atlas_fnd"'), true);
      expect(() => holdToGolden(file, textOf(surface), false)).toThrow();
      holdToGolden(file, textOf(surface), true);
      expect(() => holdToGolden(file, textOf(surface), false)).not.toThrow();
    } finally {
      odd.cleanup();
    }
  });
});
