/**
 * The retrieval corpus over the fixture tree (`writeRecordFixture` in
 * tools/src/lib/fixtures.ts, which holds every construct a record tells
 * apart): which documents a page is cut into, how each node is written back
 * as markdown, where each link points, what a document cites and that every
 * citation resolves, one document's file whole, the closed kb-rag-1 schema
 * and its key order, determinism and completeness, and the two refusals. The
 * last group cuts the real tree and holds the whole of it to the schema.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { contractSchemas, schemaDir, schemaUrl } from '../contract/contract.js';
import { Corpus, KbError, type Page } from '../kb/corpus.js';
import { resolveRefs } from '../kb/record.js';
import { REAL_TREE_TIMEOUT, writeRecordFixture } from '../lib/fixtures.js';
import { yamlScalar } from '../lib/frontmatter.js';
import { formatFinding, readSchemaDir, type JsonSchema } from '../lib/json-schema.js';
import type { Flow } from '../lib/kb-record.js';
import { makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { keyOrderProblemsOf } from '../lib/schema-order.js';
import { PUBLIC_ROOT, REPO_BLOB } from '../site/site-output.js';

import { askFile, CARD_FILE, chunksOf, DOCS_FILE, docsOf, HEADER_FILE, linkResolver, MAX_TOKENS, paragraphsOf, RAG_DIR, ragOf, renderBody, renderDoc, rewriteLinks, SUMMARY_FILE, type RagDoc, type RagSet } from './rag.js';

let sb: Sandbox;
let corpus: Corpus;
let rag: RagSet;
beforeAll(() => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  corpus = new Corpus(sb.dir);
  rag = ragOf(corpus);
});
afterAll(() => sb.cleanup());

const BREAKER = 'docs/patterns/distributed/resilience/breaker.md';
const BREAKER_DIR = 'patterns/distributed/resilience/breaker';
const BREAKER_URL = `${PUBLIC_ROOT}patterns/distributed/resilience/breaker.html`;
const RETRY_URL = `${PUBLIC_ROOT}patterns/distributed/resilience/retry.html`;

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** The document at `rel` under its page's folder. */
function doc(rel: string): RagDoc {
  const found = rag.docs.find((d) => d.path === rel);
  if (found === undefined) throw new Error(`no document ${rel}`);
  return found;
}

/** A page of the fixture corpus. */
const pageOf = (slug: string): Page => corpus.page(slug) as Page;

/** The paths of one page's documents, each less the page's folder, sorted. */
const pathsOf = (folder: string): string[] =>
  rag.docs
    .filter((d) => d.path.startsWith(`${folder}/`))
    .map((d) => d.path.slice(folder.length + 1))
    .sort();

/** A copy of the fixture tree with `edit` applied to it, and a corpus over the copy; the caller cleans it up. */
function edited(edit: (own: Sandbox) => void): { own: Sandbox; corpus: Corpus } {
  const own = makeSandbox();
  writeRecordFixture(own.dir);
  edit(own);
  return { own, corpus: new Corpus(own.dir) };
}

/** `edit` applied to the text of one file of a sandbox. */
function rewrite(own: Sandbox, file: string, edit: (text: string) => string): void {
  own.write(file, edit(own.read(file)));
}

describe('which documents a page is cut into', () => {
  it('cuts the breaker into its card, a document per block, per group and the example, leaving out fluency and relationships', () => {
    expect(pathsOf(BREAKER_DIR)).toEqual([
      'card.md',
      'description.md',
      'examples/bad-1.md',
      'examples/bad-2.md',
      'examples/good-1.md',
      'examples/good-2.md',
      'explain.md',
      'explain/example.md',
      'production/check.md',
      'production/failure.md',
      'production/knob.md',
      'production/signal.md',
      'sketch.md',
      'structure.md',
      'summary.md',
      'tradeoffs/con.md',
      'tradeoffs/pro.md',
      'usage.md',
      'usage/avoid.md',
      'usage/when.md',
      'usecases/item-1.md',
      'usecases/item-2.md',
      'usecases/item-3.md',
      'variations.md',
      'wild.md',
    ]);
  });

  it('keeps a block’s prose after its groups in the block’s own document', () => {
    expect(doc(`${BREAKER_DIR}/usage.md`).body).toContain('\n\nA trailing smell paragraph.\n');
    expect(doc(`${BREAKER_DIR}/usage/avoid.md`).body).not.toContain('smell');
  });

  it('cuts a design’s requirement groups, its deep dive, its build groups and its trade-offs lead apart', () => {
    expect(pathsOf('designs/shortener')).toEqual([
      'architecture.md',
      'build/cost.md',
      'build/stack.md',
      'build/upkeep.md',
      'card.md',
      'deepdives/dive-1.md',
      'description.md',
      'entities.md',
      'growth.md',
      'requirements/fr.md',
      'requirements/nfr.md',
      'summary.md',
      'tradeoffs.md',
      'tradeoffs/con.md',
      'tradeoffs/pro.md',
    ]);
    expect(doc('designs/shortener/deepdives/dive-1.md').meta).toMatchObject({
      doc: 'shortener/deepdives/dive-1',
      part: 'dive-1',
      fact: null,
      heading: '1 · Codes that never collide → NFR: scale',
      element: 'deepdives-dive-1',
      url: `${PUBLIC_ROOT}designs/shortener.html#deepdives-dive-1`,
    });
    expect(doc('designs/shortener/build/cost.md').meta).toMatchObject({ part: 'cost', fact: 'polarity' });
  });

  it('gives each stop of a theme’s tour a document named for the stop, and none to the tour’s empty lead', () => {
    expect(pathsOf('themes/steady').filter((p) => p.startsWith('tour'))).toEqual(['tour/breaker.md', 'tour/retry.md']);
    expect(doc('themes/steady/tour/retry.md').body).toBe(
      `# Steady · Patterns that implement the choice · [Retry](${RETRY_URL})\n\n> Theme · themes · The steady page\n\nTry again, briefly.\n`,
    );
  });

  it('cuts an example into a document of its own, standing alone under its group’s heading', () => {
    const good = doc(`${BREAKER_DIR}/examples/good-1.md`);
    expect(good.body).toBe(
      [
        '# Breaker · Examples · Good',
        '',
        '> Pattern · patterns › distributed › distributed-resilience · The breaker page',
        '',
        '**Trip on a rate** — Open after half the calls in a 10 s window fail, so one slow call is noise.',
        '',
        '```typescript',
        'const breaker = new Breaker({ errorRate: 0.5, windowMs: 10_000 });',
        '```',
        '',
      ].join('\n'),
    );
    expect(good.meta).toMatchObject({
      doc: 'breaker/examples/good-1',
      block: 'examples',
      part: 'good-1',
      fact: null,
      heading: 'Good',
      element: 'examples-good-1',
      url: `${BREAKER_URL}#examples-good-1`,
      cite: ['breaker#examples', expect.stringMatching(/^breaker#examples-good-1@[0-9a-f]{8}$/), expect.stringMatching(/^breaker#examples-sketch-1@[0-9a-f]{8}$/)],
    });
    expect(doc(`${BREAKER_DIR}/examples/bad-2.md`).meta).toMatchObject({ heading: 'Bad', element: 'examples-bad-2' });
  });

  it('cuts a use case into a document of its own, titled by the block alone', () => {
    const usecase = doc(`${BREAKER_DIR}/usecases/item-2.md`);
    expect(usecase.body).toBe(
      '# Breaker · Use cases\n\n> Pattern · patterns › distributed › distributed-resilience · The breaker page\n\n**Recommendation call** — The page renders without suggestions when the model server stalls.\n',
    );
    expect(usecase.meta).toMatchObject({
      doc: 'breaker/usecases/item-2',
      part: 'item-2',
      fact: null,
      heading: null,
      element: 'usecases-item-2',
      url: `${BREAKER_URL}#usecases-item-2`,
      cite: ['breaker#usecases', expect.stringMatching(/^breaker#usecases-item-2@[0-9a-f]{8}$/)],
    });
  });

  it('keeps the prose of an item-split block’s group in the block’s own document', () => {
    const { own, corpus: c } = edited((o) => rewrite(o, BREAKER, (t) => t.replace('<!--meta polarity=good-->\n\n', '<!--meta polarity=good-->\n\nBefore the list.\n\n')));
    try {
      const examples = docsOf(c, c.page('breaker') as Page).filter((d) => d.meta.block === 'examples');
      expect(examples.map((d) => d.meta.part)).toEqual([null, 'good-1', 'good-2', 'bad-1', 'bad-2']);
      expect((examples[0] as RagDoc).body).toMatch(/\n\nBefore the list\.\n$/);
    } finally {
      own.cleanup();
    }
  });

  it('names a group by its value and fact, and points at the block when its heading carries no id', () => {
    expect(doc(`${BREAKER_DIR}/tradeoffs/con.md`).meta).toMatchObject({
      doc: 'breaker/tradeoffs/con',
      block: 'tradeoffs',
      part: 'con',
      fact: 'polarity',
      heading: 'Cons',
      element: null,
      url: `${BREAKER_URL}#tradeoffs`,
    });
    expect(doc('designs/shortener/requirements/nfr.md').meta).toMatchObject({ part: 'nfr', fact: 'requirement' });
  });

  it('names a section with no id by its place and one whose id lacks the block prefix by the whole id', () => {
    const { own, corpus: c } = edited((o) =>
      rewrite(o, 'docs/patterns/messaging/queue.md', (t) => t.replace('In, then out.', 'In, then out.\n\n### Alpha\n\nx\n\n### Empty {#structure-empty}\n\n### Beta {#beta-one}\n\ny\n\n#### Deep\n\nz')),
    );
    try {
      const docs = docsOf(c, c.page('queue') as Page);
      const structure = docs.filter((d) => d.meta.block === 'structure');
      expect(structure.map((d) => [d.path, d.meta.element, d.meta.url.split('#')[1]])).toEqual([
        ['patterns/messaging/queue/structure.md', null, 'structure'],
        ['patterns/messaging/queue/structure/section-1.md', null, 'structure'],
        ['patterns/messaging/queue/structure/empty.md', 'structure-empty', 'structure-empty'],
        ['patterns/messaging/queue/structure/beta-one.md', 'beta-one', 'beta-one'],
      ]);
      expect((structure[3] as RagDoc).body).toContain('\n\ny\n\n#### Deep\n\nz\n');
      expect((structure[2] as RagDoc).body).toBe('# Queue · How it works · Empty\n\n> Pattern · patterns › messaging · The queue page\n');
    } finally {
      own.cleanup();
    }
  });

  it('writes the card from the intro, then only the sections that have something to say', () => {
    expect(doc(`${BREAKER_DIR}/card.md`).body).toBe(
      [
        '# Breaker',
        '',
        '> Pattern · patterns › distributed › distributed-resilience · The breaker page',
        '',
        'Stops calling a failing thing — so callers **fail fast**.',
        '',
        '## Solves',
        '',
        '- my threads hang on a dead dependency',
        '- one failing call, and the whole service falls',
        '',
        '## Aliases',
        '',
        '- CB',
        '- fuse',
        '',
        '## Relations',
        '',
        `- Combines with → [Retry](${RETRY_URL}) — Retry transient errors`,
        `- Prevents → [Storm](${PUBLIC_ROOT}hazards/storm.html) — Fails *fast*`,
        '',
        '## Themes',
        '',
        `- [Steady](${PUBLIC_ROOT}themes/steady.html) — Stop hammering it`,
        '',
        '## Related',
        '',
        `- [Retry](${RETRY_URL})`,
        '',
      ].join('\n'),
    );
    expect(doc(`${BREAKER_DIR}/card.md`).meta).toMatchObject({ block: null, part: null, heading: null, url: BREAKER_URL, cite: [], links: ['retry', 'storm', 'steady'] });
    expect(doc('themes/steady/card.md').body).toContain(`## Tour\n\n- [Breaker](${BREAKER_URL}) — Stop hammering it\n- [Retry](${RETRY_URL}) — Ride out blips\n`);
    expect(doc('capabilities/validators/card.md').body).toContain(`## Read first\n\n- [Boundary](${PUBLIC_ROOT}principles/boundary.html)\n`);
    expect(doc('principles/quick/card.md').body).toBe('# Quick\n\n> Principle · principles · The quick page\n\nFail early.\n');
  });

  it('writes the summary as the title, the lead and the problems the page solves, and nothing else', () => {
    expect(doc(`${BREAKER_DIR}/summary.md`).body).toBe(
      [
        '# Breaker',
        '',
        '> Pattern · patterns › distributed › distributed-resilience · The breaker page',
        '',
        '## Solves',
        '',
        '- my threads hang on a dead dependency',
        '- one failing call, and the whole service falls',
        '',
      ].join('\n'),
    );
    expect(doc(`${BREAKER_DIR}/summary.md`).meta).toMatchObject({ doc: 'breaker/summary', block: null, part: null, heading: null, element: null, url: BREAKER_URL, cite: [], links: [] });
    // A page with no solves, a theme, is its title and its lead.
    expect(doc('themes/steady/summary.md').body).toBe('# Steady\n\n> Theme · themes · The steady page\n');
  });

  it('writes one document per question a page lists under asks: its title and the question', () => {
    expect(rag.docs.filter((d) => /\/ask-\d+\.md$/.test(d.path))).toEqual([]);
    const { own, corpus: asking } = edited((sbx) =>
      rewrite(sbx, BREAKER, (text) => text.replace('\nfavourite: true\n', '\nasks: ["How do I stop calling a service that is down, and try again later?", what is the fuse pattern called]\nfavourite: true\n')),
    );
    try {
      const docs = docsOf(asking, asking.page('breaker') as Page);
      expect(docs.slice(0, 4).map((d) => d.path)).toEqual([`${BREAKER_DIR}/card.md`, `${BREAKER_DIR}/summary.md`, `${BREAKER_DIR}/ask-1.md`, `${BREAKER_DIR}/ask-2.md`]);
      expect(docs[2]?.body).toBe('# Breaker\n\nHow do I stop calling a service that is down, and try again later?\n');
      expect(docs[3]?.body).toBe('# Breaker\n\nwhat is the fuse pattern called\n');
      expect(docs[2]?.meta).toMatchObject({ doc: 'breaker/ask-1', block: null, part: null, heading: null, element: null, url: BREAKER_URL, cite: [], links: [] });
      expect(askFile(2)).toBe('ask-2.md');
    } finally {
      own.cleanup();
    }
  });

  it('writes a group above the first block into the card as its heading and its content', () => {
    const { own, corpus: c } = edited((o) => rewrite(o, 'docs/patterns/messaging/queue.md', (t) => t.replace('Holds work.\n', 'Holds work.\n\n### Pros\n<!--meta polarity=pro-->\n\n- Early.\n')));
    try {
      const card = docsOf(c, c.page('queue') as Page)[0] as RagDoc;
      expect(card.body).toContain('Holds work.\n\n### Pros\n\n- Early.\n');
    } finally {
      own.cleanup();
    }
  });

  it('writes a theme’s tour stop with no part as the link alone', () => {
    const { own, corpus: c } = edited((o) =>
      rewrite(o, 'docs/data/learning-paths.json', (t) => t.replace('"role": "Ride out blips"', '"role": ""')),
    );
    try {
      expect((docsOf(c, c.page('steady') as Page)[0] as RagDoc).body).toContain(`- [Retry](${RETRY_URL})\n`);
    } finally {
      own.cleanup();
    }
  });
});

describe('how each node is written back', () => {
  const body = (rel: string): string => doc(rel).body;

  it('opens every document with the title line and the line that places the page', () => {
    expect(body(`${BREAKER_DIR}/tradeoffs/con.md`).split('\n').slice(0, 4)).toEqual([
      '# Breaker · Trade-offs · Cons',
      '',
      '> Pattern · patterns › distributed › distributed-resilience · The breaker page',
      '',
    ]);
    expect(body(`${BREAKER_DIR}/explain/example.md`)).toMatch(/^# Breaker · Explained · Example\n[\s\S]*\n\n\*\*Example\.\*\* Checkout calls/);
    expect(body(`${BREAKER_DIR}/explain.md`)).not.toContain('**Example.**');
  });

  it('nests a list under its item, and keeps an item’s later paragraph inside it', () => {
    expect(body(`${BREAKER_DIR}/usage/when.md`)).toContain(
      '- You call a remote service.\n  - Nested detail one.\n  - Nested detail two.\n- The call holds a thread.\n\n  It holds a socket too.\n',
    );
  });

  it('writes a task list’s boxes and an ordered list from the number it starts at', () => {
    const applying = body('principles/boundary/applying.md');
    expect(applying).toContain('- [ ] Every field has a type and a bound\n- [x] Errors name the field that failed\n  - Say which **field**, not which rule.');
    expect(applying).toContain('\n\n3. Reject, do not repair.\n4. Log the rejection once.\n\n');
  });

  it('writes a table with its alignment, and a plain delimiter where it has none', () => {
    expect(body('principles/boundary/rationale.md')).toContain('| Where | Cost of a bad value | Checks |\n| :-- | :-: | --: |\n| Edge | one rejected request | 1 |\n| Core | an outage | 40 |\n');
    expect(body('designs/shortener/architecture.md')).toContain('| Component | Role |\n| --- | --- |\n');
  });

  it('writes a quote, a prose sketch with and without its summary, a deeper heading and raw markup', () => {
    const applying = body('principles/boundary/applying.md');
    expect(applying).toContain('\n\n#### A deeper heading\n\n> A plain quote about edges.\n\n> A sketch with no summary.\n\n<div class="note">Raw markup.</div>\n\n---\n\n');
    expect(body('principles/boundary/selfcheck.md')).toContain(`> **Why not check again deeper?**\n>\n> The core would pay twice, see [the table](${PUBLIC_ROOT}principles/boundary.html#rationale-where).`);
  });

  it('writes a captioned figure as its caption, then its fence', () => {
    expect(body('principles/boundary/applying.md')).toContain('Where does a request get checked?\n\n```mermaid\nflowchart LR\n  A[Edge] --> B[Core]\n  click A "./quick.md#applying-p-1"\n```');
  });

  it('writes a code sketch as its summary, its caption and its fence, and a fence with no language bare', () => {
    expect(body('principles/boundary/sketch.md')).toContain('TypeScript — parse at the edge\n\nWhat does the `edge` hand the core?\n\n```ts\nconst input = parse(request.body);\n```\n');
    expect(body(`${BREAKER_DIR}/sketch.md`)).toContain('TypeScript — the `smallest` breaker\n\n```typescript\nclass Breaker {}\n```\n\nPython — shared\n\n```python');
    expect(body('patterns/messaging/queue/sketch.md')).toContain('\n\n```\nqueue.push(job);\n```\n');
  });

  it('indents a fence inside an item to the item’s content', () => {
    expect(body('designs/shortener/entities.md')).toContain('- **Link** — The mapping.\n\n  Link table\n\n  ```sql\n  create table link (code text primary key);\n  ```\n');
  });

  it('fences code that holds a fence with one backtick more, reads no click from a diagram that is not mermaid, and numbers an ordered list with no start from 1', () => {
    const resolve = linkResolver(corpus, pageOf('breaker'));
    const nodes: Flow[] = [
      { type: 'code', id: null, fp: null, lang: 'md', code: 'a\n```\nb' },
      { type: 'figure', id: null, fp: null, lang: 'ts', caption: null, wide: false, code: 'click A "./retry.md"' },
      {
        type: 'list',
        id: null,
        fp: null,
        ordered: true,
        start: null,
        items: [
          { id: null, fp: null, text: 'One', md: 'One', lead: null, checked: null, content: [] },
          { id: null, fp: null, text: '', md: '', lead: null, checked: null, content: [{ type: 'code', id: null, fp: null, lang: null, code: 'x' }] },
        ],
      },
    ];
    const seen: string[] = [];
    expect(renderBody(nodes, resolve, seen)).toBe('````md\na\n```\nb\n````\n\n```ts\nclick A "./retry.md"\n```\n\n1. One\n2. ```\n   x\n   ```');
    expect(seen).toEqual([]);
  });
});

describe('where links point', () => {
  const resolve = (href: string): { url: string; page: string | null } => linkResolver(corpus, pageOf('breaker'))(href);

  it('sends a page to its address, a fragment kept, and a file that is no page to its GitHub address', () => {
    const description = doc(`${BREAKER_DIR}/description.md`).body;
    expect(description).toContain(`[Retry](${RETRY_URL})`);
    expect(description).toContain(`[the storm](${PUBLIC_ROOT}hazards/storm.html#cost)`);
    expect(description).toContain(`[a file](${REPO_BLOB}/docs/patterns/distributed/resilience/notes.txt)`);
    expect(description).toContain('[a site](https://example.com)');
  });

  it('lists each page a document links to once, in first-mention order, without the page itself', () => {
    expect(doc(`${BREAKER_DIR}/description.md`).meta.links).toEqual(['retry', 'storm', 'queue']);
    expect(doc('principles/boundary/selfcheck.md').meta.links).toEqual([]);
  });

  it('counts a diagram’s click on a page as a link, and one on no page as none', () => {
    expect(doc(`${BREAKER_DIR}/structure.md`).meta.links).toEqual(['retry']);
    expect(doc('principles/boundary/applying.md').meta.links).toEqual(['quick']);
  });

  it('resolves each kind of target the way the published page links it', () => {
    expect(resolve('https://example.com/x')).toEqual({ url: 'https://example.com/x', page: null });
    expect(resolve('mailto:a@b.c')).toEqual({ url: 'mailto:a@b.c', page: null });
    expect(resolve('//cdn.example.com/x.js')).toEqual({ url: '//cdn.example.com/x.js', page: null });
    expect(resolve('#usage')).toEqual({ url: `${BREAKER_URL}#usage`, page: 'breaker' });
    expect(resolve('/patterns/distributed/resilience/retry.html#usage')).toEqual({ url: `${RETRY_URL}#usage`, page: 'retry' });
    expect(resolve('/llms.txt')).toEqual({ url: `${PUBLIC_ROOT}llms.txt`, page: null });
    expect(resolve('./retry.md')).toEqual({ url: RETRY_URL, page: 'retry' });
    expect(resolve('../../../hazards/storm.md#cost')).toEqual({ url: `${PUBLIC_ROOT}hazards/storm.html#cost`, page: 'storm' });
    expect(resolve('../../../reference/notes.md#top')).toEqual({ url: `${PUBLIC_ROOT}reference/notes.html#top`, page: null });
    expect(resolve('../../../../tools/x.ts')).toEqual({ url: `${REPO_BLOB}/tools/x.ts`, page: null });
  });

  it('leaves a target inside a code span alone and notes only the pages it rewrote', () => {
    const seen: string[] = [];
    expect(rewriteLinks('`[a](./retry.md)` and [b](./retry.md), [c](https://x.org)', linkResolver(corpus, pageOf('breaker')), seen)).toBe(
      `\`[a](./retry.md)\` and [b](${RETRY_URL}), [c](https://x.org)`,
    );
    expect(seen).toEqual(['retry']);
  });
});

describe('what a document cites', () => {
  it('cites the block, then every element with an id it carries, pinned', () => {
    expect(doc(`${BREAKER_DIR}/tradeoffs/con.md`).meta.cite).toEqual(['breaker#tradeoffs', 'breaker#tradeoffs-con-1@6ebaca06']);
    expect(doc('themes/steady/tour/breaker.md').meta.cite[1]).toMatch(/^steady#tour-breaker@[0-9a-f]{8}$/);
    expect(doc(`${BREAKER_DIR}/explain/example.md`).meta.cite).toEqual(['breaker#explain', expect.stringMatching(/^breaker#explain-example@[0-9a-f]{8}$/)]);
  });

  it('cites only what resolves: every citation of every document is ok', () => {
    const cites = rag.docs.flatMap((d) => d.meta.cite);
    expect(cites.length).toBeGreaterThan(rag.docs.length);
    expect(resolveRefs(corpus, cites).filter((r) => r.status !== 'ok')).toEqual([]);
  });
});

describe('one document whole', () => {
  it('prints the frontmatter in RagMeta order, strings by yamlScalar, lists inline, null and numbers bare, then the body', () => {
    const con = doc(`${BREAKER_DIR}/tradeoffs/con.md`);
    const body = '# Breaker · Trade-offs · Cons\n\n> Pattern · patterns › distributed › distributed-resilience · The breaker page\n\n- Another thing to tune.\n';
    expect(con.body).toBe(body);
    expect(con.text).toBe(
      [
        '---',
        'doc: breaker/tradeoffs/con',
        'page: breaker',
        'title: Breaker',
        'kind: pattern',
        'band: distributed',
        'group: distributed-resilience',
        'area: [patterns, distributed, distributed-resilience]',
        'block: tradeoffs',
        'part: con',
        'fact: polarity',
        'heading: Cons',
        'element: null',
        'tags: [resilience, latency]',
        'status: stable',
        `url: "${BREAKER_URL}#tradeoffs"`,
        'cite: ["breaker#tradeoffs", "breaker#tradeoffs-con-1@6ebaca06"]',
        'links: []',
        `tokens: ${String(Math.ceil(body.length / 4))}`,
        `sha256: ${yamlScalar(sha(body))}`,
        `page_sha256: ${yamlScalar(corpus.digest('breaker'))}`,
        '---',
        body,
      ].join('\n'),
    );
    expect(con.meta.page_sha256).toBe(corpus.digest('breaker'));
    expect(renderDoc(con.meta, con.body)).toBe(con.text);
  });
});

describe('the contract', () => {
  let schemas: ReturnType<typeof contractSchemas>;
  let written: JsonSchema[];
  beforeAll(() => {
    schemas = contractSchemas(REPO_ROOT, { closed: true });
    written = readSchemaDir(schemaDir(REPO_ROOT));
  });
  const ID = schemaUrl('kb-rag-1');

  /** Every finding and key-order problem of `value` against `id`. */
  const problems = (id: string, value: unknown): string[] => [...schemas.validate(id, value).map(formatFinding), ...keyOrderProblemsOf(written, id, value)];

  it('holds the header, every row and every document’s frontmatter to the closed schema, in its key order', () => {
    expect(problems(ID, rag.header)).toEqual([]);
    expect(rag.rows.flatMap((r) => problems(`${ID}#/$defs/row`, r))).toEqual([]);
    expect(rag.docs.flatMap((d) => problems(`${ID}#/$defs/frontmatter`, d.meta))).toEqual([]);
  });

  it('names the files the corpus is written to', () => {
    expect([RAG_DIR, DOCS_FILE, HEADER_FILE, CARD_FILE, SUMMARY_FILE]).toEqual(['rag', 'docs.jsonl', 'rag.json', 'card.md', 'summary.md']);
  });

  it('writes one JSON row per line with a newline after each, and the header as two-space JSON', () => {
    expect(rag.docsJsonl).toBe(rag.rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
    expect(JSON.parse(rag.headerJson)).toEqual(rag.header);
    expect(rag.headerJson).toBe(`${JSON.stringify(rag.header, null, 2)}\n`);
    expect(rag.header).toMatchObject({ $schema: ID, contract: 'kb-rag/1' });
  });

  it('hashes each body, and fingerprints the rows’ hashes in path order', () => {
    for (const d of rag.docs) {
      expect(d.meta.sha256, d.path).toBe(sha(d.body));
      expect(d.text.endsWith(`---\n${d.body}`), d.path).toBe(true);
    }
    expect(rag.header.fingerprint).toBe(sha(rag.rows.map((r) => r.sha256).join('\n')));
  });
});

describe('determinism and completeness', () => {
  it('writes the same bytes from a second corpus over the same tree', () => {
    const again = ragOf(new Corpus(sb.dir));
    expect(again.docs.map((d) => [d.path, d.text])).toEqual(rag.docs.map((d) => [d.path, d.text]));
    expect(again.docsJsonl).toBe(rag.docsJsonl);
    expect(again.headerJson).toBe(rag.headerJson);
  });

  it('holds a card and a summary per page, a row per document, unique ids and paths in path order, and the kinds in model order', () => {
    const listing = corpus.listing;
    for (const name of ['card', 'summary']) {
      expect(rag.docs.filter((d) => d.meta.doc.endsWith(`/${name}`)).map((d) => d.meta.page).sort()).toEqual(listing.map((p) => p.slug).sort());
    }
    expect(rag.docs.filter((d) => d.meta.block === null)).toHaveLength(2 * listing.length);
    expect(rag.rows).toHaveLength(rag.docs.length);
    expect(rag.header.documents).toBe(rag.docs.length);
    expect(rag.header.pages).toBe(listing.length);
    expect(new Set(rag.docs.map((d) => d.meta.doc)).size).toBe(rag.docs.length);
    expect(rag.docs.map((d) => d.path)).toEqual(rag.docs.map((d) => d.path).sort());
    expect(Object.keys(rag.header.kinds)).toEqual(corpus.model.kinds.map((k) => k.id));
    expect(Object.values(rag.header.kinds).reduce((a, b) => a + b, 0)).toBe(listing.length);
    expect(rag.rows.map((r) => r.doc)).toEqual(rag.docs.map((d) => d.meta.doc));
  });

  it('counts a kind with no page as 0', () => {
    const { own, corpus: c } = edited((o) =>
      rewrite(o, 'docs/data/site-structure.json', (t) => {
        const s = JSON.parse(t) as { areas: { id: string; pages: unknown[] }[] };
        for (const a of s.areas) if (a.id === 'comparisons') a.pages = [];
        return JSON.stringify(s);
      }),
    );
    try {
      expect(ragOf(c).header.kinds['comparison']).toBe(0);
    } finally {
      own.cleanup();
    }
  });
});

describe('refusals', () => {
  it('refuses a page it cannot read, naming it', () => {
    const { own, corpus: c } = edited((o) => fs.rmSync(path.join(o.dir, BREAKER)));
    try {
      expect(() => ragOf(c)).toThrow(KbError);
      expect(() => ragOf(c)).toThrow(`breaker: cannot read ${BREAKER}`);
    } finally {
      own.cleanup();
    }
  });

  it('refuses two documents at one path', () => {
    const { own, corpus: c } = edited((o) => rewrite(o, BREAKER, (t) => t.replace('- Another thing to tune.\n', '- Another thing to tune.\n\n### More cons\n<!--meta polarity=con-->\n\n- Yet another.\n')));
    try {
      expect(() => ragOf(c)).toThrow(new KbError(`breaker: two documents have the path rag/${BREAKER_DIR}/tradeoffs/con.md`));
    } finally {
      own.cleanup();
    }
  });

  it('refuses two documents with one id', () => {
    const { own, corpus: c } = edited((o) =>
      rewrite(o, 'docs/data/site-structure.json', (t) => {
        const s = JSON.parse(t) as { areas: { id: string; pages: { slug: string; source: string; route: string }[] }[] };
        const area = s.areas.find((a) => a.id === 'messaging') as { pages: { slug: string; source: string; route: string }[] };
        area.pages.push({ ...(area.pages[0] as { slug: string; source: string; route: string }), route: '/patterns/messaging/queue-again.html' });
        return JSON.stringify(s);
      }),
    );
    try {
      expect(() => ragOf(c)).toThrow(new KbError('queue: two documents have the id queue/card'));
    } finally {
      own.cleanup();
    }
  });
});

describe('long documents', () => {
  const para = (n: number): string => `Paragraph ${String(n)} ${'word '.repeat(150)}`.trim();

  it('reads a blank line inside a fence as part of the fence and a table as one paragraph', () => {
    const md = ['one', '', '```js', 'a', '', 'b', '```', '', '~~~', 'x', '```', '', '~~~', '', '| a | b |', '| - | - |', '| 1 | 2 |'].join('\n');
    expect(paragraphsOf(md)).toEqual(['one', '```js\na\n\nb\n```', '~~~\nx\n```\n\n~~~', '| a | b |\n| - | - |\n| 1 | 2 |']);
  });

  it('leaves content that fits whole', () => {
    expect(chunksOf('short\n\ntext', 40)).toEqual(['short\n\ntext']);
  });

  it('cuts long content at a paragraph boundary, each chunk within the limit', () => {
    const content = [1, 2, 3, 4, 5, 6].map(para).join('\n\n');
    const chunks = chunksOf(content, 100);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('\n\n')).toBe(content);
    for (const c of chunks) {
      expect(c.startsWith('Paragraph')).toBe(true);
      expect(Math.ceil((c.length + 100) / 4)).toBeLessThanOrEqual(MAX_TOKENS);
    }
  });

  it('never cuts inside a fence, even a long one', () => {
    const fenced = `\`\`\`\n${'line\n\n'.repeat(500)}\`\`\``;
    const chunks = chunksOf([para(1), fenced, para(2)].join('\n\n'), 100);
    expect(chunks).toEqual([para(1), fenced, para(2)]);
  });

  /** The fixture breaker with long text added to its description and to its Cons group. */
  function longBreaker(): { own: Sandbox; docs: RagDoc[] } {
    const long = [1, 2, 3, 4, 5, 6].map(para).join('\n\n');
    const { own, corpus: c } = edited((o) =>
      rewrite(o, BREAKER, (t) => t.replace('Deeper detail for seniors.', `Deeper detail for seniors.\n\n${long}`).replace('- Another thing to tune.\n', `- Another thing to tune.\n\n${long.replace(/^(?=.)/gm, '  ')}\n`)),
    );
    return { own, docs: docsOf(c, c.page('breaker') as Page) };
  }

  it('replaces a long block by parts named part-<n>, with tokens recomputed and the facts kept', () => {
    const { own, docs } = longBreaker();
    try {
      const parts = docs.filter((d) => d.meta.block === 'description');
      expect(parts.length).toBeGreaterThan(1);
      expect(docs.some((d) => d.meta.doc === 'breaker/description')).toBe(false);
      parts.forEach((d, i) => {
        expect(d.meta.doc).toBe(`breaker/description/part-${String(i + 1)}`);
        expect(d.meta.part).toBe(`part-${String(i + 1)}`);
        expect(d.path).toBe(`${BREAKER_DIR}/description/part-${String(i + 1)}.md`);
        expect(d.meta.tokens).toBe(Math.ceil(d.body.length / 4));
        expect(d.meta.tokens).toBeLessThanOrEqual(MAX_TOKENS);
        expect(d.meta.cite).toEqual(parts[0]?.meta.cite);
        expect(d.body.startsWith(`# ${d.meta.title}`)).toBe(true);
      });
    } finally {
      own.cleanup();
    }
  });

  it('names the parts of a section <part>-part-<n> and keeps its fact and element', () => {
    const { own, docs } = longBreaker();
    try {
      const whole = docs.filter((d) => d.meta.block === 'tradeoffs' && d.meta.fact === 'polarity' && d.meta.part?.startsWith('con'));
      expect(whole.length).toBeGreaterThan(1);
      whole.forEach((d, i) => {
        expect(d.meta.doc).toBe(`breaker/tradeoffs/con-part-${String(i + 1)}`);
        expect(d.meta.element).toBe(whole[0]?.meta.element);
      });
      const ids = docs.map((d) => d.meta.doc);
      expect(new Set(ids).size).toBe(ids.length);
    } finally {
      own.cleanup();
    }
  });

  it('leaves a short document as one document with its own name', () => {
    expect(rag.docs.some((d) => d.meta.doc === 'breaker/tradeoffs/pro')).toBe(true);
    expect(rag.docs.every((d) => !d.meta.doc.includes('part-'))).toBe(true);
  });
});

describe('the real tree', () => {
  it(
    'cuts every page, holds the whole set to the closed schema, and every citation resolves',
    () => {
      const real = new Corpus(REPO_ROOT);
      const set = ragOf(real);
      const schemas = contractSchemas(REPO_ROOT, { closed: true });
      const ID = schemaUrl('kb-rag-1');
      expect(set.header.pages).toBe(real.listing.length);
      expect(schemas.validate(ID, set.header).map(formatFinding)).toEqual([]);
      expect(set.rows.flatMap((r) => schemas.validate(`${ID}#/$defs/row`, r).map(formatFinding))).toEqual([]);
      expect(set.docs.flatMap((d) => schemas.validate(`${ID}#/$defs/frontmatter`, d.meta).map(formatFinding))).toEqual([]);
      expect(resolveRefs(real, set.docs.flatMap((d) => d.meta.cite)).filter((r) => r.status !== 'ok')).toEqual([]);
    },
    REAL_TREE_TIMEOUT,
  );
});
