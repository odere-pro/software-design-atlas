/**
 * The post-build pass that writes the retrieval corpus, contract `kb-rag/1`,
 * under the built site: one markdown document per block, group and `###`
 * section of every page of the knowledge base, `rag/docs.jsonl` with one row
 * per document, and the header `rag/rag.json`. Every byte is built by
 * tools/src/rag/rag.ts; this pass only reads the tree and writes the files.
 *
 * Runs in `postbuild` in site/package.json after site-portable.ts, whose
 * markdown prune leaves the `rag` folder alone, and after site-assets.ts. It
 * reads nothing under dist and creates every folder it writes into, so it
 * runs on its own with no built site at all:
 *
 *     node_modules/.bin/tsx tools/src/site/site-rag.ts [--dist <dir>]
 *     make rag
 *
 *   readRag   the whole set, built in memory from the repo at `root`
 *   writeRag  the set written under `<dist>/rag`, whole or for some pages
 *
 * ONE WRITER PER FOLDER. `<dist>/rag` is this pass's alone: a whole run deletes
 * it and writes it again, so a document whose block is gone does not linger,
 * and a second run changes no byte. Each file is written through a temp file
 * and a rename.
 *
 * ALL OR NOTHING. A page that cannot be cut into documents is a finding naming
 * its markdown, and nothing is written or deleted: the set the last good run
 * wrote stays. A tree with no content model holds no knowledge base, so there
 * is nothing to cut and `rag/` is removed.
 *
 * Usage: site-rag [--dist <dir>]   (default site/dist)
 */

import fs from 'node:fs';
import path from 'node:path';

import { Corpus, DATA, KbError, type Page } from '../kb/corpus.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { writeAtomic } from '../lib/generated.js';
import { DOCS_FILE, HEADER_FILE, RAG_DIR, ragOf, type RagRow, type RagSet } from '../rag/rag.js';
import type { ContractFinding } from './site-records.js';

/** What `readRag` found: the whole set, or why there is none. */
export interface RagRead {
  /** Null when the tree holds no knowledge base, and when `findings` is not empty. */
  readonly rag: RagSet | null;
  readonly findings: readonly ContractFinding[];
}

/**
 * The finding for a page the corpus could not be cut from. Every refusal the
 * builder makes opens with the slug of the page it is about, so the finding
 * names that page's markdown; one that names no page lands on the structure
 * file, which lists the pages.
 */
export function refusalOf(pages: readonly Page[], e: KbError): ContractFinding {
  const slug = /^([^:\s]+): /.exec(e.message)?.[1];
  const page = pages.find((p) => p.slug === slug);
  return { file: page?.source ?? DATA.structure, what: `its RAG documents cannot be built: ${e.message}` };
}

/**
 * The retrieval corpus of the repo at `root`. A tree with no content model has
 * no knowledge base and gets a null set. A page the builder refuses is one
 * finding; any other error is a fault in the build itself and is thrown.
 */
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

/** A writer of one file under `<dist>/rag`, creating the folder it lands in. */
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

/** The `{ doc, path, page, sha256 }` of every line of the docs.jsonl under `dir`; null when it is absent or unreadable. */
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

/** Remove `file`, then each folder it leaves empty up to, and not including, `dir`. */
function removeFile(dir: string, file: string): void {
  fs.rmSync(file, { force: true });
  for (let up = path.dirname(file); up !== dir && fs.readdirSync(up).length === 0; up = path.dirname(up)) fs.rmdirSync(up);
}

/**
 * Update `<dist>/rag` for the pages in `scope.ids` alone: their documents are
 * written and the files of theirs the set no longer holds are removed, then
 * docs.jsonl and rag.json are written from the whole set, since the
 * fingerprint covers every row. A page whose rows differ from the docs.jsonl
 * already there is rewritten too, so the folder always matches the docs.jsonl
 * beside it; the result is the folder `writeRag` writes whole. With no
 * docs.jsonl to compare against there is nothing to update in place, and the
 * folder is written whole.
 */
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

/** Replace `<dist>/rag` with `rag`: every document at its path, then docs.jsonl and rag.json. */
function writeWhole(dist: string, rag: RagSet): void {
  const dir = path.join(dist, RAG_DIR);
  fs.rmSync(dir, { recursive: true, force: true });
  const put = putter(dir);
  for (const doc of rag.docs) put(doc.path, doc.text);
  put(DOCS_FILE, rag.docsJsonl);
  put(HEADER_FILE, rag.headerJson);
}

/** What `writeRag` may be asked: only these pages' documents, when the folder already holds a set. */
export interface RagScope {
  readonly ids: ReadonlySet<string>;
}

/**
 * Write `rag` under `<dist>/rag`: the whole folder replaced, or with a
 * `scope`, only the documents of the pages it names (see `writeScoped`).
 */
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
    // path.resolve reads '' as the repository itself, and the pass deletes the
    // rag folder of whatever folder it is given.
    if (given === '') throw new UsageError('--dist needs a folder');
    // Against ctx.root, not the working folder, like the other passes: a
    // relative --dist means the same folder to all of them.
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
