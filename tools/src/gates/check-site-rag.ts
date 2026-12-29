import fs from 'node:fs';
import path from 'node:path';

import { contractSchemas, CONTRACTS, SCHEMA_BASES, SCHEMA_DIR, schemaDir, schemaUrl } from '../contract/contract.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { formatFinding, readSchemaDir } from '../lib/json-schema.js';
import { keyOrderProblemsOf } from '../lib/schema-order.js';
import { DOCS_FILE, HEADER_FILE, RAG_DIR, type RagSet } from '../rag/rag.js';
import { DIST } from '../site/site-output.js';
import { readRag } from '../site/site-rag.js';
import { SCHEMA_FINDINGS_SHOWN } from './check-site-files.js';

const BUILDER = 'tools/src/rag/rag.ts';

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else out.push(r);
    }
  };
  walk(dir, '');
  return out.sort();
}

interface Problem {
  readonly file: string;
  readonly what: string;
  readonly line?: number;
}

function reportCapped(ctx: GateContext, problems: readonly Problem[], rest: string, breaks: string): void {
  for (const p of problems.slice(0, SCHEMA_FINDINGS_SHOWN)) ctx.fail(p.file, p.what, p.line);
  if (problems.length > SCHEMA_FINDINGS_SHOWN) ctx.fail(rest, `${breaks} in ${problems.length - SCHEMA_FINDINGS_SHOWN} more place(s)`);
}

export function checkRag(ctx: GateContext, rag: RagSet, dir: string, shown: (p: string) => string): void {
  const at = (rel: string): string => path.join(dir, ...rel.split('/'));
  const holds = (rel: string, want: string): void => {
    if (!fs.existsSync(at(rel))) ctx.fail(shown(at(rel)), 'is missing — site-rag writes it; run make site-build');
    else if (!fs.readFileSync(at(rel)).equals(Buffer.from(want))) ctx.fail(shown(at(rel)), `differs from what ${BUILDER} builds — run make site-build`);
  };

  for (const doc of rag.docs) holds(doc.path, doc.text);
  holds(DOCS_FILE, rag.docsJsonl);
  holds(HEADER_FILE, rag.headerJson);
  const listed = new Set([...rag.docs.map((d) => d.path), DOCS_FILE, HEADER_FILE]);
  for (const rel of fs.existsSync(dir) ? filesUnder(dir) : []) {
    if (!listed.has(rel)) ctx.fail(shown(at(rel)), `is a file no row of ${RAG_DIR}/${DOCS_FILE} lists — site-rag writes the folder whole; run make site-build`);
  }

  const id = schemaUrl(SCHEMA_BASES.rag);
  const schemas = contractSchemas(ctx.root, { closed: true });
  if (!schemas.ids.includes(id)) {
    ctx.fail(`${SCHEMA_DIR}/${SCHEMA_BASES.rag}.json`, `is missing — ${RAG_DIR}/${HEADER_FILE}, ${RAG_DIR}/${DOCS_FILE} and every document's frontmatter are held to it`);
    return;
  }
  const written = readSchemaDir(schemaDir(ctx.root));
  const problemsOf = (ref: string, value: unknown): string[] => [
    ...schemas.validate(ref, value).map(formatFinding),
    ...keyOrderProblemsOf(written, ref, value).map((p) => `${p} (key order)`),
  ];
  const base = SCHEMA_BASES.rag;

  const headerAt = at(HEADER_FILE);
  if (fs.existsSync(headerAt)) {
    let value: unknown;
    try {
      value = JSON.parse(fs.readFileSync(headerAt, 'utf8')) as unknown;
    } catch (e) {
      ctx.fail(shown(headerAt), `is not valid JSON — ${(e as Error).message}`);
    }
    if (value !== undefined) {
      const found = problemsOf(id, value).map((p) => ({ file: shown(headerAt), what: `breaks ${base}: ${p}` }));
      reportCapped(ctx, found, shown(headerAt), `breaks ${base}`);
    }
  }

  const rowsAt = at(DOCS_FILE);
  if (fs.existsSync(rowsAt)) {
    const lines = fs.readFileSync(rowsAt, 'utf8').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    const found: Problem[] = [];
    lines.forEach((text, i) => {
      let value: unknown;
      try {
        value = JSON.parse(text) as unknown;
      } catch (e) {
        found.push({ file: shown(rowsAt), line: i + 1, what: `is not valid JSON — ${(e as Error).message}` });
        return;
      }
      for (const p of problemsOf(`${id}#/$defs/row`, value)) found.push({ file: shown(rowsAt), line: i + 1, what: `breaks ${base} row: ${p}` });
    });
    reportCapped(ctx, found, shown(rowsAt), `breaks ${base} row`);
  }

  const metas: Problem[] = rag.docs.flatMap((doc) =>
    problemsOf(`${id}#/$defs/frontmatter`, doc.meta).map((p) => ({ file: shown(at(doc.path)), what: `its frontmatter breaks ${base}: ${p}` })),
  );
  reportCapped(ctx, metas, shown(dir), `its documents' frontmatter breaks ${base}`);
}

export const spec: GateSpec = {
  name: 'site-rag',
  usage: 'usage: check-site-rag [--dist <dir>]',
  options: ['--dist'],
  run(ctx: GateContext): string {
    const dist = ctx.options.get('--dist') ?? DIST;
    const abs = path.resolve(ctx.root, dist);
    if (dist === '' || !fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      ctx.failLine(`no built site at ${dist || "''"} — build it first: make site-build`);
      return '';
    }
    const shown = (p: string): string => path.relative(ctx.root, p).split(path.sep).join('/');
    const dir = path.join(abs, RAG_DIR);

    const { rag, findings } = readRag(ctx.root);
    for (const f of findings) ctx.fail(f.file, f.what);
    if (findings.length > 0) return '';
    if (rag === null) {
      if (fs.existsSync(dir)) ctx.fail(shown(dir), 'is there, and the tree holds no knowledge base (no content model) — site-rag removes it; run make site-build');
      return `[site-rag] the tree holds no knowledge base, and ${shown(dir)} is absent`;
    }
    checkRag(ctx, rag, dir, shown);
    return `[site-rag] ${rag.docs.length} documents for ${rag.header.pages} pages under ${shown(dir)} match the knowledge base; ${HEADER_FILE} and ${DOCS_FILE} hold ${CONTRACTS.rag}`;
  },
};

main(spec, import.meta.url);
