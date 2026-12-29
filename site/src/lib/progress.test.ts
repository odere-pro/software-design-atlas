import { describe, expect, it } from 'vitest';

import { fixture } from './dom-fixture';
import { bindTallies, drawTallies, marksIn, tally, tallyText } from './progress';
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

describe('drawTallies', () => {
  it('writes the count of each line from the marks in the store', () => {
    const { window, document } = fixture(
      '<p data-tally="a b c"></p><p data-tally=""></p><p id="other">same</p>',
    );
    const w = window as unknown as Window;
    writeFlags(w, READ_KEY, { a: true });
    writeFlags(w, PRACTICED_KEY, { b: true });
    drawTallies(w);
    expect([...document.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      '2 read, 1 practiced of 3',
      '0 read, 0 practiced of 0',
      'same',
    ]);
  });

  it('leaves the text node alone when the count is the same, so a live region stays silent', () => {
    const { window, document } = fixture('<p data-tally="a"></p>');
    const w = window as unknown as Window;
    drawTallies(w);
    const text = document.querySelector('p')?.firstChild;
    drawTallies(w);
    expect(document.querySelector('p')?.firstChild).toBe(text);
    expect(text?.textContent).toBe(tallyText({ read: 0, practiced: 0, total: 1 }));
  });
});

describe('bindTallies', () => {
  it('writes each count and mark, and writes them again when another tab changes the store', () => {
    const { window, document } = fixture(
      '<p data-tally="a b"></p><span data-mark-of="a"></span><span data-mark-of="b"></span><span data-mark-of></span>',
    );
    const w = window as unknown as Window & typeof globalThis;
    const said = () => [...document.querySelectorAll('p, span')].map((e) => e.textContent);
    writeFlags(w, READ_KEY, { a: true });
    bindTallies(w);
    expect(said()).toEqual(['1 read, 0 practiced of 2', 'Read', '', '']);
    writeFlags(w, READ_KEY, {});
    writeFlags(w, PRACTICED_KEY, { b: true });
    w.dispatchEvent(new w.Event('storage'));
    expect(said()).toEqual(['1 read, 1 practiced of 2', '', 'Practiced', '']);
  });
});
