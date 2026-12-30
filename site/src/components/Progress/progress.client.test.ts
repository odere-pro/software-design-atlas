import { describe, expect, it } from 'vitest';

import { fixture } from '../../lib/dom-fixture';
import { READ_KEY, writeFlags, writeLast } from '../../lib/store';
import { bindProgress } from './progress.client';

const PAGE = `
  <div data-progress>
    <p data-last hidden>Continue with <a href="/atlas/">Home</a></p>
    <p data-no-tours>None</p>
    <ul>
      <li hidden data-tour="a b"><span data-tally="a b"></span></li>
      <li hidden data-tour="c d"><span data-tally="c d"></span></li>
    </ul>
  </div>`;

function open(body = PAGE) {
  const { window, document } = fixture(body);
  const view = window as unknown as Window & typeof globalThis;
  const hidden = (selector: string): boolean[] =>
    [...document.querySelectorAll<HTMLElement>(selector)].map((element) => element.hidden === true);
  return { view, document, hidden };
}

describe('bindProgress', () => {
  it('shows no last page and no tour to a reader with no marks', () => {
    const { view, hidden } = open();
    bindProgress(view);
    expect(hidden('[data-last], [data-no-tours], [data-tour]')).toEqual([true, false, true, true]);
  });

  it('links the last page under the base of the site', () => {
    const { view, document, hidden } = open();
    writeLast(view, { route: '/themes/caching.html', title: 'Caching' });
    bindProgress(view);
    expect(hidden('[data-last]')).toEqual([false]);
    const link = document.querySelector('a');
    expect([link?.getAttribute('href'), link?.textContent]).toEqual([
      '/atlas/themes/caching.html',
      'Caching',
    ]);
  });

  it('shows each started tour, also a complete one, and follows another tab', () => {
    const { view, document, hidden } = open();
    writeFlags(view, READ_KEY, { a: true });
    bindProgress(view);
    expect(hidden('[data-no-tours], [data-tour]')).toEqual([true, false, true]);
    expect(document.querySelector('[data-tally]')?.textContent).toBe('1 read, 0 practiced of 2');
    writeFlags(view, READ_KEY, { a: true, b: true, c: true });
    view.dispatchEvent(new view.Event('storage'));
    expect(hidden('[data-tour]')).toEqual([false, false]);
  });

  it('does nothing on a page without its parts', () => {
    expect(() => bindProgress(open('<p></p>').view)).not.toThrow();
    const bare = open('<div data-progress></div>');
    expect(() => bindProgress(bare.view)).not.toThrow();
  });
});
