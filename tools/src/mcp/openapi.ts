/**
 * The HTTP surface of the Software Design Atlas described as an OpenAPI 3.1
 * document, and the Swagger UI page that renders it, both built from the
 * operation table (tools/src/kb/ops.ts) when asked, so the description cannot
 * drift from the routes http.ts serves.
 *
 *   openapiOf   the document: one path per operation, `/tools/atlas_<op>`,
 *               with a GET (each argument a query parameter, a list written
 *               comma-separated) and a POST (the arguments as one JSON
 *               object), the server's own routes, every status the server
 *               answers, and the kb-http/1 schemas as components
 *   docsHtml    the page `GET /docs` serves: Swagger UI from a pinned CDN
 *               version, pointed at `/openapi.json`, under a strict
 *               Content-Security-Policy
 *
 * A parameter carries the JSON Schema the MCP tool publishes for the same
 * argument (`publishedOf`), so a bound in the table is a bound in all three.
 * The response components are copies of the definitions of
 * tools/src/contract/schema/kb-http-1.json, read once from beside this file
 * and never from the tree being served; `GET /tools` refers to kb-mcp/1's
 * `toolsList` by its published URL.
 *
 * Swagger UI's two files load with subresource-integrity digests, so a CDN
 * that serves other bytes is refused by the browser.
 *
 * The server stays free of dependencies: the browser loads Swagger UI from
 * the CDN, and `/openapi.json` answers without it. Nothing here reads the
 * environment or a clock.
 *
 * usage: openapiOf(versionOf(), { server: 'http://127.0.0.1:8787', tokenRequired: false })
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONTRACTS, SCHEMA_BASES, schemaUrl } from '../contract/contract.js';
import { describeLimit } from './limits.js';
import { OPS, publishedArg, publishedOf, type Op } from '../kb/ops.js';

/** The server a document names when it is not served by one: `make http`'s default address. */
export const DEFAULT_SERVER = 'http://127.0.0.1:8787';

/** The OpenAPI version the document is written in. */
export const OPENAPI_VERSION = '3.1.0';

/** The Swagger UI release `/docs` loads, pinned so the page a reader sees does not change under them. */
export const SWAGGER_UI_VERSION = '5.34.0';

/** The CDN origin `/docs` loads Swagger UI from, and the only origin its policy names beside the server's own. */
export const CDN_ORIGIN = 'https://cdn.jsdelivr.net';

/** The folder Swagger UI's files are served from. */
export const SWAGGER_UI_BASE = `${CDN_ORIGIN}/npm/swagger-ui-dist@${SWAGGER_UI_VERSION}/`;

/**
 * The sha384 subresource-integrity digest of each Swagger UI file `/docs`
 * loads at SWAGGER_UI_VERSION; reproduce one with
 * `curl -sL <SWAGGER_UI_BASE><file> | openssl dgst -sha384 -binary | openssl base64 -A`.
 * Raise the version and these together.
 */
export const SWAGGER_UI_SRI = {
  'swagger-ui.css': 'sha384-4c3vsE5f+trhFyHrFrLM1fFGUn531NIaC7dcqEWIJdoRQJ5CkJbSuSCwXLpaS1KF',
  'swagger-ui-bundle.js': 'sha384-9Td7MKiIr2S83E1kZyyVi8KdJw/S8CpAvu0llLyMeg0xq/hDGiZJfVn0fV4llCmK',
} as const;

/** What a document is built for: the server it names and whether that server needs a token. */
export interface OpenapiOptions {
  /** The server's base URL, as `http://<host>:<port>`; DEFAULT_SERVER when left out. */
  readonly server?: string;
  /** What `servers` says of it; `this server` when left out. */
  readonly serverDescription?: string;
  /** Whether every request carries `Authorization: Bearer <token>`: the server was started with ATLAS_HTTP_TOKEN. */
  readonly tokenRequired: boolean;
}

/** A JSON object of the document. */
type Json = Record<string, unknown>;

/** Each status the server answers, the response component that documents it and what it means. */
export const STATUSES: Readonly<Record<number, { readonly name: string; readonly description: string; readonly body: 'toolResult' | 'error' | null }>> = {
  202: { name: 'Accepted', description: 'The MCP message was a notification or a response, which gets no answer: no body.', body: null },
  400: {
    name: 'BadRequest',
    description: 'The arguments do not fit the tool, the body is not one JSON object or nests too deep, or the Host header does not name this server.',
    body: 'error',
  },
  401: { name: 'Unauthorized', description: 'The server was started with ATLAS_HTTP_TOKEN and the request lacks `Authorization: Bearer <token>`.', body: 'error' },
  403: {
    name: 'Forbidden',
    description: 'The request carries an Origin that ATLAS_HTTP_CORS does not list, or calls a tool that writes on a server started without ATLAS_HTTP_TOKEN.',
    body: 'error',
  },
  404: { name: 'NotFound', description: 'No route or tool of that name; `GET /` lists the routes and `GET /tools` the tools.', body: 'error' },
  405: { name: 'MethodNotAllowed', description: 'The route does not take this method; the `Allow` header names the ones it takes.', body: 'error' },
  409: { name: 'Conflict', description: 'Another reindex holds the store\'s lock: the ToolResult, `isError: true`, names its pid.', body: 'toolResult' },
  413: { name: 'PayloadTooLarge', description: `The body is over ${describeLimit('MAX_BODY_BYTES')}.`, body: 'error' },
  414: { name: 'UriTooLong', description: `The request target, path and query, is over ${describeLimit('MAX_URL_BYTES')}.`, body: 'error' },
  415: { name: 'UnsupportedMediaType', description: 'A POST whose content-type is not application/json.', body: 'error' },
  422: { name: 'Refused', description: 'The knowledge base refused the call, such as an unknown id: the ToolResult, `isError: true`, with its message.', body: 'toolResult' },
  429: { name: 'TooManyRequests', description: `${describeLimit('MAX_IN_FLIGHT')} are running already; retry after the \`Retry-After\` second.`, body: 'error' },
  500: { name: 'InternalError', description: 'The server crashed on the call; the message says `internal error` and the server\'s stderr says why.', body: 'error' },
  503: {
    name: 'ServiceUnavailable',
    description: 'A call of a tool that writes ran past ATLAS_HTTP_REINDEX_TIMEOUT; it runs on to its end and holds the store\'s lock until then.',
    body: 'error',
  },
};

/** The statuses every route answers before it reads a tool: the Host, the token, the Origin and the length of the target. */
const GUARDS = [400, 401, 403, 414];

/** The statuses a call of a tool answers past the guards, by method and by whether the tool writes. */
const callStatuses = (method: 'get' | 'post', writes: boolean): number[] =>
  [...GUARDS, 404, ...(method === 'post' ? [413, 415] : []), 422, 429, 500, ...(writes ? [409, 503] : [])].sort((a, b) => a - b);

/** A `$ref` to a component. */
const ref = (kind: 'schemas' | 'responses', name: string): Json => ({ $ref: `#/components/${kind}/${name}` });

/** A JSON body of a schema. */
const jsonBody = (schema: Json): Json => ({ 'application/json': { schema } });

/** The responses an operation documents: 200 with `ok`, then a reference for each other status. */
function responses(ok: Json, statuses: readonly number[]): Json {
  return { 200: ok, ...Object.fromEntries(statuses.map((s) => [String(s), ref('responses', (STATUSES[s] as { name: string }).name)])) };
}

/** The response component of each status in STATUSES, with the headers a client acts on. */
function responseComponents(): Json {
  const headers: Record<number, Json> = {
    401: { 'WWW-Authenticate': { description: '`Bearer`.', schema: { type: 'string' } } },
    405: { Allow: { description: 'The methods the route takes.', schema: { type: 'string' } } },
    429: { 'Retry-After': { description: 'Seconds to wait: 1.', schema: { type: 'integer' } } },
  };
  return Object.fromEntries(
    Object.entries(STATUSES).map(([status, s]) => {
      const h = headers[Number(status)];
      return [s.name, { description: s.description, ...(h === undefined ? {} : { headers: h }), ...(s.body === null ? {} : { content: jsonBody(ref('schemas', s.body)) }) }];
    }),
  );
}

/** The $defs of kb-http-1.json, read once per process: the schema is a published file that changes only with a release. */
let httpSchemaDefs: Record<string, Json> | null = null;

/** The definitions of kb-http-1.json the components copy: `info`, `health`, `error` and `toolResult`, each a fresh copy. */
function httpDefs(): Readonly<Record<string, Json>> {
  if (httpSchemaDefs === null) {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '../contract/schema', `${SCHEMA_BASES.http}.json`);
    httpSchemaDefs = (JSON.parse(fs.readFileSync(file, 'utf8')) as { $defs: Record<string, Json> }).$defs;
  }
  const defs = httpSchemaDefs;
  return Object.fromEntries(['info', 'health', 'error', 'toolResult'].map((name) => [name, structuredClone(defs[name] as Json)]));
}

/** The query parameters of a GET call: one per argument, a list comma-separated (`style: form`, `explode: false`), as http.ts reads them. */
function parametersOf(op: Op): Json[] {
  return Object.entries(op.args).map(([name, arg]) => ({
    name,
    in: 'query',
    description: arg.description,
    required: op.required.includes(name),
    schema: publishedArg(arg),
    ...(arg.type === 'array' ? { style: 'form', explode: false } : {}),
    ...(op.example[name] === undefined ? {} : { example: op.example[name] }),
  }));
}

/** The path item of one operation: its GET, or the 405 a tool that writes answers on GET, and its POST. */
function pathOf(op: Op): Json {
  const p = publishedOf(op);
  const tag = op.writes ? 'write' : 'read';
  const writer = op.writes ? { security: [{ bearer: [] }] } : {};
  const result = { description: 'The tool\'s answer, the MCP ToolResult unchanged.', content: jsonBody(ref('schemas', 'toolResult')) };
  const get = op.writes
    ? {
        operationId: `${p.tool}_get`,
        tags: [tag],
        summary: `Refused: ${p.tool} writes, so it takes POST alone`,
        description: 'A GET of a tool that writes is answered 405 with `Allow: POST`, so no link or page in a browser can make the server write.',
        responses: { 405: ref('responses', 'MethodNotAllowed') },
      }
    : {
        operationId: `${p.tool}_get`,
        tags: [tag],
        summary: `${p.title} (query string)`,
        description: `${p.description}\n\nThe same call as \`POST /tools/${p.tool}\`, its arguments in the query string: an integer as digits, a boolean as true or false, a list comma-separated.`,
        parameters: parametersOf(op),
        responses: responses(result, callStatuses('get', false)),
      };
  return {
    get,
    post: {
      operationId: p.tool,
      tags: [tag],
      summary: p.title,
      description: p.description,
      ...writer,
      requestBody: {
        required: true,
        description: 'The tool\'s arguments, one JSON object; `{}` when it takes none.',
        content: { 'application/json': { schema: p.inputSchema, example: p.example } },
      },
      responses: responses(result, callStatuses('post', op.writes)),
    },
  };
}

/** One GET route of the server's own, answering `body` as JSON or, for `/docs`, as HTML. */
function serverRoute(operationId: string, summary: string, ok: Json, exempt = false): Json {
  return {
    get: {
      operationId,
      tags: ['server'],
      summary,
      // A page a browser opens by address sends no Authorization header, so
      // the document and its viewer answer without the token.
      ...(exempt ? { security: [], description: 'Answers without the token when the request carries no Origin, as a browser\'s own navigation does not.' } : {}),
      responses: responses(ok, GUARDS),
    },
  };
}

/** The path item of `/mcp`: one JSON-RPC message in, its response out. What the messages say is MCP's own specification's. */
function mcpPath(): Json {
  const id = { type: ['string', 'integer', 'null'], description: 'The id of the request it answers; null when none could be read.' };
  const message = {
    type: 'object',
    properties: { jsonrpc: { const: '2.0' }, id: { type: ['string', 'integer'] }, method: { type: 'string' }, params: { type: 'object' } },
    required: ['jsonrpc'],
  };
  const answer = {
    type: 'object',
    properties: { jsonrpc: { const: '2.0' }, id, result: { type: 'object' }, error: { type: 'object', properties: { code: { type: 'integer' }, message: { type: 'string' } }, required: ['code', 'message'] } },
    required: ['jsonrpc', 'id'],
  };
  return {
    post: {
      operationId: 'mcp',
      tags: ['server'],
      summary: 'The Model Context Protocol itself, for a client that takes a URL',
      description: 'Streamable HTTP without a session or an event stream: one JSON-RPC message in the body, its response as JSON, an error included. The tools are the ones `GET /tools` lists.',
      requestBody: { required: true, description: 'One JSON-RPC 2.0 message.', content: { 'application/json': { schema: message, example: { jsonrpc: '2.0', id: 1, method: 'tools/list' } } } },
      responses: responses({ description: 'The JSON-RPC response.', content: jsonBody(answer) }, [202, ...GUARDS, 413, 415, 429]),
    },
  };
}

/**
 * The OpenAPI 3.1 document of the HTTP server, version `version`, as served
 * at `opts.server`. With `opts.tokenRequired` every operation asks for the
 * bearer token but the document and its viewer; `atlas_reindex` asks for it
 * always, since a server without one refuses it.
 */
export function openapiOf(version: string, opts: OpenapiOptions): Json {
  const defs = httpDefs();
  const toolsList = `${schemaUrl(SCHEMA_BASES.mcp)}#/$defs/toolsList`;
  const ok = (description: string, schema: Json, type = 'application/json'): Json => ({ description, content: { [type]: { schema } } });
  return {
    openapi: OPENAPI_VERSION,
    info: {
      title: 'Software Design Atlas',
      version,
      summary: `The Atlas over HTTP, contract ${CONTRACTS.http}: the tools of ${CONTRACTS.mcp} as JSON routes.`,
      description: [
        `Every tool of the MCP server (contract ${CONTRACTS.mcp}) as a JSON route of contract ${CONTRACTS.http}, built from the one operation table the command line, the MCP server and this server share.`,
        'Call a tool with `POST /tools/<tool>` and its arguments as one JSON object, or with `GET /tools/<tool>` and its arguments in the query string.',
        'A call answers the MCP ToolResult: 200, or 422 with `isError: true` when the knowledge base refuses it. Every other failure is `{ "error": { "code", "message" } }` with a JSON-RPC code.',
      ].join('\n\n'),
      license: { name: 'MIT', identifier: 'MIT' },
    },
    servers: [{ url: opts.server ?? DEFAULT_SERVER, description: opts.serverDescription ?? 'this server' }],
    ...(opts.tokenRequired ? { security: [{ bearer: [] }] } : {}),
    tags: [
      { name: 'read', description: 'The tools that change nothing.' },
      { name: 'write', description: 'atlas_reindex, which writes the operator\'s vector store and needs the token.' },
      { name: 'server', description: 'What the server is, what it serves and this document.' },
    ],
    paths: {
      '/': serverRoute('info', 'The server\'s name, version, contracts and routes', ok('The server.', ref('schemas', 'info'))),
      '/healthz': serverRoute('health', 'Whether the server is up', ok('Up.', ref('schemas', 'health'))),
      '/tools': serverRoute('tools', `Every tool, the ${CONTRACTS.mcp} tools/list result`, ok('The tools.', { $ref: toolsList })),
      '/openapi.json': serverRoute('openapi', 'This document', ok('The OpenAPI document.', { type: 'object' }), true),
      '/docs': serverRoute('docs', 'This document in Swagger UI, loaded from a CDN', ok('The page.', { type: 'string' }, 'text/html'), true),
      ...Object.fromEntries(OPS.map((op) => [`/tools/atlas_${op.name}`, pathOf(op)])),
      '/mcp': mcpPath(),
    },
    components: {
      schemas: defs,
      responses: responseComponents(),
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'ATLAS_HTTP_TOKEN, the token the server was started with.' } },
    },
  };
}

/** The script that starts Swagger UI on `/docs`, inline so the page is one response; the policy names its hash. */
const START = `window.addEventListener('load', function () {
  window.ui = SwaggerUIBundle({ url: '/openapi.json', dom_id: '#swagger-ui', tryItOutEnabled: true, deepLinking: true, validatorUrl: null });
});`;

/**
 * The Content-Security-Policy of `/docs`: scripts and styles from the CDN
 * alone, the start script by its hash, images from the page's own origin,
 * the CDN or `data:` (Swagger UI's icons), and requests to the server alone.
 */
export const DOCS_CSP = [
  "default-src 'none'",
  `script-src ${CDN_ORIGIN} 'sha256-${createHash('sha256').update(START).digest('base64')}'`,
  `style-src ${CDN_ORIGIN}`,
  `img-src 'self' ${CDN_ORIGIN} data:`,
  `font-src ${CDN_ORIGIN}`,
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * The page `GET /docs` serves: Swagger UI over `/openapi.json`, with "Try it
 * out" on. The page's requests carry an Origin that names the server
 * itself, which the server accepts as same-origin for a GET or a POST, so
 * the page says so; with a token, it says Authorize takes it. Each CDN tag
 * carries its SWAGGER_UI_SRI digest.
 */
export function docsHtml(tokenRequired: boolean): string {
  const notes = [
    'Try it out calls this server from this page: its Origin names the server itself, so a GET or a POST is accepted without ATLAS_HTTP_CORS.',
    ...(tokenRequired ? ['This server needs its token: press Authorize and paste ATLAS_HTTP_TOKEN as the bearer.'] : []),
  ];
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="${DOCS_CSP}">`,
    '<title>Software Design Atlas HTTP API</title>',
    `<link rel="stylesheet" href="${SWAGGER_UI_BASE}swagger-ui.css" integrity="${SWAGGER_UI_SRI['swagger-ui.css']}" crossorigin="anonymous">`,
    '</head>',
    '<body>',
    ...notes.map((n) => `<p>${n}</p>`),
    '<div id="swagger-ui"></div>',
    `<script src="${SWAGGER_UI_BASE}swagger-ui-bundle.js" integrity="${SWAGGER_UI_SRI['swagger-ui-bundle.js']}" crossorigin="anonymous"></script>`,
    `<script>${START}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
