/**
 * The OpenAPI document (tools/src/mcp/openapi.ts) against the OpenAPI 3.1
 * schema vendored at tools/src/contract/vendor/openapi-3.1.json, never
 * fetched here, and against the operation table and the HTTP server it
 * describes: every operation once, every parameter an argument of the table
 * with the schema the MCP tool publishes, every status http.ts writes
 * documented. And the Swagger UI page: the pinned CDN files and the policy.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { SCHEMA_BASES } from '../contract/contract.js';
import { OPS, publishedArg } from '../kb/ops.js';
import { foreignCheck, formatFinding, type JsonSchema } from '../lib/json-schema.js';

import { DEFAULT_HOST, DEFAULT_PORT } from './http.js';
import { describeLimit } from './limits.js';
import { CDN_ORIGIN, DEFAULT_SERVER, docsHtml, DOCS_CSP, openapiOf, STATUSES, SWAGGER_UI_BASE, SWAGGER_UI_SRI, SWAGGER_UI_VERSION } from './openapi.js';
import { TOOLS } from './server.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * The vendored OpenAPI 3.1 schema, its `$dynamicRef: "#meta"` written as the
 * `$ref` to `#/$defs/schema` it stands for under the default dialect: ajv
 * resolves the dynamic reference against the wrong schema (json-schema.ts
 * `foreignCheck`).
 */
function oasSchema(): JsonSchema {
  const text = fs.readFileSync(path.join(HERE, '../contract/vendor/openapi-3.1.json'), 'utf8');
  return JSON.parse(text.replaceAll('"$dynamicRef": "#meta"', '"$ref": "#/$defs/schema"')) as JsonSchema;
}

const check = foreignCheck(oasSchema());

/** A document's findings against the OpenAPI 3.1 schema, one line each. */
const findings = (doc: unknown): string[] => check(doc).map(formatFinding);

type Doc = {
  info: { title: string; version: string; description: string };
  servers: { url: string; description: string }[];
  security?: unknown;
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown>; responses: Record<string, unknown>; securitySchemes: Record<string, unknown> };
};
type Operation = {
  operationId: string;
  parameters?: { name: string; in: string; required: boolean; schema: unknown; style?: string; explode?: boolean }[];
  requestBody?: { content: { 'application/json': { schema: unknown; example: unknown } } };
  responses: Record<string, unknown>;
  security?: unknown;
};

const doc = openapiOf('1.2.3', { tokenRequired: false }) as unknown as Doc;

describe('the document', () => {
  it('is an OpenAPI 3.1 document, with and without a token, and the schema refuses one that is not', () => {
    expect(findings(doc)).toEqual([]);
    expect(findings(openapiOf('1.2.3', { tokenRequired: true, server: 'http://localhost:9000' }))).toEqual([]);
    expect(findings({ openapi: '3.1.0', info: { title: 'x' }, paths: {} })).toContain("/info: must have required property 'version' (required)");
  });

  it('names the Atlas, the version given and both contracts, and the default server when none is given', () => {
    expect(doc.info.title).toBe('Software Design Atlas');
    expect(doc.info.version).toBe('1.2.3');
    expect(doc.info.description).toContain('kb-http/1');
    expect(doc.info.description).toContain('kb-mcp/1');
    expect(doc.servers).toEqual([{ url: DEFAULT_SERVER, description: 'this server' }]);
    expect(DEFAULT_SERVER).toBe(`http://${DEFAULT_HOST}:${String(DEFAULT_PORT)}`);
    const site = openapiOf('1.2.3', { tokenRequired: false, serverDescription: 'run make http' }) as unknown as Doc;
    expect(site.servers).toEqual([{ url: DEFAULT_SERVER, description: 'run make http' }]);
  });

  it('carries every operation once, as a POST named for its tool, and a GET of the same name with _get', () => {
    const ids = Object.values(doc.paths).flatMap((item) => Object.values(item).map((o) => o.operationId));
    expect(new Set(ids).size).toBe(ids.length);
    for (const tool of TOOLS) {
      expect(ids.filter((id) => id === tool.name), tool.name).toHaveLength(1);
      expect(doc.paths[`/tools/${tool.name}`]?.['post']?.operationId).toBe(tool.name);
      expect(doc.paths[`/tools/${tool.name}`]?.['get']?.operationId).toBe(`${tool.name}_get`);
    }
    expect(Object.keys(doc.paths).filter((p) => p.startsWith('/tools/'))).toEqual(TOOLS.map((t) => `/tools/${t.name}`));
    expect(Object.keys(doc.paths).filter((p) => !p.startsWith('/tools/'))).toEqual(['/', '/healthz', '/tools', '/openapi.json', '/docs', '/mcp']);
  });

  it('gives each GET parameter the name and the schema of an argument of the table, a list comma-separated, and each POST the tool\'s inputSchema', () => {
    for (const op of OPS) {
      const item = doc.paths[`/tools/atlas_${op.name}`] as Record<string, Operation>;
      const post = item['post'] as Operation;
      expect(post.requestBody?.content['application/json'].schema, op.name).toEqual(TOOLS.find((t) => t.op === op)?.inputSchema);
      expect(post.requestBody?.content['application/json'].example, op.name).toEqual(op.example);
      if (op.writes) {
        expect(Object.keys((item['get'] as Operation).responses)).toEqual(['405']);
        continue;
      }
      const params = (item['get'] as Operation).parameters ?? [];
      expect(params.map((p) => p.name), op.name).toEqual(Object.keys(op.args));
      for (const p of params) {
        const arg = op.args[p.name];
        expect(p.in).toBe('query');
        expect(p.required, `${op.name} ${p.name}`).toBe(op.required.includes(p.name));
        expect(p.schema, `${op.name} ${p.name}`).toEqual(publishedArg(arg as NonNullable<typeof arg>));
        if (arg?.type === 'array') expect([p.style, p.explode]).toEqual(['form', false]);
      }
    }
  });

  it('documents every status http.ts writes but the CORS preflight\'s 204, each by a response component that every operation references by name', () => {
    const source = fs.readFileSync(path.join(HERE, 'http.ts'), 'utf8');
    const written = new Set([...source.matchAll(/(?:fail\(\[|send\()(\d{3})\b/g)].map((m) => Number(m[1])));
    written.delete(204);
    expect([...written].sort((a, b) => a - b)).toEqual(expect.arrayContaining([200, 202, 400, 401, 403, 404, 405, 409, 413, 414, 415, 429, 500, 503]));
    // A refused call is answered 422 through `result`, not by a literal status.
    expect(source).toContain('send(r.isError === true ? 422 : 200, r)');
    written.add(422);
    const documented = new Set(Object.values(doc.paths).flatMap((item) => Object.values(item).flatMap((o) => Object.keys(o.responses).map(Number))));
    for (const status of written) expect(documented.has(status), String(status)).toBe(true);
    for (const status of written) if (status !== 200) expect(Object.keys(doc.components.responses)).toContain(STATUSES[status]?.name);
  });

  it('copies the components from kb-http-1.json, and refers to the tool list by kb-mcp-1.json\'s published URL', () => {
    const http = JSON.parse(fs.readFileSync(path.join(HERE, '../contract/schema', `${SCHEMA_BASES.http}.json`), 'utf8')) as { $defs: Record<string, unknown> };
    for (const name of ['info', 'health', 'error', 'toolResult']) expect(doc.components.schemas[name], name).toEqual(http.$defs[name]);
    expect(JSON.stringify(doc.paths['/tools'])).toContain(`/schema/${SCHEMA_BASES.mcp}.json#/$defs/toolsList`);
  });

  it('asks for the bearer token everywhere when the server has one, but of the document and its page, and of atlas_reindex always', () => {
    expect(doc.security).toBeUndefined();
    expect(doc.components.securitySchemes).toEqual({ bearer: { type: 'http', scheme: 'bearer', description: expect.any(String) as string } });
    expect(doc.paths['/tools/atlas_reindex']?.['post']?.security).toEqual([{ bearer: [] }]);
    const locked = openapiOf('1.2.3', { tokenRequired: true }) as unknown as Doc;
    expect(locked.security).toEqual([{ bearer: [] }]);
    for (const route of ['/openapi.json', '/docs']) expect(locked.paths[route]?.['get']?.security, route).toEqual([]);
  });
});

describe('the Swagger UI page', () => {
  it('loads the pinned files from the CDN, starts on /openapi.json with Try it out on, and carries its policy', () => {
    const html = docsHtml(false);
    expect(SWAGGER_UI_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(SWAGGER_UI_BASE).toBe(`https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_UI_VERSION}/`);
    expect(html).toContain(`<link rel="stylesheet" href="${SWAGGER_UI_BASE}swagger-ui.css"`);
    expect(html).toContain(`<script src="${SWAGGER_UI_BASE}swagger-ui-bundle.js"`);
    expect(html).toContain("url: '/openapi.json'");
    expect(html).toContain('tryItOutEnabled: true');
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${DOCS_CSP}">`);
    expect(html).not.toContain('Authorize');
    expect(docsHtml(true)).toContain('press Authorize');
  });

  it('gives every CDN tag the integrity digest recorded for its file, and anonymous CORS', () => {
    const tags = docsHtml(false).match(/<(?:link|script)\b[^>]*(?:href|src)="https:[^>]*>/g) ?? [];
    expect(tags).toHaveLength(Object.keys(SWAGGER_UI_SRI).length);
    for (const tag of tags) {
      const file = /(?:href|src)="[^"]*\/([^/"]+)"/.exec(tag)?.[1] ?? '';
      expect(SWAGGER_UI_SRI[file as keyof typeof SWAGGER_UI_SRI], file).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
      expect(tag).toContain(`integrity="${SWAGGER_UI_SRI[file as keyof typeof SWAGGER_UI_SRI]}"`);
      expect(tag).toContain('crossorigin="anonymous"');
    }
  });

  it('says the page\'s own Origin passes, as http.ts accepts a same-origin request', () => {
    expect(docsHtml(false)).toContain('names the server itself');
    expect(docsHtml(false)).not.toContain('refuses');
  });

  it('writes the limits it names from limits.ts, not as literals', () => {
    expect(STATUSES[413]?.description).toBe(`The body is over ${describeLimit('MAX_BODY_BYTES')}.`);
    expect(STATUSES[414]?.description).toContain(describeLimit('MAX_URL_BYTES'));
    expect(STATUSES[429]?.description).toContain(describeLimit('MAX_IN_FLIGHT'));
  });

  it('allows scripts and styles from the CDN alone, the start script by its hash, and requests to the server alone', () => {
    const rules = Object.fromEntries(DOCS_CSP.split('; ').map((r) => [r.split(' ')[0], r.split(' ').slice(1)]));
    expect(rules['default-src']).toEqual(["'none'"]);
    expect(rules['script-src']?.[0]).toBe(CDN_ORIGIN);
    expect(rules['script-src']?.[1]).toMatch(/^'sha256-[A-Za-z0-9+/]+=*'$/);
    expect(rules['style-src']).toEqual([CDN_ORIGIN]);
    expect(rules['connect-src']).toEqual(["'self'"]);
    const origins = new Set(DOCS_CSP.match(/https?:\/\/[^\s;]+/g));
    expect([...origins]).toEqual([CDN_ORIGIN]);
  });
});
