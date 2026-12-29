import { KbError, type Corpus } from '../kb/corpus.js';

import { docsOf, type RagDoc } from './rag.js';

export function pageDocs(corpus: Corpus, slug: string): readonly RagDoc[] {
  const page = corpus.need(slug);
  return corpus.cached(`rag-docs:${page.slug}`, () => docsOf(corpus, page));
}

export function docOf(corpus: Corpus, id: string): RagDoc {
  const slug = id.split('/')[0] as string;
  const docs = pageDocs(corpus, slug);
  const hit = docs.find((d) => d.meta.doc === id);
  if (hit === undefined) throw new KbError(`no document "${id}" on ${slug}. has: ${docs.map((d) => d.meta.doc).join(', ')}`);
  return hit;
}
