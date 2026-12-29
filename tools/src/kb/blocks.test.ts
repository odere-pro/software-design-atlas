/**
 * The writer-owned blocks as markdown: the dialect's shape, and what a reader
 * of the dialect gets back from it — ids, groups, text.
 */

import { describe, expect, it } from 'vitest';

import { deriveElements, parseKb } from '../lib/kb-attrs.js';

import { examplesProblems } from '../lib/examples-shape.js';
import { usecasesProblems } from '../lib/usecases-shape.js';

import { DEFAULT_HEADINGS, examplesLines, explainLines, productionLines, usecasesLines, wildLines } from './blocks.js';
import { examplesItems, linksIn, parsePage, usecasesItems } from './page.js';

/** id, polarity and text of every element with an id. */
const read = (lines: readonly string[]): string[][] =>
  deriveElements(parseKb(lines.join('\n')).tree)
    .filter((e) => e.id !== undefined)
    .map((e) => [e.id as string, e.polarity ?? '', e.text]);

describe('explainLines', () => {
  it('writes one paragraph, then the labelled example, in the dialect of D-50', () => {
    const lines = explainLines('Explained', { text: 'A *fuse* in front.', example: 'Checkout {x}' });
    expect(lines).toEqual([
      '## Explained',
      '<!--meta block=explain-->',
      '',
      'A \\*fuse\\* in front.',
      '',
      '**Example.** Checkout \\{x}',
    ]);
    expect(read(lines)).toEqual([
      ['explain', '', 'Explained'],
      ['explain-text', '', 'A *fuse* in front.'],
      ['explain-example', '', 'Example. Checkout {x}'],
    ]);
  });

  it('writes a costs list between the paragraph and the example, ids in the dialect, a link in the paragraph', () => {
    const lines = explainLines('Explained', {
      text: 'A [fuse](./fuse.md) in front.',
      costs: [
        { lead: 'Latency.', note: 'One more *hop*.' },
        { lead: 'Upkeep.', note: 'Someone owns it.' },
      ],
      example: 'Checkout',
    });
    expect(lines.slice(3)).toEqual(['A [fuse](./fuse.md) in front.', '', '- **Latency.** One more \\*hop\\*.', '- **Upkeep.** Someone owns it.', '', '**Example.** Checkout']);
    expect(read(lines).map((r) => r[0])).toEqual(['explain', 'explain-text', 'explain-li-1', 'explain-li-2', 'explain-example']);
    expect(explainLines('E', { text: 't', costs: [], example: 'x' })).toEqual(explainLines('E', { text: 't', example: 'x' }));
  });

  it('writes a [label](path.md) in a cost note as a link, as in the paragraph, and keeps any other bracket as text', () => {
    const lines = explainLines('Explained', {
      text: 'A [fuse](./fuse.md) in front.',
      costs: [
        { lead: 'Upkeep.', note: 'Someone owns the [fuse](./fuse.md), and [Retry](../r.md#why) too.' },
        { lead: 'Notation.', note: 'Write [n], [a](b c) and [](x.md) as text, with `ticks` and *stars* literal.' },
        { lead: '[Lead](./l.md).', note: '[Starts](./s.md) with a link.' },
      ],
      example: 'Checkout',
    });
    expect(lines.slice(5, 8)).toEqual([
      '- **Upkeep.** Someone owns the [fuse](./fuse.md), and [Retry](../r.md#why) too.',
      '- **Notation.** Write \\[n\\], \\[a\\](b c) and \\[\\](x.md) as text, with \\`ticks\\` and \\*stars\\* literal.',
      // A lead is plain text: only a note carries a link.
      '- **\\[Lead\\](./l.md).** [Starts](./s.md) with a link.',
    ]);
    const tree = parseKb(lines.join('\n')).tree;
    expect(linksIn(tree)).toEqual(['./fuse.md', './fuse.md', '../r.md#why', './s.md']);
    expect(read(lines).filter((r) => (r[0] as string).startsWith('explain-li')).map((r) => r[2])).toEqual([
      'Upkeep. Someone owns the fuse, and Retry too.',
      'Notation. Write [n], [a](b c) and [](x.md) as text, with `ticks` and *stars* literal.',
      '[Lead](./l.md). Starts with a link.',
    ]);
  });

  it('guards a paragraph whose text ends in a brace group', () => {
    expect(explainLines('E', { text: 'Use {id}', example: 'b' })[3]).toBe('Use \\{id}');
  });

  it('writes a sketch example as a captioned fence, newlines kept', () => {
    const lines = explainLines('Explained', { text: 'Gate.', example: 'const a = 1;\nconst b = 2;\n', exampleLang: 'typescript', exampleCaption: 'How does it look?' });
    expect(lines.slice(3)).toEqual(['Gate.', '', '```typescript caption="How does it look?"', 'const a = 1;', 'const b = 2;', '```']);
    expect(read(lines).map((r) => r[0])).toEqual(['explain', 'explain-text', 'explain-example']);
  });

  it('writes a sketch with no caption as a bare language, and opens a longer fence around backticks', () => {
    expect(explainLines('E', { text: 't', example: 'x', exampleLang: 'text' }).slice(5)).toEqual(['```text', 'x', '```']);
    expect(explainLines('E', { text: 't', example: 'a ``` b', exampleLang: 'text' }).slice(5)).toEqual(['````text', 'a ``` b', '````']);
  });
});

describe('wildLines', () => {
  it('writes each example with its keyed id, and a link inside the bold when it has one', () => {
    const lines = wildLines('In the wild', [
      { id: 'opossum', name: 'opossum', note: 'Node: <code>errorThresholdPercentage</code> &amp; more.' },
      { id: 'hystrix', name: 'Hystrix', note: 'The JVM one.', href: 'https://github.com/Netflix/Hystrix' },
      { id: 'basic-one', name: '1. First', note: '- dash' },
    ]);
    expect(lines).toEqual([
      '## In the wild',
      '<!--meta block=wild-->',
      '',
      '- **opossum** — Node: `errorThresholdPercentage` & more. {#wild-opossum}',
      '- **[Hystrix](https://github.com/Netflix/Hystrix)** — The JVM one. {#wild-hystrix}',
      '- **1\\. First** — \\- dash {#wild-basic-one}',
    ]);
    expect(read(lines).slice(1)).toEqual([
      ['wild-opossum', '', 'opossum — Node: errorThresholdPercentage & more.'],
      ['wild-hystrix', '', 'Hystrix — The JVM one.'],
      ['wild-basic-one', '', '1. First — - dash'],
    ]);
  });

  it('writes no dash when an example has no note', () => {
    expect(wildLines('W', [{ id: 'x', name: 'X', note: '' }])[3]).toBe('- **X** {#wild-x}');
  });
});

describe('productionLines', () => {
  it('writes a group per non-empty list under its polarity fact, labelled items and bare gates', () => {
    const lines = productionLines('Operating it', [
      { polarity: 'knob', heading: 'Tuning knobs', items: [{ label: 'Threshold', note: 'When it opens (<code>n</code>).' }, { label: 'Window', note: 'Over time.' }] },
      { polarity: 'signal', heading: 'Signals to watch', items: [] },
      { polarity: 'check', heading: 'Readiness checklist', items: [{ text: 'Every call has a timeout' }, { text: 'Operators can force it {now}' }] },
    ]);
    expect(lines).toEqual([
      '## Operating it',
      '<!--meta block=production-->',
      '',
      '### Tuning knobs',
      '<!--meta polarity=knob-->',
      '',
      '- **Threshold** — When it opens (`n`).',
      '- **Window** — Over time.',
      '',
      '### Readiness checklist',
      '<!--meta polarity=check-->',
      '',
      '- Every call has a timeout',
      '- Operators can force it \\{now}',
    ]);
    expect(read(lines).slice(1)).toEqual([
      ['production-knob-1', 'knob', 'Threshold — When it opens (n).'],
      ['production-knob-2', 'knob', 'Window — Over time.'],
      ['production-check-1', 'check', 'Every call has a timeout'],
      ['production-check-2', 'check', 'Operators can force it {now}'],
    ]);
  });
});

describe('examplesLines', () => {
  const groups = [
    {
      polarity: 'good' as const,
      heading: 'Good',
      items: [
        { lead: 'Trip on a rate', note: 'Open after half the calls in a 10 s window fail, as [Retry](../retry.md) backs off.', sketch: { lang: 'typescript', code: 'const b = new Breaker({ rate: 0.5 });\n\nb.call(fn);\n' } },
        { lead: 'Probe while half-open', note: 'Let one call through {first}' },
      ],
    },
    {
      polarity: 'bad' as const,
      heading: 'Bad',
      items: [
        { lead: 'Trip on one error', note: 'A *single* timeout opens it.' },
        { lead: 'Share one breaker', note: 'Every dependency trips together.' },
      ],
    },
  ];

  it('writes a group per polarity, a loose list where a sketch nests, a link in a note, and a tight list elsewhere', () => {
    const lines = examplesLines('Examples', groups);
    expect(lines).toEqual([
      '## Examples',
      '<!--meta block=examples-->',
      '',
      '### Good',
      '<!--meta polarity=good-->',
      '',
      '- **Trip on a rate** — Open after half the calls in a 10 s window fail, as [Retry](../retry.md) backs off.',
      '',
      '  ```typescript',
      '  const b = new Breaker({ rate: 0.5 });',
      '',
      '  b.call(fn);',
      '  ```',
      '',
      '- **Probe while half-open** — Let one call through \\{first}',
      '',
      '### Bad',
      '<!--meta polarity=bad-->',
      '',
      '- **Trip on one error** — A \\*single\\* timeout opens it.',
      '- **Share one breaker** — Every dependency trips together.',
    ]);
    expect(read(lines).map((r) => r.slice(0, 2))).toEqual([
      ['examples', ''],
      ['examples-good-1', 'good'],
      ['examples-sketch-1', ''],
      ['examples-good-2', 'good'],
      ['examples-bad-1', 'bad'],
      ['examples-bad-2', 'bad'],
    ]);
    const parsed = parseKb(lines.join('\n'));
    expect(parsed.problems).toEqual([]);
    expect(examplesProblems(parsed.tree.children.slice(1))).toEqual([]);
  });

  it('reads back through the dump as the items it was written from', () => {
    const doc = parsePage(examplesLines('Examples', groups).join('\n'));
    expect(examplesItems(doc)).toEqual({
      good: [
        { ...groups[0]?.items[0], sketch: { lang: 'typescript', code: 'const b = new Breaker({ rate: 0.5 });\n\nb.call(fn);' } },
        groups[0]?.items[1],
      ],
      bad: groups[1]?.items,
    });
  });

  it('opens a longer fence around backticks, and keeps an empty group under its heading for the shape check to name', () => {
    const lines = examplesLines('E', [{ polarity: 'good', heading: 'G', items: [{ lead: 'L', note: 'n', sketch: { lang: 'text', code: 'a ``` b' } }] }, { polarity: 'bad', heading: 'B', items: [] }]);
    expect(lines.slice(6)).toEqual(['- **L** — n', '', '  ````text', '  a ``` b', '  ````', '', '### B', '<!--meta polarity=bad-->']);
    expect(examplesProblems(parseKb(lines.join('\n')).tree.children.slice(1)).map((p) => p.message)).toContain('bad: holds 0 lists — a group is one list');
  });
});

describe('usecasesLines', () => {
  it('writes one tight list of lead-and-note items, ids by position, and reads back through the dump', () => {
    const items = [
      { lead: 'Payment gateway', note: 'Checkout fails fast while the [card processor](../p.md) is down.' },
      { lead: 'Recommendations', note: 'The page renders without them.' },
      { lead: 'Search', note: 'Queries fall back to a cache {x}' },
    ];
    const lines = usecasesLines(DEFAULT_HEADINGS['usecases'] as string, items);
    expect(lines).toEqual([
      '## Use cases',
      '<!--meta block=usecases-->',
      '',
      '- **Payment gateway** — Checkout fails fast while the [card processor](../p.md) is down.',
      '- **Recommendations** — The page renders without them.',
      '- **Search** — Queries fall back to a cache \\{x}',
    ]);
    expect(read(lines).map((r) => r[0])).toEqual(['usecases', 'usecases-item-1', 'usecases-item-2', 'usecases-item-3']);
    expect(usecasesProblems(parseKb(lines.join('\n')).tree.children.slice(1))).toEqual([]);
    expect(usecasesItems(parsePage(lines.join('\n')))).toEqual(items);
  });

  it('names the default headings a first page gets', () => {
    expect(DEFAULT_HEADINGS).toEqual({ examples: 'Examples', usecases: 'Use cases', good: 'Good', bad: 'Bad' });
  });
});
