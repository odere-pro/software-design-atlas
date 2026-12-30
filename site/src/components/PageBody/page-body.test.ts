import { describe, expect, it } from 'vitest';

import type { Block, BodyNode, Item } from '../../../../tools/src/lib/kb-record';
import { pageBody } from './page-body';

const inline = (md: string) => ({ text: md, md });
const paragraph = (md: string, id: string | null = null): BodyNode & { type: 'paragraph' } => ({
  type: 'paragraph',
  id,
  fp: null,
  text: md,
  md,
});
const item = (md: string, over: Partial<Item> = {}): Item => ({
  id: null,
  fp: null,
  text: md,
  md,
  lead: null,
  checked: null,
  content: [],
  ...over,
});
const list = (items: Item[], over: Partial<BodyNode & { type: 'list' }> = {}) => ({
  type: 'list' as const,
  id: null,
  fp: null,
  ordered: false,
  start: null,
  items,
  ...over,
});
const code = (text: string, lang: string | null = 'ts') => ({
  type: 'code' as const,
  id: null,
  fp: null,
  lang,
  code: text,
});
const written = (...intro: BodyNode[]) => pageBody({ intro, blocks: [] });

describe('pageBody', () => {
  it('writes each block as a section with its id, after the opening', () => {
    const block: Block = {
      id: 'usage',
      name: 'usage',
      heading: inline('When to use *it*'),
      generated: null,
      content: [paragraph('Use it.', 'usage-1')],
    };
    expect(pageBody({ intro: [paragraph('Opening.')], blocks: [block] }).text).toBe(
      'Opening.\n\n## When to use *it* {#usage}\n\nUse it. {#usage-1}',
    );
  });

  it('writes a heading at its depth and a group as a third-level heading', () => {
    const body = written(
      { type: 'heading', id: 'h', fp: null, depth: 4, text: 'Deep', md: 'Deep' },
      {
        type: 'group',
        fact: 'polarity' as never,
        value: 'pro',
        heading: { id: null, fp: null, text: 'Gains', md: 'Gains' },
        content: [paragraph('One.')],
      },
    );
    expect(body.text).toBe('#### Deep {#h}\n\n### Gains\n\nOne.');
  });

  it('writes a good and a bad group as a note, and keeps its word aside in page order', () => {
    const group = (value: string, word: string, id: string | null = null): BodyNode => ({
      type: 'group',
      fact: 'polarity' as never,
      value,
      heading: { id, fp: null, text: word, md: word },
      content: [paragraph('One.'), code('x')],
    });
    const body = written(group('good', 'Good'), group('bad', 'Bad'), group('good', 'Held', 'g-1'));
    const note = (word: string): string =>
      `> [!NOTE]\n>\n> ### ${word}\n>\n> One.\n>\n> \`\`\`text\n> x\n> \`\`\``;
    expect(body.text).toBe(
      `${note('Good')}\n\n${note('Bad')}\n\n### Held {#g-1}\n\nOne.\n\n\`\`\`text\nx\n\`\`\``,
    );
    expect(body.tones).toEqual([
      { label: 'Good', tone: 'good' },
      { label: 'Bad', tone: 'bad' },
    ]);
    expect(body.fences).toHaveLength(3);
  });

  it('numbers an ordered list from its start and marks a task', () => {
    expect(
      written(list([item('three', { id: 'i-3' }), item('four')], { ordered: true, start: 3 })).text,
    ).toBe('3. three {#i-3}\n4. four');
    expect(written(list([item('a', { checked: true }), item('b', { checked: false })])).text).toBe(
      '- [x] a\n- [ ] b',
    );
    expect(written(list([item('one')], { ordered: true })).text).toBe('1. one');
  });

  it('indents the content of an item under its marker, a plain list with no blank line', () => {
    const body = written(
      list([
        item('one', { content: [list([item('deep')])] }),
        item('two', { content: [paragraph('More.')] }),
        item('', { content: [paragraph('Only this.')] }),
      ]),
    );
    expect(body.text).toBe('- one\n  - deep\n- two\n\n  More.\n- Only this.');
  });

  it('puts the id of a list, a table and a quote in an anchor before it', () => {
    const body = written(
      list([item('a')], { id: 'l' }),
      {
        type: 'table',
        id: 't',
        fp: null,
        align: ['left', 'right', 'center', null],
        header: ['A', 'B', 'C', 'D'].map(inline),
        rows: [{ id: 'r', fp: null, cells: ['1', '2', '3', '4'].map(inline) }],
      },
      { type: 'quote', id: 'q', fp: null, content: [paragraph('Said.'), paragraph('Twice.')] },
    );
    expect(body.text).toBe(
      [
        '<a id="l"></a>\n\n- a',
        '<a id="t"></a>\n\n| A | B | C | D |\n| :-- | --: | :-: | --- |\n| <a id="r"></a>1 | 2 | 3 | 4 |',
        '<a id="q"></a>\n\n> Said.\n>\n> Twice.',
      ].join('\n\n'),
    );
  });

  it('keeps the facts of every fence aside, in page order, and names none in the text', () => {
    const body = written(
      {
        type: 'figure',
        id: 'fig',
        fp: null,
        lang: 'mermaid',
        caption: inline('What moves?'),
        wide: true,
        code: 'flowchart LR',
      },
      {
        type: 'sketch',
        id: 'sketch-1',
        fp: null,
        form: 'code',
        lang: 'python',
        summary: inline('The gate'),
        caption: null,
        wide: false,
        code: 'pass',
        content: [],
      },
      code('', null),
    );
    expect(body.text).toBe('```text\nflowchart LR\n```\n\n```text\npass\n```\n\n```text\n \n```');
    expect(body.fences).toEqual([
      {
        id: 'fig',
        lang: 'mermaid',
        code: 'flowchart LR',
        summary: '',
        caption: 'What moves?',
        wide: true,
      },
      {
        id: 'sketch-1',
        lang: 'python',
        code: 'pass',
        summary: 'The gate',
        caption: '',
        wide: false,
      },
      { id: null, lang: '', code: '', summary: '', caption: '', wide: false },
    ]);
  });

  it('reads a figure or a sketch with no language and no code as empty text', () => {
    const bare = { id: null, fp: null, lang: null, caption: null, wide: false };
    const body = written(
      { ...bare, type: 'figure', code: 'x' },
      { ...bare, type: 'sketch', form: 'code', summary: null, code: null, content: [] },
    );
    expect(body.fences.map(({ lang, code: text }) => [lang, text])).toEqual([
      ['', 'x'],
      ['', ''],
    ]);
  });

  it('closes a fence with more ticks than its code holds', () => {
    expect(written(code('a\n````\nb')).text).toBe('`````text\na\n````\nb\n`````');
  });

  it('writes a sketch in prose as a quote with its summary first', () => {
    const sketch = {
      type: 'sketch' as const,
      id: 's',
      fp: null,
      form: 'prose' as const,
      lang: null,
      summary: inline('In short'),
      caption: null,
      wide: false,
      code: null,
      content: [paragraph('Then this.')],
    };
    expect(written(sketch).text).toBe('<a id="s"></a>\n\n> In short\n>\n> Then this.');
    expect(written({ ...sketch, id: null, summary: null }).text).toBe('> Then this.');
  });

  it('passes HTML through', () => {
    expect(written({ type: 'html', md: '<br>' }).text).toBe('<br>');
  });
});
