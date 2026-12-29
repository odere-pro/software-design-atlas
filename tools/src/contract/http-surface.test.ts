/**
 * The HTTP surface, contract kb-http/1 (schema/kb-http-1.json), held to a run
 * of the server. The server (tools/src/mcp/http.ts) runs in-process on a free
 * port of 127.0.0.1 over the record fixture tree (`writeRecordFixture`), and
 * what it answers to `GET /`, `GET /healthz`, `GET /tools`, a tool call the
 * knowledge base refuses (422) and arguments that do not fit (400) is checked
 * against the schema in the form the repo checks: every object closed, every
 * key in the order the schema lists it. `GET /tools` resolves through the
 * schema's `$ref` into kb-mcp-1.json, so the two contracts are held to one
 * tool list.
 *
 * What each tool answers is kb-mcp/1's, held by mcp-surface.test.ts; this
 * suite holds only the HTTP envelope around it.
 */

import http from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { writeRecordFixture } from '../lib/fixtures.js';
import { formatFinding, readSchemaDir, type SchemaSet } from '../lib/json-schema.js';
import { makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { keyOrderProblemsOf } from '../lib/schema-order.js';
import { createHttpServer } from '../mcp/http.js';
import { Atlas } from '../mcp/server.js';

import { CONTRACTS, contractSchemas, SCHEMA_BASES, schemaDir, schemaUrl } from './contract.js';

/** The id of one definition of kb-http-1.json, as `SchemaSet.validate` takes it. */
const def = (name: string): string => `${schemaUrl(SCHEMA_BASES.http)}#/$defs/${name}`;

/** One answer: its status and its body, parsed. */
interface Answer {
  readonly status: number;
  readonly body: unknown;
}

let sb: Sandbox;
let server: http.Server;
let port: number;
let schemas: SchemaSet;

/** One request to the server, its body written whole when given. */
function ask(method: string, target: string, body?: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const headers = body === undefined ? {} : { 'content-type': 'application/json' };
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode as number, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** What is wrong with `value` against the definition `name`: the closed form's findings, then the key-order problems. */
const problems = (name: string, value: unknown): string[] => [
  ...schemas.validate(def(name), value).map(formatFinding),
  ...keyOrderProblemsOf(readSchemaDir(schemaDir(REPO_ROOT)), def(name), value),
];

beforeAll(async () => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  server = createHttpServer(new Atlas(sb.dir, {}, () => undefined), { host: '127.0.0.1', token: null, cors: [], logBodies: false, log: () => undefined });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
  schemas = contractSchemas(REPO_ROOT, { closed: true });
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  sb.cleanup();
});

describe('the server, against kb-http-1', () => {
  it('answers GET / as info describes it, naming kb-http/1 and kb-mcp/1', async () => {
    const a = await ask('GET', '/');
    expect(a.status).toBe(200);
    expect(problems('info', a.body)).toEqual([]);
    expect(a.body).toMatchObject({ contract: CONTRACTS.http, tools: CONTRACTS.mcp });
  });

  it('answers GET /healthz as health describes it', async () => {
    const a = await ask('GET', '/healthz');
    expect([a.status, problems('health', a.body)]).toEqual([200, []]);
  });

  it('answers GET /tools as toolsList describes it, through kb-mcp-1', async () => {
    const a = await ask('GET', '/tools');
    expect([a.status, problems('toolsList', a.body)]).toEqual([200, []]);
  });

  it('answers a tool call as toolResult describes it, 200 and 422 alike', async () => {
    const found = await ask('POST', '/tools/atlas_find', '{"q":"threads hang dependency","lane":"keyword"}');
    expect([found.status, problems('toolResult', found.body)]).toEqual([200, []]);
    const refused = await ask('POST', '/tools/atlas_get', '{"id":"no-such-page"}');
    expect([refused.status, problems('toolResult', refused.body)]).toEqual([422, []]);
    expect(refused.body).toMatchObject({ isError: true });
  });

  it('answers a failure as error describes it', async () => {
    const a = await ask('POST', '/tools/atlas_find', '{}');
    expect([a.status, problems('error', a.body)]).toEqual([400, []]);
    const b = await ask('GET', '/nowhere');
    expect([b.status, problems('error', b.body)]).toEqual([404, []]);
  });

  it('is refused where it breaks the contract: another contract, an extra key, a key out of order, an unknown code', () => {
    const info = { name: 'software-design-atlas', version: '0.1.0', contract: 'kb-http/1', tools: 'kb-mcp/1', routes: ['GET /', 'GET /healthz', 'GET /tools', 'GET /tools/<name>', 'POST /tools/<name>'] };
    expect(problems('info', info)).toEqual([]);
    expect(problems('info', { ...info, contract: 'kb-http/2' })).toContain('/contract: must be equal to constant (const)');
    expect(problems('info', { ...info, extra: 1 })).toContain('/: must NOT have additional property "extra" (additionalProperties)');
    const { name, ...rest } = info;
    expect(problems('info', { ...rest, name })).toEqual(['/: from key 1 printed version, contract, tools, routes, … where the schema lists name, version, contract, tools, …']);
    expect(problems('error', { error: { code: 1, message: 'x' } })).toContain('/error/code: must be equal to one of the allowed values (enum)');
    expect(problems('toolResult', { content: [], isError: false }).length).toBeGreaterThan(0);
  });
});
