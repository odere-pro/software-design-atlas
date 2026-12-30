import { describe, expect, it } from 'vitest';

import { iconOf, toneOf } from './tones';

describe('toneOf', () => {
  it('gives a tone to a good and to a bad group', () => {
    expect(toneOf('polarity', 'good')).toBe('good');
    expect(toneOf('polarity', 'bad')).toBe('bad');
  });

  it('gives no tone to another group', () => {
    expect(toneOf('polarity', 'when')).toBeUndefined();
    expect(toneOf('polarity', 'toString')).toBeUndefined();
    expect(toneOf('kind', 'good')).toBeUndefined();
  });
});

describe('iconOf', () => {
  it('gives the check to good and the error sign to bad', () => {
    expect(iconOf('good')).toBe('check');
    expect(iconOf('bad')).toBe('error');
  });
});
