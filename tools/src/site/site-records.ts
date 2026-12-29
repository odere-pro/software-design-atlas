import fs from 'node:fs';
import path from 'node:path';

import { CONTRACTS, SCHEMA_BASES, schemaDir } from '../contract/contract.js';
import { Corpus, DATA, KbError } from '../kb/corpus.js';
import { graphOf, recordOf } from '../kb/record.js';
import { serialize } from '../lib/kb-record.js';
import { DEFAULT_SERVER, openapiOf } from '../mcp/openapi.js';
import { versionOf } from '../mcp/server.js';
import { DOCS_FILE, HEADER_FILE, RAG_DIR } from '../rag/rag.js';
import { SITE_NAME } from './site-output.js';

export const OPENAPI_FILE = 'openapi.json';

export function siteOpenapi(): string {
  return `${JSON.stringify(openapiOf(versionOf(), { serverDescription: 'a local server: run make http', tokenRequired: false }), null, 2)}\n`;
}

export interface KindName {
  readonly id: string;
  readonly folder: string;
}

export interface KbPage {
  readonly id: string;
  readonly kind: string;
  readonly band: string;
  readonly group: string;
  readonly title: string;
  readonly description: string;
  readonly route: string;
  readonly source: string;
  readonly record: string;
  readonly json: string;
}

export interface SchemaFile {
  readonly name: string;
  readonly bytes: Buffer;
}

export interface Contract {
  readonly pages: readonly KbPage[];
  readonly kinds: readonly KindName[];
  readonly graph: string;
  readonly schemas: readonly SchemaFile[];
  readonly openapi: string;
  readonly llms: string;
  readonly llmsFull: Buffer;
}

export interface ContractFinding {
  readonly file: string;
  readonly what: string;
}

export interface ContractRead {
  readonly contract: Contract | null;
  readonly findings: readonly ContractFinding[];
}

const NOT_KB = { id: null, kind: null, band: null, group: null, record: null } as const;

export interface IndexFields {
  readonly id: string | null;
  readonly kind: string | null;
  readonly band: string | null;
  readonly group: string | null;
  readonly record: string | null;
}

export function indexFieldsOf(page: KbPage | undefined): IndexFields {
  return page === undefined ? NOT_KB : { id: page.id, kind: page.kind, band: page.band, group: page.group, record: page.record };
}

export function recordAddress(route: string): string {
  return route.replace(/\.html$/, '.json');
}

export function isReserved(address: string): boolean {
  return address === '/index.json' || address === '/graph.json' || address === `/${OPENAPI_FILE}` || address.startsWith('/schema/') || address.startsWith(`/${RAG_DIR}/`);
}

const CONTRACT_LINKS: readonly (readonly [file: string, what: string])[] = [
  ['index.json', `every page with its kind and the address of its record (${CONTRACTS.index})`],
  ['graph.json', `every page and every typed link between pages (${CONTRACTS.graph})`],
  [`schema/${SCHEMA_BASES.record}.json`, 'what each key of a page record means'],
  [`schema/${SCHEMA_BASES.index}.json`, 'what each key of index.json means'],
  [`schema/${SCHEMA_BASES.graph}.json`, 'what each key of graph.json means'],
  [`schema/${SCHEMA_BASES.cli}.json`, `what the \`--json\` output of each \`kb.mjs\` read command means (${CONTRACTS.cli})`],
  [`schema/${SCHEMA_BASES.rag}.json`, `what the header \`rag/rag.json\` and each row of \`rag/docs.jsonl\`, the RAG corpus, mean (${CONTRACTS.rag})`],
  [`schema/${SCHEMA_BASES.mcp}.json`, `what the MCP server's \`tools/list\` and each \`atlas_find\` answer mean (${CONTRACTS.mcp})`],
  [`schema/${SCHEMA_BASES.http}.json`, `what each route of the HTTP server answers, success and error (${CONTRACTS.http})`],
  [OPENAPI_FILE, `the HTTP server's routes as an OpenAPI 3.1 document (${CONTRACTS.http}); \`make http\` serves them at ${DEFAULT_SERVER}`],
  [`${RAG_DIR}/${HEADER_FILE}`, `the RAG corpus's header: how many pages and documents it holds, and the fingerprint of the whole set (${CONTRACTS.rag})`],
  [`${RAG_DIR}/${DOCS_FILE}`, 'one JSON row per document of the RAG corpus, a markdown file under `rag/` cut from one block, group or section of a page, with its hash'],
  ['llms-full.txt', 'the markdown of every page in one file, each page after a `<!-- kb:page id=… route=… -->` line'],
];

const LLMS_STORE =
  'The nightly run publishes the embedded RAG store as a release asset named `rag-<embedder slug>-<first 12 hex of the fingerprint in rag/rag.json>.sqlite`; `make rag-fetch` downloads the one that matches this site.';

const LLMS_OPENING = [
  `# ${SITE_NAME}`,
  '',
  '> Software design patterns, hazards, themes, principles, case studies, capabilities and comparisons, as markdown for people and JSON for programs.',
  '',
  'Every page of the knowledge base has its markdown source and its JSON record beside its HTML: `<page>.html` has `<page>.md` and `<page>.json`. ' +
    'The record is the page as typed data, with its blocks, its links to other pages and an id for every element a citation can name. ' +
    'The files below cover the whole site, and each has a schema under `schema/` that says what its keys mean.',
];

const linkText = (text: string): string => text.replace(/[\\[\]]/g, '\\$&');

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

const markdownFrom = (route: string): string => route.slice(1).replace(/\.html$/, '.md');

export function llmsText(pages: readonly KbPage[], kinds: readonly KindName[]): string {
  const plural = new Map(kinds.map((k) => [k.id, `${k.folder.charAt(0).toUpperCase()}${k.folder.slice(1)}`]));
  const lines = [...LLMS_OPENING, '', '## Contract', '', ...CONTRACT_LINKS.map(([file, what]) => `- [${file}](${file}): ${what}`), '', LLMS_STORE];
  let kind = '';
  for (const page of pages) {
    if (page.kind !== kind) {
      kind = page.kind;
      lines.push('', `## ${plural.get(kind) as string}`, '');
    }
    const description = oneLine(page.description);
    lines.push(`- [${linkText(oneLine(page.title))}](${markdownFrom(page.route)})${description === '' ? '' : `: ${description}`}`);
  }
  return `${lines.join('\n')}\n`;
}

export function pageMarker(page: Pick<KbPage, 'id' | 'route'>): string {
  return `<!-- kb:page id=${page.id} route=${page.route} -->`;
}

export function llmsFullOf(entries: readonly { readonly page: Pick<KbPage, 'id' | 'route'>; readonly markdown: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  for (const { page, markdown } of entries) {
    parts.push(Buffer.from(`${pageMarker(page)}\n`), markdown);
    if (markdown.at(-1) !== 0x0a) parts.push(Buffer.from('\n'));
  }
  return Buffer.concat(parts);
}

export function readSchemas(root: string): SchemaFile[] {
  const dir = schemaDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.json'))
    .map((e) => e.name)
    .sort()
    .map((name) => ({ name, bytes: fs.readFileSync(path.join(dir, name)) }));
}

export function readContract(root: string): ContractRead {
  if (!fs.existsSync(path.join(root, DATA.model))) return { contract: null, findings: [] };
  const corpus = new Corpus(root);
  const findings: ContractFinding[] = [];
  const pages: KbPage[] = [];
  for (const page of corpus.listing) {
    const record = recordAddress(page.route);
    if (isReserved(record)) {
      findings.push({ file: page.source, what: `its record would be written at ${record}, which the site keeps for another file` });
      continue;
    }
    try {
      const meta = corpus.meta(page.slug);
      pages.push({
        id: page.slug,
        kind: page.kind,
        band: page.band,
        group: page.group,
        title: meta.title,
        description: meta.essence,
        route: page.route,
        source: page.source,
        record,
        json: serialize(recordOf(corpus, page.slug)),
      });
    } catch (e) {
      if (!(e instanceof KbError)) throw e;
      findings.push({ file: page.source, what: `its record cannot be built: ${e.message}` });
    }
  }
  if (findings.length > 0) return { contract: null, findings };
  const kinds = corpus.model.kinds.map((k) => ({ id: k.id, folder: k.folder }));
  return {
    contract: {
      pages,
      kinds,
      graph: serialize(graphOf(corpus)),
      schemas: readSchemas(root),
      openapi: siteOpenapi(),
      llms: llmsText(pages, kinds),
      llmsFull: llmsFullOf(pages.map((page) => ({ page, markdown: fs.readFileSync(path.join(root, page.source)) }))),
    },
    findings,
  };
}

export function writeContract(dist: string, contract: Contract): void {
  const put = (rel: string, data: string | Buffer): void => {
    const to = path.join(dist, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
  };
  for (const page of contract.pages) put(page.record, page.json);
  put('graph.json', contract.graph);
  for (const schema of contract.schemas) put(`schema/${schema.name}`, schema.bytes);
  put(OPENAPI_FILE, contract.openapi);
  put('llms.txt', contract.llms);
  put('llms-full.txt', contract.llmsFull);
}
