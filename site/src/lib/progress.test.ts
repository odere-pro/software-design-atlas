/**
 * How far a reader is: a practiced page counts as read, each page counts once,
 * and a line that already says its count is left alone.
 */
import { describe, expect, it } from 'vitest';

import { fixture } from './dom-fixture';
import { drawTally, marksIn, tally } from './progress';
import { PRACTICED_KEY, READ_KEY, writeFlags } from './store';

describe('marksIn and tally', () => {
  it('takes the stronger mark, and counts each page once', () => {
    const w = fixture('').window as unknown as Window;
    writeFlags(w, READ_KEY, { a: true, b: true });
    writeFlags(w, PRACTICED_KEY, { b: true, c: true });
    const markOf = marksIn(w);
    expect(['a', 'b', 'c', 'd', 'constructor'].map(markOf)).toEqual([
      'read',
      'practiced',
      'practiced',
      null,
      null,
    ]);
    expect(tally(['a', 'b', 'c', 'd', 'a'], markOf)).toEqual({ read: 3, practiced: 2, total: 4 });
  });
});

describe('drawTally', () => {
  const line = (): Element =>
    fixture('<p id="x"></p>').document.getElementById('x') as unknown as Element;

  it('writes the words and a bar hidden from a screen reader', () => {
    const p = line();
    drawTally(p, { read: 3, practiced: 1, total: 8 });
    expect(p.textContent).toBe('3 read, 1 practiced of 8');
    const bar = p.querySelector('progress');
    expect(bar?.getAttribute('aria-hidden')).toBe('true');
    expect([bar?.getAttribute('value'), bar?.getAttribute('max')]).toEqual(['3', '8']);
  });

  it('leaves a line that already says it untouched, and draws no bar for an empty list', () => {
    const p = line();
    drawTally(p, { read: 1, practiced: 0, total: 2 });
    const bar = p.querySelector('progress');
    drawTally(p, { read: 1, practiced: 0, total: 2 });
    expect(p.querySelector('progress')).toBe(bar);
    drawTally(p, { read: 0, practiced: 0, total: 0 });
    expect(p.querySelector('progress')).toBeNull();
  });
});
