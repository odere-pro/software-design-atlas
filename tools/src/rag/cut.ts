/**
 * What a search needs to know of the retrieval corpus, kept on disk between
 * runs.
 *
 * Cutting every page into its documents (rag.ts's `ragOf`) takes seconds, and
 * a hybrid `find` needs four small facts from it: the corpus fingerprint,
 * which says whether the store is fresh; each document's hash, which says
 * which ones are stale; and each document's citation and passage, which a
 * hit prints.
 * `cutOf` is those facts, and `keptCut` reads them from disk when nothing
 * they are made from has changed.
 *
 * The file is named by a hash of everything a cut is made from: the bytes of
 * every file under docs/, the bytes of the programs that cut it, and the
 * lockfile that pins their parsers. An edited page, data file or program is
 * another name, so a kept cut cannot be stale, whatever wrote the file and
 * whenever. The files live beside the other kb.mjs cache
 * (tools/src/kb/disk-cache.ts), the CUTS_KEPT latest of them; a root with no
 * `node_modules` keeps none and cuts the corpus each run.
 *
 * A cut that will be kept is made from a corpus read afresh, between two
 * readings of the hash that must agree. A corpus read before an edit, or an
 * edit made while the cut runs, would file the old cut under the new name.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { Corpus } from '../kb/corpus.js';
import { cacheDirOf, keepNewest, writeCacheFile } from '../kb/disk-cache.js';
import { PASSAGE_MAX } from '../kb/ops.js';
import type { RagDoc, RagSet } from './rag.js';

/** One document of the corpus as a search reads it. */
export interface CutDoc {
  readonly page: string;
  readonly sha256: string;
  /** What a hit on it cites; null for a document that stands for its whole page. */
  readonly cite: string | null;
  /** What it says, as a hit quotes it. */
  readonly passage: string;
}

/** The corpus as a search reads it: its fingerprint, and every document by id. */
export interface Cut {
  readonly fingerprint: string;
  readonly docs: ReadonlyMap<string, CutDoc>;
}

/** The most cuts kept on disk: enough to go back and forth between two versions of a page without cutting again. */
export const CUTS_KEPT = 4;

/** The folder the cuts are kept in, under the cache folder. */
export const CUT_DIR = 'cut';

/** tools/src/, and the folders of it whose programs make a cut. */
const PROGRAMS = path.join(import.meta.dirname, '..');
const PROGRAM_DIRS = ['contract', 'kb', 'lib', 'rag', 'site'] as const;
const LOCKFILE = path.join(PROGRAMS, '../../package-lock.json');

/**
 * The citation a hit gives for a retrieval document: its own element's,
 * else the first element it cites, else its block; null for a card or a
 * summary, which stand for the whole page and cite nothing narrower.
 */
export function citeOfDoc(d: RagDoc): string | null {
  const pinned = d.meta.cite.filter((c) => c.includes('@'));
  const own = d.meta.element === null ? undefined : pinned.find((c) => c.startsWith(`${d.meta.page}#${d.meta.element as string}@`));
  return own ?? pinned[0] ?? d.meta.cite[0] ?? null;
}

/**
 * What a document says, below the title and the breadcrumb that every one of
 * a page's documents opens with, cut at a word to at most PASSAGE_MAX
 * characters and an ellipsis.
 */
export function passageOf(doc: RagDoc): string {
  const said = doc.body.replace(/^# .*\n+(?:> .*\n+)?/, '').trim();
  if (said.length <= PASSAGE_MAX) return said;
  return `${said.slice(0, PASSAGE_MAX + 1).replace(/\s+\S*$/, '')}…`;
}

/** The facts of a retrieval set a search reads. */
export function cutOf(set: RagSet): Cut {
  return {
    fingerprint: set.header.fingerprint,
    docs: new Map(set.docs.map((d) => [d.meta.doc, { page: d.meta.page, sha256: d.meta.sha256, cite: citeOfDoc(d), passage: passageOf(d) }])),
  };
}

/** Every file under `dir`, by path; none when it is not there. */
function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
    .sort();
}

/** The hash of everything a cut of `root` is made from. */
export function cutKey(root: string): string {
  const h = createHash('sha256');
  const add = (base: string, files: readonly string[]): void => {
    for (const f of files) {
      const bytes = fs.readFileSync(f);
      h.update(`${path.relative(base, f)}\0${String(bytes.length)}\0`).update(bytes);
    }
  };
  add(root, filesUnder(path.join(root, 'docs')));
  for (const d of PROGRAM_DIRS) add(PROGRAMS, filesUnder(path.join(PROGRAMS, d)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')));
  add(PROGRAMS, [LOCKFILE]);
  return h.digest('hex').slice(0, 32);
}

/** A cut as its file holds it: each document as id, page, hash, citation and passage. */
interface CutFile {
  readonly fingerprint: string;
  readonly docs: readonly (readonly [string, string, string, string | null, string])[];
}

/** The cut `file` holds, or null when there is none or it does not parse as one. */
function readCut(file: string): Cut | null {
  try {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<CutFile>;
    if (typeof kept.fingerprint !== 'string' || !Array.isArray(kept.docs)) return null;
    const docs = kept.docs as CutFile['docs'];
    return { fingerprint: kept.fingerprint, docs: new Map(docs.map(([id, page, sha256, cite, passage]) => [id, { page, sha256, cite, passage }])) };
  } catch {
    return null;
  }
}

/**
 * The cut of `corpus`'s root: the kept one when nothing it is made from has
 * changed, else made with `setOf` and kept. `setOf` is handed the corpus to
 * cut: `corpus` itself where the root keeps no cache, one read afresh where
 * the cut will be kept (the file header says why).
 */
export async function keptCut(corpus: Corpus, setOf: (corpus: Corpus) => RagSet | Promise<RagSet>): Promise<Cut> {
  const cache = cacheDirOf(corpus.root);
  if (cache === null) return cutOf(await setOf(corpus));
  const dir = path.join(cache, CUT_DIR);
  const key = cutKey(corpus.root);
  const file = path.join(dir, `${key}.json`);
  const kept = readCut(file);
  if (kept !== null) return kept;
  const cut = cutOf(await setOf(new Corpus(corpus.root)));
  const data: CutFile = { fingerprint: cut.fingerprint, docs: [...cut.docs].map(([id, d]) => [id, d.page, d.sha256, d.cite, d.passage] as const) };
  if (cutKey(corpus.root) === key && writeCacheFile(file, JSON.stringify(data))) keepNewest(dir, CUTS_KEPT);
  return cut;
}
