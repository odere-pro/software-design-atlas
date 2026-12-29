/**
 * One page's retrieval documents (contract kb-rag/1), read from a live
 * corpus: what kb.mjs `doc` prints and what the MCP server's `atlas_doc` and
 * a block's citation footer read. The documents are rag.ts's `docsOf`, built
 * once per page and kept on the corpus object, so a corpus read afresh after
 * a page changed builds them afresh too.
 *
 * It reads; it writes nothing, not even site/dist/rag, which `make rag` and
 * kb.mjs `reindex` write.
 *
 * usage: docOf(corpus, 'circuit-breaker/card').text
 */

import { KbError, type Corpus } from '../kb/corpus.js';

import { docsOf, type RagDoc } from './rag.js';

/** One page's retrieval documents, built once per corpus; a page the corpus lacks is a KbError. */
export function pageDocs(corpus: Corpus, slug: string): readonly RagDoc[] {
  const page = corpus.need(slug);
  return corpus.cached(`rag-docs:${page.slug}`, () => docsOf(corpus, page));
}

/**
 * The retrieval document `id` names, `<page id>/<document>`. An unknown page
 * is the corpus's KbError; a document the page lacks, a page id alone
 * included, is a KbError listing the page's documents.
 */
export function docOf(corpus: Corpus, id: string): RagDoc {
  const slug = id.split('/')[0] as string;
  const docs = pageDocs(corpus, slug);
  const hit = docs.find((d) => d.meta.doc === id);
  if (hit === undefined) throw new KbError(`no document "${id}" on ${slug}. has: ${docs.map((d) => d.meta.doc).join(', ')}`);
  return hit;
}
