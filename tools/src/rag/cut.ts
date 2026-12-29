import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { Corpus } from '../kb/corpus.js';
import { cacheDirOf, keepNewest, writeCacheFile } from '../kb/disk-cache.js';
import { PASSAGE_MAX } from '../kb/ops.js';
import type { RagDoc, RagSet } from './rag.js';

export interface CutDoc {
  readonly page: string;
  readonly sha256: string;
  readonly cite: string | null;
  readonly passage: string;
}

export interface Cut {
  readonly fingerprint: string;
  readonly docs: ReadonlyMap<string, CutDoc>;
}

export const CUTS_KEPT = 4;

export const CUT_DIR = 'cut';

const PROGRAMS = path.join(import.meta.dirname, '..');
const PROGRAM_DIRS = ['contract', 'kb', 'lib', 'rag', 'site'] as const;
const LOCKFILE = path.join(PROGRAMS, '../../package-lock.json');

export function citeOfDoc(d: RagDoc): string | null {
  const pinned = d.meta.cite.filter((c) => c.includes('@'));
  const own = d.meta.element === null ? undefined : pinned.find((c) => c.startsWith(`${d.meta.page}#${d.meta.element as string}@`));
  return own ?? pinned[0] ?? d.meta.cite[0] ?? null;
}

export function passageOf(doc: RagDoc): string {
  const said = doc.body.replace(/^# .*\n+(?:> .*\n+)?/, '').trim();
  if (said.length <= PASSAGE_MAX) return said;
  return `${said.slice(0, PASSAGE_MAX + 1).replace(/\s+\S*$/, '')}…`;
}

export function cutOf(set: RagSet): Cut {
  return {
    fingerprint: set.header.fingerprint,
    docs: new Map(set.docs.map((d) => [d.meta.doc, { page: d.meta.page, sha256: d.meta.sha256, cite: citeOfDoc(d), passage: passageOf(d) }])),
  };
}

function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
    .sort();
}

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

interface CutFile {
  readonly fingerprint: string;
  readonly docs: readonly (readonly [string, string, string, string | null, string])[];
}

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
