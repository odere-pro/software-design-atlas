import { describe, expect, it } from 'vitest';

import { bindCounts, countText, drawCounts, drawRowMarks, practicedText } from './counts-bar';
import { fixture } from './dom-fixture';
import { PRACTICED_KEY, READ_KEY, writeFlags } from './store';

const BAR = `
  <div data-count-of="a b c d">
    <label for="bar">Read</label>
    <progress id="bar" value="0" max="4" aria-valuetext="0 / 4 read"></progress>
    <span aria-hidden="true">0 / 4 read</span>
    <p>0 practiced</p>
  </div>`;

describe('countText and practicedText', () => {
  it('writes the read pages before the total', () => {
    expect(countText({ read: 45, practiced: 7, total: 300 })).toBe('45 / 300 read');
    expect(practicedText({ read: 45, practiced: 7, total: 300 })).toBe('7 practiced');
  });
});

describe('drawCounts', () => {
  it('sets the value, the words for a screen reader, the visible words and the detail of a bar', () => {
    const { window, document } = fixture(BAR);
    const view = window as unknown as Window;
    writeFlags(view, READ_KEY, { a: true, b: true });
    writeFlags(view, PRACTICED_KEY, { b: true, c: true });
    drawCounts(view);
    const bar = document.querySelector('progress');
    expect(bar?.getAttribute('value')).toBe('3');
    expect(bar?.getAttribute('max')).toBe('4');
    expect(bar?.getAttribute('aria-valuetext')).toBe('3 / 4 read');
    expect(document.querySelector('span')?.textContent).toBe('3 / 4 read');
    expect(document.querySelector('p')?.textContent).toBe('2 practiced');
  });

  it('writes the count as text in an element with no bar', () => {
    const { window, document } = fixture('<span data-count-of="a b"></span><span>same</span>');
    const view = window as unknown as Window;
    writeFlags(view, READ_KEY, { a: true });
    drawCounts(view);
    expect([...document.querySelectorAll('span')].map((span) => span.textContent)).toEqual([
      '1 / 2 read',
      'same',
    ]);
  });

  it('draws a bar that has no visible words and no detail', () => {
    const { window, document } = fixture(
      '<div data-count-of="a"><progress value="0" max="1"></progress></div>',
    );
    const view = window as unknown as Window;
    writeFlags(view, READ_KEY, { a: true });
    drawCounts(view);
    expect(document.querySelector('progress')?.getAttribute('value')).toBe('1');
  });

  it('leaves a text node alone when the count is the same, so a live region stays silent', () => {
    const { window, document } = fixture('<span data-count-of="a"></span>');
    const view = window as unknown as Window;
    drawCounts(view);
    const text = document.querySelector('span')?.firstChild;
    drawCounts(view);
    expect(document.querySelector('span')?.firstChild).toBe(text);
  });
});

const ROWS = ['a', 'b', 'c']
  .map(
    (slug) =>
      `<li><span data-row-mark="${slug}"><b data-mark="read" hidden>Read</b><b data-mark="practiced" hidden>Practiced</b></span></li>`,
  )
  .join('');
const shownIn = (document: Document): string[] =>
  [...document.querySelectorAll('[data-row-mark]')].map((row) =>
    [...row.querySelectorAll<HTMLElement>('[data-mark]')]
      .filter((sign) => !sign.hidden)
      .map((sign) => sign.textContent)
      .join('+'),
  );

describe('drawRowMarks', () => {
  it('shows the one sign of a row that fits its page, and hides it again', () => {
    const { window, document } = fixture(`<ul>${ROWS}</ul>`);
    const view = window as unknown as Window;
    writeFlags(view, READ_KEY, { a: true, b: true });
    writeFlags(view, PRACTICED_KEY, { b: true });
    drawRowMarks(view);
    expect(shownIn(document)).toEqual(['Read', 'Practiced', '']);
    writeFlags(view, READ_KEY, {});
    drawRowMarks(view);
    expect(shownIn(document)).toEqual(['', 'Practiced', '']);
  });
});

describe('bindCounts', () => {
  it('draws the sign of each row with the counts', () => {
    const { window, document } = fixture(`<ul>${ROWS}</ul>`);
    const view = window as unknown as Window & typeof globalThis;
    writeFlags(view, READ_KEY, { c: true });
    bindCounts(view);
    expect(shownIn(document)).toEqual(['', '', 'Read']);
  });

  it('draws each count, and draws it again when another tab changes the marks', () => {
    const { window, document } = fixture(BAR);
    const view = window as unknown as Window & typeof globalThis;
    bindCounts(view);
    expect(document.querySelector('span')?.textContent).toBe('0 / 4 read');
    writeFlags(view, READ_KEY, { d: true });
    view.dispatchEvent(new view.Event('storage'));
    expect(document.querySelector('span')?.textContent).toBe('1 / 4 read');
    expect(document.querySelector('progress')?.getAttribute('value')).toBe('1');
  });
});
