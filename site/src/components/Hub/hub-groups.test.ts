import { describe, expect, it } from 'vitest';

import { groupByTopic, type Entry } from './hub-groups';

const entry = (id: string, topic?: string): Entry => ({
  id,
  route: `/${id}.html`,
  title: id,
  description: 'd',
  status: 'stable',
  ...(topic === undefined ? {} : { topic }),
});
const shape = (entries: Entry[]) =>
  groupByTopic(entries).map((group) => [group.topic, group.entries.map(({ id }) => id)]);

describe('groupByTopic', () => {
  it('keeps the order of the pages, and puts a topic of one page with the rest', () => {
    expect(
      shape([entry('a', 'Caching'), entry('b', 'Routing'), entry('c', 'Caching'), entry('d')]),
    ).toEqual([
      ['Caching', ['a', 'c']],
      [null, ['b', 'd']],
    ]);
  });

  it('gives no group for no page', () => {
    expect(shape([])).toEqual([]);
  });
});
