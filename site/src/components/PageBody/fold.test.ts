import { describe, expect, it } from 'vitest';

import { FOLD_FROM, foldLabel, isLong, linesOf } from './fold';

const code = (lines: number): string => Array.from({ length: lines }, () => 'x').join('\n');

describe('linesOf', () => {
  it('counts the lines of a code block, and none for an empty one', () => {
    expect(linesOf('')).toBe(0);
    expect(linesOf('a')).toBe(1);
    expect(linesOf('a\nb\n')).toBe(3);
  });
});

describe('isLong', () => {
  it('calls a code block long from 31 lines', () => {
    expect(isLong(code(FOLD_FROM - 1))).toBe(false);
    expect(isLong(code(FOLD_FROM))).toBe(true);
  });
});

describe('foldLabel', () => {
  it('says how many lines the fold holds, and the language when it has a name', () => {
    expect(foldLabel(code(38), 'TypeScript')).toBe('Show the code: 38 lines of TypeScript');
    expect(foldLabel(code(40), undefined)).toBe('Show the code: 40 lines');
  });
});
