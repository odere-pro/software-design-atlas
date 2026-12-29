import fs from 'node:fs';
import path from 'node:path';

import { Corpus, DATA, KbError, type Page } from '../kb/corpus.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { writeAtomic } from '../lib/generated.js';
import { DOCS_FILE, HEADER_FILE, RAG_DIR, ragOf, type RagRow, type RagSet } from '../rag/rag.js';
import type { ContractFinding } from './site-records.js';

export interface RagRead {
  readonly rag: RagSet | null;
  readonly findings: readonly ContractFinding[];
}

export function refusalOf(pages: readonly Page[], e: KbError): ContractFinding {
  const slug = /^([^:\s]+): /.exec(e.message)?.[1];
  const page = pages.find((p) => p.slug === slug);
  return { file: page?.source ?? DATA.structure, what: `its RAG documents cannot be built: ${e.message}` };
}

export function readRag(root: string): RagRead {
  if (!fs.existsSync(path.join(root, DATA.model))) return { rag: null, findings: [] };
  const corpus = new Corpus(root);
  try {
    return { rag: ragOf(corpus), findings: [] };
  } catch (e) {
    if (!(e instanceof KbError)) throw e;
    return { rag: null, findings: [refusalOf(corpus.listing, e)] };
  }
}

function putter(dir: string): (rel: string, text: string) => void {
  const made = new Set<string>();
  return (rel, text) => {
    const to = path.join(dir, ...rel.split('/'));
    const parent = path.dirname(to);
    if (!made.has(parent)) {
      fs.mkdirSync(parent, { recursive: true });
      made.add(parent);
    }
    writeAtomic(to, text);
  };
}

function heldRows(dir: string): readonly Pick<RagRow, 'doc' | 'path' | 'page' | 'sha256'>[] | null {
  try {
    return fs
      .readFileSync(path.join(dir, DOCS_FILE), 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Pick<RagRow, 'doc' | 'path' | 'page' | 'sha256'>);
  } catch {
    return null;
  }
}

function removeFile(dir: string, file: string): void {
  fs.rmSync(file, { force: true });
  for (let up = path.dirname(file); up !== dir && fs.readdirSync(up).length === 0; up = path.dirname(up)) fs.rmdirSync(up);
}

function writeScoped(dir: string, dist: string, rag: RagSet, ids: ReadonlySet<string>): void {
  const held = heldRows(dir);
  if (held === null) return writeWhole(dist, rag);
  const heldSha = new Map(held.map((r) => [r.doc, r.sha256]));
  const rowDocs = new Set(rag.rows.map((r) => r.doc));
  const pages = new Set(ids);
  for (const r of rag.rows) if (heldSha.get(r.doc) !== r.sha256) pages.add(r.page);
  for (const r of held) if (!rowDocs.has(r.doc)) pages.add(r.page);
  const put = putter(dir);
  const kept = new Set(rag.docs.map((d) => d.path));
  for (const r of held) if (pages.has(r.page) && !kept.has(r.path)) removeFile(dir, path.join(dir, ...r.path.split('/')));
  rag.docs.forEach((doc, i) => {
    if (pages.has((rag.rows[i] as RagRow).page)) put(doc.path, doc.text);
  });
  put(DOCS_FILE, rag.docsJsonl);
  put(HEADER_FILE, rag.headerJson);
}

function writeWhole(dist: string, rag: RagSet): void {
  const dir = path.join(dist, RAG_DIR);
  fs.rmSync(dir, { recursive: true, force: true });
  const put = putter(dir);
  for (const doc of rag.docs) put(doc.path, doc.text);
  put(DOCS_FILE, rag.docsJsonl);
  put(HEADER_FILE, rag.headerJson);
}

export interface RagScope {
  readonly ids: ReadonlySet<string>;
}

export function writeRag(dist: string, rag: RagSet, scope?: RagScope): void {
  if (scope === undefined) writeWhole(dist, rag);
  else writeScoped(path.join(dist, RAG_DIR), dist, rag, scope.ids);
}

export const spec: GateSpec = {
  name: 'site-rag-pass',
  usage: 'usage: site-rag [--dist <dir>]',
  options: ['--dist'],
  run(ctx: GateContext): string {
    const given = ctx.options.get('--dist') ?? path.join('site', 'dist');
    if (given === '') throw new UsageError('--dist needs a folder');
    const dist = path.resolve(ctx.root, given);
    const shown = path.relative(ctx.root, path.join(dist, RAG_DIR)).split(path.sep).join('/');

    const { rag, findings } = readRag(ctx.root);
    for (const f of findings) ctx.fail(f.file, f.what);
    if (findings.length > 0) return '';
    if (rag === null) {
      fs.rmSync(path.join(dist, RAG_DIR), { recursive: true, force: true });
      return `[${ctx.name}] the tree holds no knowledge base: rag/ removed, nothing written`;
    }
    writeRag(dist, rag);
    return `[${ctx.name}] wrote ${rag.docs.length} document(s) for ${rag.header.pages} page(s), ${DOCS_FILE} and ${HEADER_FILE} under ${shown}`;
  },
};

main(spec, import.meta.url);
