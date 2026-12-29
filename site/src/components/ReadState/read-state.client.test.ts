/**
 * Read: the end of the page and the time open mark it, the toggle corrects it,
 * and every list that names a read page shows the mark.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixture, type Fixture } from '../../lib/dom-fixture';
import { PRACTICED_KEY, READ_KEY, readFlags, readLast } from '../../lib/store';
import { DWELL, init, routeHere } from './read-state.client';

const PAGE = `
  <script data-kb="bundle" src="../../kb.js"></script>
  <a id="nav" data-kb-nav-page="cdn">CDN</a>
  <a id="hub" href="caching.html">Caching</a>
  <h1>Alpha</h1>
  <button data-kb-read="alpha" aria-pressed="false"></button>
  <h3 id="tour-cdn"><a id="stage" href="../caching/cdn.html">CDN</a></h3>
  <li id="row" data-kb-facet-keys=""><button data-kb-practiced="cdn"></button></li>
  <li id="area" data-kb-facet-keys=""></li>
  <nav data-kb-read-end></nav>
`;

/** A page whose foot the test moves on and off the screen. */
function open(body = PAGE): { f: Fixture; view: Window; foot: (on: boolean) => void } {
  const f = fixture(body);
  f.window.happyDOM.setURL('https://kb.test/atlas/patterns/caching/alpha.html');
  let report: (entries: { isIntersecting: boolean }[]) => void = () => undefined;
  Object.assign(f.window, {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    IntersectionObserver: class {
      constructor(cb: typeof report) {
        report = cb;
      }
      observe(): void {}
    },
  });
  init(f.document);
  return {
    f,
    view: f.window as unknown as Window,
    foot: (on) => report([{ isIntersecting: on }]),
  };
}
const pressed = (f: Fixture): string | null | undefined =>
  f.document.querySelector('[data-kb-read]')?.getAttribute('aria-pressed');
const mark = (f: Fixture, id: string): string | null | undefined =>
  f.document.getElementById(id)?.getAttribute('data-kb-mark');
const press = (f: Fixture): void => {
  f.document
    .querySelector('[data-kb-read]')
    ?.dispatchEvent(new f.window.MouseEvent('click', { bubbles: true }) as unknown as Event);
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('marking a page read', () => {
  it('marks it when its foot is on screen once the page has been open long enough', () => {
    const { f, foot } = open();
    let heard = 0;
    f.document.addEventListener('kb-read-change', () => {
      heard += 1;
    });
    vi.advanceTimersByTime(DWELL + 1);
    expect(pressed(f)).toBe('false');
    foot(true);
    vi.advanceTimersByTime(1);
    expect(pressed(f)).toBe('true');
    expect(heard).toBe(1);
  });

  it('does not count a jump to the bottom and away, but waits out the time for one who stays', () => {
    const { f, foot } = open();
    foot(true);
    vi.advanceTimersByTime(DWELL / 2);
    foot(false);
    vi.advanceTimersByTime(DWELL);
    expect(pressed(f)).toBe('false');

    const g = open();
    g.foot(true);
    vi.advanceTimersByTime(DWELL - 1);
    expect(pressed(g.f)).toBe('false');
    vi.advanceTimersByTime(1);
    expect(pressed(g.f)).toBe('true');
  });

  it('lets the reader press it either way, and does not mark it again after', () => {
    const { f, view, foot } = open();
    press(f);
    expect(readFlags(view, READ_KEY)).toEqual({ alpha: true });
    press(f);
    expect(readFlags(view, READ_KEY)).toEqual({});
    vi.advanceTimersByTime(DWELL);
    foot(true);
    vi.advanceTimersByTime(1);
    expect(pressed(f)).toBe('false');
  });

  it('remembers the page as the last one opened, by its route from the site root', () => {
    const { view } = open();
    expect(readLast(view)).toEqual({ route: '/patterns/caching/alpha.html', title: 'Alpha' });
  });
});

describe('the marks on the lists', () => {
  it('shows read and practiced on the sidebar, a tour stage and a hub row, and on no hub link', () => {
    const { f } = open();
    expect(['nav', 'stage', 'row'].map((id) => mark(f, id))).toEqual([null, null, null]);
    f.window.localStorage.setItem(READ_KEY, JSON.stringify({ cdn: true, caching: true }));
    f.window.dispatchEvent(new f.window.StorageEvent('storage', { key: 'other' }));
    expect(mark(f, 'nav')).toBeNull();
    f.window.dispatchEvent(new f.window.StorageEvent('storage', { key: READ_KEY }));
    expect(['nav', 'stage', 'row'].map((id) => mark(f, id))).toEqual(['read', 'read', 'read']);
    expect(['hub', 'area'].map((id) => mark(f, id))).toEqual([null, null]);
    f.window.localStorage.setItem(PRACTICED_KEY, JSON.stringify({ cdn: true }));
    f.document.dispatchEvent(new f.window.CustomEvent('kb-practiced-change') as unknown as Event);
    expect(mark(f, 'nav')).toBe('practiced');
  });

  it('works on a page with no toggle, which it does not remember', () => {
    const { f, view } = open('<a id="nav" data-kb-nav-page="cdn">CDN</a>');
    expect(readLast(view)).toBeNull();
    expect(f.document.documentElement.hasAttribute('data-kb-read-ready')).toBe(true);
  });

  it('leaves the toggle to the reader where nothing can watch the page’s foot', () => {
    const f = fixture('<button data-kb-read="alpha" aria-pressed="false"></button>');
    init(f.document);
    press(f);
    expect(pressed(f)).toBe('true');
  });
});

it('reads the route off the end of the path, as deep as the bundle’s address climbs', () => {
  const at = (src: string): Document =>
    fixture(`<script data-kb="bundle" src="${src}"></script>`).document;
  expect(routeHere(at('kb.js'), '/Users/x/dist/index.html')).toBe('/index.html');
  expect(routeHere(at('../kb.js'), '/atlas/themes/caching.html')).toBe('/themes/caching.html');
});
