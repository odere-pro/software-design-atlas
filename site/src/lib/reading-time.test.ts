/** The reading time: which words count, and the rounding to whole minutes. */
import { describe, expect, it } from 'vitest';

import { readingMinutes, wordCount, WORDS_PER_MINUTE } from './reading-time';

describe('wordCount', () => {
  it('counts prose, lists and table cells, and a link by its words alone', () => {
    expect(wordCount('One two.\n\n- three\n\n| four | five |\n| --- | --- |')).toBe(5);
    expect(wordCount('See [the cache page](../caching/cache-aside.md) now')).toBe(5);
  });

  it('leaves out fences, comments, element ids and markup', () => {
    const body =
      '<!--meta block=sketch-->\n## Sketch {#sketch}\n\n```ts\nconst a = 1;\n```\n\n<b>end</b>';
    expect(wordCount(body)).toBe(2);
    expect(wordCount('- item\n\n  ```sql\n  SELECT 1;\n  ```\n\nafter')).toBe(2);
  });
});

describe('readingMinutes', () => {
  it('rounds to whole minutes and never says none', () => {
    expect(readingMinutes(undefined)).toBe(1);
    expect(readingMinutes('word '.repeat(WORDS_PER_MINUTE * 3))).toBe(3);
  });
});
