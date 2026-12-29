/**
 * The live retrieval documents (tools/src/rag/docs.ts) over the record
 * fixture: a page's documents built once per corpus object, a document by its
 * id, and the refusals for an unknown page and a document the page lacks.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Corpus, KbError } from '../kb/corpus.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { makeSandbox, type Sandbox } from '../lib/sandbox.js';

import { docOf, pageDocs } from './docs.js';
import { docsOf } from './rag.js';

let sb: Sandbox;
beforeAll(() => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
});
afterAll(() => sb.cleanup());

describe('pageDocs', () => {
  it('is rag.ts docsOf for the page, built once per corpus object', () => {
    const corpus = new Corpus(sb.dir);
    const docs = pageDocs(corpus, 'breaker');
    expect(docs.map((d) => d.meta.doc)).toEqual(docsOf(corpus, corpus.need('breaker')).map((d) => d.meta.doc));
    expect(pageDocs(corpus, 'breaker')).toBe(docs);
    expect(pageDocs(new Corpus(sb.dir), 'breaker')).not.toBe(docs);
  });
});

describe('docOf', () => {
  it('finds a document by its id, and refuses an unknown page and a document the page lacks with the page\'s list', () => {
    const corpus = new Corpus(sb.dir);
    expect(docOf(corpus, 'breaker/card').text).toMatch(/^---\ndoc: breaker\/card\n/);
    expect(() => docOf(corpus, 'nope/card')).toThrow(new KbError('unknown id: nope'));
    expect(() => docOf(corpus, 'breaker')).toThrow(/^no document "breaker" on breaker\. has: breaker\/card, /);
    expect(() => docOf(corpus, 'breaker/zzz')).toThrow(KbError);
  });
});
