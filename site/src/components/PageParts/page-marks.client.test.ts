import { afterEach, describe, expect, it, vi } from 'vitest';

import { fixture } from '../../lib/dom-fixture';
import {
  FAVOURITES_KEY,
  PRACTICED_KEY,
  READ_KEY,
  readFlags,
  readLast,
  setFlag,
} from '../../lib/store';
import { bindPageMarks } from './page-marks.client';

const page = (authored = false): string => `
  <div data-page-marks="circuit-breaker" data-route="/a/circuit-breaker.html" data-title="Circuit Breaker">
    <button data-value="favourite" data-authored="${String(authored)}" aria-pressed="false"></button>
    <button data-value="practiced" aria-pressed="false"></button>
    <p data-tally="circuit-breaker retry"></p>
  </div>
  <section data-read-end></section>`;

function open(body: string) {
  const { window, document } = fixture(body);
  const view = window as unknown as Window & typeof globalThis;
  const seen: { report: (visible: boolean) => void; disconnect: ReturnType<typeof vi.fn> }[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      disconnect = vi.fn();
      observe = vi.fn();
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        seen.push({
          report: (isIntersecting) => callback([{ isIntersecting }]),
          disconnect: this.disconnect,
        });
      }
    },
  );
  const button = (value: string): HTMLButtonElement => {
    const found = document.querySelector<HTMLButtonElement>(`[data-value='${value}']`);
    if (found === null) throw new Error(`no ${value} button`);
    return found;
  };
  const pressed = (value: string) => button(value).getAttribute('aria-pressed');
  const tally = () => document.querySelector('[data-tally]')?.textContent;
  return { view, document, seen, button, pressed, tally };
}

afterEach(() => vi.unstubAllGlobals());

describe('bindPageMarks', () => {
  it('sets and clears each mark, and keeps it in the store', () => {
    const { view, button, pressed, tally } = open(page());
    bindPageMarks(view);
    expect([pressed('favourite'), pressed('practiced'), tally()]).toEqual([
      'false',
      'false',
      '0 read, 0 practiced of 2',
    ]);
    button('favourite').click();
    button('practiced').click();
    expect([pressed('favourite'), pressed('practiced'), tally()]).toEqual([
      'true',
      'true',
      '1 read, 1 practiced of 2',
    ]);
    expect(readFlags(view, FAVOURITES_KEY)).toEqual({ 'circuit-breaker': true });
    button('favourite').click();
    button('practiced').click();
    expect([pressed('favourite'), pressed('practiced')]).toEqual(['false', 'false']);
    expect(readFlags(view, PRACTICED_KEY)).toEqual({});
  });

  it('starts from the pick of the editors, which the reader can turn off', () => {
    const { view, button, pressed } = open(page(true));
    bindPageMarks(view);
    expect(pressed('favourite')).toBe('true');
    button('favourite').click();
    expect(pressed('favourite')).toBe('false');
    expect(readFlags(view, FAVOURITES_KEY)).toEqual({ 'circuit-breaker': false });
  });

  it('follows a mark that another tab sets', () => {
    const { view, pressed } = open(page());
    bindPageMarks(view);
    setFlag(view, PRACTICED_KEY, 'circuit-breaker', true);
    view.dispatchEvent(new view.Event('storage'));
    expect(pressed('practiced')).toBe('true');
  });

  it('marks the page as read when its end comes into view, one time', () => {
    const { view, seen, tally } = open(page());
    bindPageMarks(view);
    seen[0]?.report(false);
    expect(readFlags(view, READ_KEY)).toEqual({});
    seen[0]?.report(true);
    expect(readFlags(view, READ_KEY)).toEqual({ 'circuit-breaker': true });
    expect(seen[0]?.disconnect).toHaveBeenCalledTimes(1);
    expect(tally()).toBe('1 read, 0 practiced of 2');
  });

  it('remembers the page as the last one', () => {
    const { view } = open(page());
    bindPageMarks(view);
    expect(readLast(view)).toEqual({ route: '/a/circuit-breaker.html', title: 'Circuit Breaker' });
  });

  it('does nothing on a page with no marks', () => {
    const { view, seen } = open('<section data-read-end></section>');
    bindPageMarks(view);
    expect(seen).toEqual([]);
    expect(readLast(view)).toBeNull();
  });

  it('works with the marks alone', () => {
    const { view, seen } = open('<div data-page-marks="x"></div>');
    bindPageMarks(view);
    expect(seen).toEqual([]);
  });
});
