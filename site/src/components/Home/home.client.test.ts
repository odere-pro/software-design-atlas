import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fixture } from '../../lib/dom-fixture';
import { READ_KEY, writeFlags, writeLast } from '../../lib/store';
import { bindHome } from './home.client';

const { openSearch } = vi.hoisted(() => ({ openSearch: vi.fn() }));
vi.mock('@odere-pro/ui-components-kit-core', () => ({ searchWindow: { openSearch } }));

const HOME = `
  <div data-ui-search-dialog></div>
  <button data-open-search></button>
  <section data-continue hidden>
    <p data-last hidden>Last page: <a href="/atlas/">Home</a></p>
    <ul>
      <li hidden data-tour="a b"><span data-tally="a b"></span></li>
      <li hidden data-tour="c d"><span data-tally="c d"></span></li>
    </ul>
  </section>`;

function open(body = HOME) {
  const { window, document } = fixture(body);
  const view = window as unknown as Window & typeof globalThis;
  const hidden = (selector: string): boolean[] =>
    [...document.querySelectorAll<HTMLElement>(selector)].map((element) => element.hidden === true);
  return { view, document, hidden };
}

beforeEach(() => vi.clearAllMocks());

describe('bindHome', () => {
  it('opens the search window from the button', () => {
    const { view, document } = open();
    bindHome(view);
    document.querySelector<HTMLElement>('[data-open-search]')?.click();
    expect(openSearch).toHaveBeenCalledExactlyOnceWith(
      document.querySelector('[data-ui-search-dialog]'),
    );
  });

  it('keeps Continue hidden for a reader with no marks', () => {
    const { view, hidden } = open();
    bindHome(view);
    expect(hidden('[data-continue], [data-last], [data-tour]')).toEqual([true, true, true, true]);
  });

  it('links the last page under the base of the site', () => {
    const { view, document, hidden } = open();
    writeLast(view, { route: '/themes/caching.html', title: 'Caching' });
    bindHome(view);
    expect(hidden('[data-continue], [data-last]')).toEqual([false, false]);
    const link = document.querySelector('a');
    expect([link?.getAttribute('href'), link?.textContent]).toEqual([
      '/atlas/themes/caching.html',
      'Caching',
    ]);
  });

  it('shows a tour that is started and not complete, and follows another tab', () => {
    const { view, document, hidden } = open();
    writeFlags(view, READ_KEY, { a: true });
    bindHome(view);
    expect(hidden('[data-continue], [data-tour]')).toEqual([false, false, true]);
    expect(document.querySelector('[data-tally]')?.textContent).toBe('1 read, 0 practiced of 2');
    writeFlags(view, READ_KEY, { a: true, b: true });
    view.dispatchEvent(new view.Event('storage'));
    expect(hidden('[data-continue], [data-tour]')).toEqual([true, true, true]);
  });

  it('does nothing on a page without its parts', () => {
    const { view, document } = open('<button data-open-search></button>');
    bindHome(view);
    document.querySelector('button')?.click();
    expect(openSearch).not.toHaveBeenCalled();
    const bare = open('<section data-continue></section>');
    bindHome(bare.view);
    expect(bare.hidden('[data-continue]')).toEqual([true]);
  });
});
