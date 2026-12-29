/**
 * The RAG corpus gate over a built knowledge-base fixture: the post-build
 * passes make the site once, the RAG pass last as in `postbuild`, and a copy
 * of it is edited for each way the `rag` folder can be wrong, and the gate
 * names that file.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SCHEMA_DIR } from '../contract/contract.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { spec as payloadPass } from '../site/gen-search-index.js';
import { rawKbSite } from '../site/site-fixtures.js';
import { spec as portablePass } from '../site/site-portable.js';
import { readRag, spec as ragPass } from '../site/site-rag.js';
import { SCHEMA_FINDINGS_SHOWN } from './check-site-portable.js';
import type { GateContext } from '../lib/gate.js';
import { checkRag, spec } from './check-site-rag.js';

let sb: Sandbox;
let base: Sandbox;
/** How many documents the fixture's corpus holds. */
let documents: number;

beforeAll(async () => {
  base = makeSandbox();
  rawKbSite(base);
  expectPass(await base.run(portablePass));
  expectPass(await base.run(payloadPass));
  expectPass(await base.run(ragPass));
  documents = (readRag(base.dir).rag?.docs.length as number) ?? 0;
}, 120_000);
afterAll(() => base.cleanup());

/** A fresh copy of the built fixture site in the test's own sandbox, `.git` apart, for the test to edit. */
beforeEach(() => {
  sb = makeSandbox();
  fs.cpSync(base.dir, sb.dir, { recursive: true, filter: (src) => path.basename(src) !== '.git' });
});
afterEach(() => sb.cleanup());

const RAG = 'site/dist/rag';
const DOCS = `${RAG}/docs.jsonl`;
const HEADER = `${RAG}/rag.json`;
const CARD = `${RAG}/patterns/distributed/resilience/breaker/card.md`;
const FAIL = '[site-rag] FAIL ';
const found = (r: { err: string }): string[] => r.err.trim().split('\n');

describe('check-site-rag', () => {
  it('passes the built corpus, and says how many documents for how many pages it held to the repo', async () => {
    expect(documents).toBeGreaterThan(12);
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe(`[site-rag] ${documents} documents for 12 pages under ${RAG} match the knowledge base; rag.json and docs.jsonl hold kb-rag/1`);
  });

  it('names a deleted document', async () => {
    sb.rm(CARD);
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toEqual([`${FAIL}${CARD}: is missing — site-rag writes it; run make site-build`]);
  });

  it('names an edited document', async () => {
    sb.write(CARD, `${sb.read(CARD)}edited\n`);
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toEqual([`${FAIL}${CARD}: differs from what tools/src/rag/rag.ts builds — run make site-build`]);
  });

  it('names a stray markdown file and a stray JSON file under rag/', async () => {
    sb.write(`${RAG}/extra.md`, 'no row lists me\n');
    sb.write(`${RAG}/patterns/extra.json`, '{}\n');
    const r = await sb.run(spec);
    expectFail(r);
    const stray = 'is a file no row of rag/docs.jsonl lists — site-rag writes the folder whole; run make site-build';
    expect(found(r)).toEqual([`${FAIL}${RAG}/extra.md: ${stray}`, `${FAIL}${RAG}/patterns/extra.json: ${stray}`]);
  });

  it('names an edited docs.jsonl', async () => {
    sb.write(DOCS, sb.read(DOCS).replace(/"tokens":\d+/, '"tokens":999999'));
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toEqual([`${FAIL}${DOCS}: differs from what tools/src/rag/rag.ts builds — run make site-build`]);
  });

  it('names an edited rag.json', async () => {
    sb.write(HEADER, sb.read(HEADER).replace(/"pages": \d+/, '"pages": 13'));
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toEqual([`${FAIL}${HEADER}: differs from what tools/src/rag/rag.ts builds — run make site-build`]);
  });

  it('names a rag.json that is not JSON', async () => {
    sb.write(HEADER, '{ not json');
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)[0]).toBe(`${FAIL}${HEADER}: differs from what tools/src/rag/rag.ts builds — run make site-build`);
    expect(found(r)[1]).toMatch(new RegExp(`^\\[site-rag\\] FAIL ${HEADER}: is not valid JSON — `));
    expect(found(r)).toHaveLength(2);
  });

  it('names a key the closed schema does not list', async () => {
    const header = JSON.parse(sb.read(HEADER)) as Record<string, unknown>;
    sb.write(HEADER, `${JSON.stringify({ ...header, extra: 1 }, null, 2)}\n`);
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toHaveLength(2);
    expect(found(r)[1]).toMatch(/^\[site-rag\] FAIL site\/dist\/rag\/rag\.json: breaks kb-rag-1: .*"extra".*\(additionalProperties\)$/);
  });

  it('names a row whose keys come in another order than the schema lists, at its line', async () => {
    const lines = sb.read(DOCS).split('\n');
    const row = JSON.parse(lines[1] as string) as Record<string, unknown>;
    const { doc, ...rest } = row;
    lines[1] = JSON.stringify({ ...rest, doc });
    // With no newline after the last row, so the last line is read as a row too.
    sb.write(DOCS, lines.filter((l) => l !== '').join('\n'));
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toHaveLength(2);
    expect(found(r)[1]).toMatch(/^\[site-rag\] FAIL site\/dist\/rag\/docs\.jsonl:2: breaks kb-rag-1 row: .* \(key order\)$/);
  });

  it('shows at most SCHEMA_FINDINGS_SHOWN schema lines of a file, then counts the rest', async () => {
    const lines = sb.read(DOCS).split('\n').filter((l) => l !== '');
    sb.write(DOCS, `${lines.map(() => 'x').join('\n')}\n`);
    const r = await sb.run(spec);
    expectFail(r);
    const schema = found(r).slice(1);
    expect(schema).toHaveLength(SCHEMA_FINDINGS_SHOWN + 1);
    expect(schema[0]).toMatch(/^\[site-rag\] FAIL site\/dist\/rag\/docs\.jsonl:1: is not valid JSON — /);
    expect(schema[SCHEMA_FINDINGS_SHOWN]).toBe(`${FAIL}${DOCS}: breaks kb-rag-1 row in ${lines.length - SCHEMA_FINDINGS_SHOWN} more place(s)`);
  });

  it('names every file of the set when rag/ is gone', async () => {
    sb.rm(RAG);
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toHaveLength(documents + 2);
    expect(found(r)).toContain(`${FAIL}${DOCS}: is missing — site-rag writes it; run make site-build`);
    expect(found(r)).toContain(`${FAIL}${HEADER}: is missing — site-rag writes it; run make site-build`);
  });

  it('holds each document’s frontmatter, as the builder makes it, to the closed schema, and counts past the cap', () => {
    const rag = readRag(sb.dir).rag;
    if (rag === null) throw new Error('the fixture holds a knowledge base');
    const extra = SCHEMA_FINDINGS_SHOWN + 2;
    const doctored = { ...rag, docs: rag.docs.map((d, i) => (i < extra ? { ...d, meta: { ...d.meta, extra: 1 } } : d)) };
    const lines: string[] = [];
    const ctx = { root: sb.dir, fail: (file: string, what: string) => lines.push(`${file}: ${what}`) } as unknown as GateContext;
    const shown = (p: string): string => path.relative(sb.dir, p).split(path.sep).join('/');
    checkRag(ctx, doctored, path.join(sb.dir, RAG), shown);
    expect(lines).toHaveLength(SCHEMA_FINDINGS_SHOWN + 1);
    expect(lines[0]).toMatch(new RegExp(`^${RAG}/${rag.docs[0]!.path}: its frontmatter breaks kb-rag-1: .*"extra".*\\(additionalProperties\\)$`));
    expect(lines[SCHEMA_FINDINGS_SHOWN]).toBe(`${RAG}: its documents' frontmatter breaks kb-rag-1 in 2 more place(s)`);
  });

  it('names the schema file when the repo lacks it, and judges no file against it', async () => {
    sb.rm(`${SCHEMA_DIR}/kb-rag-1.json`);
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toEqual([`${FAIL}${SCHEMA_DIR}/kb-rag-1.json: is missing — rag/rag.json, rag/docs.jsonl and every document's frontmatter are held to it`]);
  });

  it('names a page the builder refuses, by its markdown, and judges nothing else', async () => {
    const md = 'docs/patterns/distributed/resilience/breaker.md';
    sb.write(md, sb.read(md).replace('<!-- relationships:end -->', ''));
    sb.rm(CARD);
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toHaveLength(1);
    expect(found(r)[0]).toMatch(new RegExp(`^\\[site-rag\\] FAIL ${md}: its RAG documents cannot be built: breaker: `));
  });

  it('in a tree with no content model, fails on a rag/ folder and passes without one', async () => {
    sb.rm('docs/data/content-model.json');
    const r = await sb.run(spec);
    expectFail(r);
    expect(found(r)).toEqual([`${FAIL}${RAG}: is there, and the tree holds no knowledge base (no content model) — site-rag removes it; run make site-build`]);
    sb.rm(RAG);
    const clean = await sb.run(spec);
    expectPass(clean);
    expect(clean.out).toBe(`[site-rag] the tree holds no knowledge base, and ${RAG} is absent`);
  });

  it('asks for a build when there is no built site or --dist is empty, and reads another folder by --dist', async () => {
    fs.renameSync(path.join(sb.dir, 'site/dist'), path.join(sb.dir, 'elsewhere'));
    expectFail(await sb.run(spec), 'no built site at site/dist — build it first: make site-build');
    expectFail(await sb.run(spec, ['--dist', '']), "no built site at ''");
    const r = await sb.run(spec, ['--dist', path.join(sb.dir, 'elsewhere')]);
    expectPass(r);
    expect(r.out).toContain('under elsewhere/rag match the knowledge base');
  });

  it('exits 2 on an unknown flag or a --dist with no value, writing nothing', async () => {
    const before = sb.snapshot();
    expectMisuse(await sb.run(spec, ['--nope']));
    expectMisuse(await sb.run(spec, ['--dist']));
    expect(sb.snapshot()).toEqual(before);
  });
});
