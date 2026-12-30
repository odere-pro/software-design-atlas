import { describe, expect, it } from 'vitest';

import { isWide, nameOf } from './body-table';

describe('isWide', () => {
  it('calls a table wide from 5 columns', () => {
    expect(isWide(4)).toBe(false);
    expect(isWide(5)).toBe(true);
  });
});

describe('nameOf', () => {
  it('names a table by its caption', () => {
    expect(nameOf({ caption: 'Contenders', number: 2 }, 'Table')).toBe('Contenders');
  });

  it('names a table with no caption by its number, and the first by the word alone', () => {
    expect(nameOf({ caption: '', number: 1 }, 'Table')).toBe('Table');
    expect(nameOf({ caption: '', number: 3 }, 'Table')).toBe('Table 3');
  });
});
