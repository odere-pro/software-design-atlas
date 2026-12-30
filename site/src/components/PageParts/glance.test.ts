import { describe, expect, it } from 'vitest';

import type { Block, BodyNode, Item } from '../../../../tools/src/lib/kb-record';
import { glanceOf } from './glance';

const item = (lead: string | null, text: string): Item => ({
  id: null,
  fp: null,
  text,
  md: text,
  lead,
  checked: null,
  content: [],
});

const group = (value: string, heading: string, items: readonly Item[]): BodyNode => ({
  type: 'group',
  fact: 'polarity',
  value,
  heading: { id: null, fp: null, text: heading, md: heading },
  content: [{ type: 'list', id: null, fp: null, ordered: false, start: null, items }],
});

const block = (id: string, title: string, content: readonly BodyNode[]): Block => ({
  id,
  name: id,
  heading: { text: title, md: title },
  generated: null,
  content,
});

const USAGE = block('usage', 'When to use it', [
  group('when', 'Reach for it when', [
    item('You call a remote service', 'You call a remote service that can fail.'),
    item('Calls to it hold a resource', 'Calls to it hold a resource the rest shares.'),
  ]),
  group('avoid', 'Avoid when', [item('The call is local', 'The call is local, in-process.')]),
  { type: 'paragraph', id: 'usage-p-1', fp: null, text: 'Without it.', md: 'Without it.' },
]);

describe('glanceOf', () => {
  it('gives the short name of each case to use and to avoid, with the block to link to', () => {
    expect(glanceOf([block('description', 'What it is', []), USAGE])).toEqual({
      block: 'usage',
      title: 'When to use it',
      when: {
        label: 'Reach for it when',
        points: ['You call a remote service', 'Calls to it hold a resource'],
      },
      avoid: { label: 'Avoid when', points: ['The call is local'] },
    });
  });

  it('uses the full text of a case that has no short name', () => {
    const glance = glanceOf([
      block('usage', 'When to use it', [
        group('when', 'Reach for it when', [item(null, 'The whole sentence.')]),
        group('avoid', 'Avoid when', [item('Short', 'Short and more.')]),
      ]),
    ]);
    expect(glance?.when.points).toEqual(['The whole sentence.']);
  });

  it('reads only the lists of a group that also has a paragraph', () => {
    const when: BodyNode = {
      type: 'group',
      fact: 'polarity',
      value: 'when',
      heading: { id: null, fp: null, text: 'Reach for it when', md: 'Reach for it when' },
      content: [
        { type: 'paragraph', id: null, fp: null, text: 'A note.', md: 'A note.' },
        { type: 'list', id: null, fp: null, ordered: false, start: null, items: [item('A', 'A.')] },
      ],
    };
    const glance = glanceOf([
      block('usage', 'When to use it', [when, group('avoid', 'Avoid when', [item('B', 'B.')])]),
    ]);
    expect(glance?.when.points).toEqual(['A']);
  });

  it('gives nothing for a page with no such pair of groups', () => {
    expect(glanceOf([block('description', 'What it is', [])])).toBeNull();
    expect(
      glanceOf([
        block('usage', 'When to use it', [group('when', 'Reach for it when', [item('A', 'A.')])]),
      ]),
    ).toBeNull();
    expect(
      glanceOf([
        block('usage', 'When to use it', [group('avoid', 'Avoid when', [item('A', 'A.')])]),
      ]),
    ).toBeNull();
    expect(
      glanceOf([
        block('examples', 'Examples', [group('good', 'Good', []), group('bad', 'Bad', [])]),
      ]),
    ).toBeNull();
  });

  it('gives nothing when a group has no case', () => {
    expect(
      glanceOf([
        block('usage', 'When to use it', [
          group('when', 'Reach for it when', []),
          group('avoid', 'Avoid when', [item('A', 'A.')]),
        ]),
      ]),
    ).toBeNull();
  });
});
