import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fixture } from '../../lib/dom-fixture';
import {
  FAVOURITES_KEY,
  PRACTICED_KEY,
  READ_KEY,
  readFlags,
  type Flags,
  writeFlags,
} from '../../lib/store';
import { bindMarks, EXPORT_FILE } from './marks.client';

const LISTS = ['favourites', 'practiced', 'read', 'suggested', 'gone'];
const MARKUP = `
  <div data-marks="/atlas/search-index.json">
    <button data-marks-export></button>
    <input type="file">
    <p data-marks-message></p>
    ${LISTS.map((name) => `<section id="${name}"${name === 'gone' ? ' hidden' : ''}><ul data-marks-list="${name}" data-empty="No ${name}."></ul></section>`).join('')}
    <template data-marks-row><li><a href="/atlas/">Page</a> <span></span></li></template>
    <template data-marks-gone><li><span></span> <button data-marks-remove>Remove</button></li></template>
  </div>
  <div id="clear-marks"></div>`;

const page = (route: string, title: string, shelf: string, over: object = {}) => ({
  route,
  title,
  kind: 'patterns',
  categories: [shelf],
  ...over,
});
const PAGES = [
  page('/patterns/bulkhead.html', 'Bulkhead', 'Patterns'),
  page('/designs/bitly.html', 'Bitly', 'Case Studies'),
  page('/patterns/circuit-breaker.html', 'Circuit Breaker', 'Patterns', { favourite: true }),
  page('/map/stack.html', 'Stack', 'Stack', { kind: 'map' }),
];

async function open(
  flags: Record<string, Flags> = {},
  get = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ pages: PAGES }) }),
  body = MARKUP,
) {
  const { window, document } = fixture(body);
  const view = window as unknown as Window & typeof globalThis;
  for (const [key, value] of Object.entries(flags)) writeFlags(view, key, value);
  await bindMarks(view, get);
  const rows = (name: string): string[] =>
    [...document.querySelectorAll(`[data-marks-list='${name}'] > li`)].map(
      (row) => row.textContent ?? '',
    );
  const message = (): string => document.querySelector('[data-marks-message]')?.textContent ?? '';
  const choose = (name: string, text: () => Promise<string>): void => {
    const field = document.querySelector('input');
    Object.defineProperty(field, 'files', { configurable: true, value: [{ name, text }] });
    field?.dispatchEvent(new view.Event('change'));
  };
  return { view, document, rows, message, choose };
}

beforeEach(() => vi.restoreAllMocks());

describe('bindMarks', () => {
  it('lists the marked pages by title, each with its area and its address under the base', async () => {
    const { document, rows } = await open({
      [FAVOURITES_KEY]: { bulkhead: true, bitly: true },
      [PRACTICED_KEY]: { bitly: true },
    });
    expect(rows('favourites')).toEqual(['Bitly Case Studies', 'Bulkhead Patterns']);
    expect(rows('practiced')).toEqual(['Bitly Case Studies']);
    expect(rows('read')).toEqual(['No read.']);
    expect(document.querySelector("[data-marks-list='practiced'] a")?.getAttribute('href')).toBe(
      '/atlas/designs/bitly.html',
    );
  });

  it('suggests a pick of the editors until the reader decides on it', async () => {
    expect((await open()).rows('suggested')).toEqual(['Circuit Breaker Patterns']);
    const off = await open({ [FAVOURITES_KEY]: { 'circuit-breaker': false } });
    expect(off.rows('suggested')).toEqual(['No suggested.']);
    expect(off.rows('favourites')).toEqual(['No favourites.']);
  });

  it('shows the marks of a page that is gone, and removes them from each store', async () => {
    const { view, document, rows, message } = await open({
      [FAVOURITES_KEY]: { retired: true },
      [READ_KEY]: { retired: true, bitly: true },
    });
    const section = document
      .querySelector("[data-marks-list='gone']")
      ?.closest<HTMLElement>('section');
    expect(section?.hidden).toBe(false);
    expect(rows('gone')).toEqual(['retired (favourite, read) Remove']);
    const button = document.querySelector<HTMLElement>('[data-marks-remove]');
    expect(button?.getAttribute('aria-label')).toBe('Remove retired');
    button?.click();
    expect(section?.hidden).toBe(true);
    expect([readFlags(view, FAVOURITES_KEY), readFlags(view, READ_KEY)]).toEqual([
      {},
      { bitly: true },
    ]);
    expect(message()).toContain('retired');
  });

  it('writes the marks to a file', async () => {
    const { view, document, message } = await open({ [READ_KEY]: { bitly: true } });
    let file: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      file = blob as Blob;
      return 'blob:marks';
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi
      .spyOn(view.HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    document.querySelector<HTMLElement>('[data-marks-export]')?.click();
    expect(click).toHaveBeenCalledTimes(1);
    expect(JSON.parse((await file?.text()) ?? '')).toMatchObject({
      version: 2,
      read: { bitly: true },
    });
    expect(message()).toContain(EXPORT_FILE);
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:marks'));
  });

  it('adds the marks of a file to the marks in the browser', async () => {
    const { view, rows, message, choose } = await open({ [READ_KEY]: { bitly: true } });
    choose('mine.json', () =>
      Promise.resolve(
        JSON.stringify({ version: 2, favourites: {}, practiced: {}, read: { bulkhead: true } }),
      ),
    );
    await vi.waitFor(() => expect(message()).toContain('mine.json'));
    expect(readFlags(view, READ_KEY)).toEqual({ bitly: true, bulkhead: true });
    expect(rows('read')).toHaveLength(2);
  });

  it('says what is wrong with a file, and changes no mark', async () => {
    const { view, document, message, choose } = await open({ [READ_KEY]: { bitly: true } });
    choose('other.json', () => Promise.resolve('{"version": 9}'));
    await vi.waitFor(() => expect(message()).toContain('other.json is not a file of marks'));
    choose('lost.json', () => Promise.reject(new Error('gone')));
    await vi.waitFor(() => expect(message()).toContain('did not read lost.json'));
    expect(readFlags(view, READ_KEY)).toEqual({ bitly: true });
    const field = document.querySelector('input');
    Object.defineProperty(field, 'files', { configurable: true, value: [] });
    field?.dispatchEvent(new view.Event('change'));
    expect(message()).toContain('lost.json');
  });

  it('clears every mark after the reader confirms', async () => {
    const { view, document, rows, message } = await open({ [READ_KEY]: { bitly: true } });
    document.getElementById('clear-marks')?.dispatchEvent(new view.Event('confirm'));
    expect(readFlags(view, READ_KEY)).toEqual({});
    expect(rows('read')).toEqual(['No read.']);
    expect(message()).toContain('no marks');
  });

  it('follows another tab', async () => {
    const { view, rows } = await open();
    writeFlags(view, READ_KEY, { bitly: true });
    view.dispatchEvent(new view.Event('storage'));
    expect(rows('read')).toEqual(['Bitly Case Studies']);
  });

  it('says that the list of pages did not load', async () => {
    const failed = await open({}, () => Promise.reject(new Error('offline')));
    expect(failed.message()).toContain('did not load');
    const refused = await open({}, () =>
      Promise.resolve({ ok: false, json: () => Promise.resolve({ pages: [] }) }),
    );
    expect(refused.message()).toContain('did not load');
  });

  it('does nothing on another page', async () => {
    const get = vi.fn();
    await open({}, get, '<p>Other</p>');
    expect(get).not.toHaveBeenCalled();
  });

  it('draws a page that has bare parts only', async () => {
    const bare = `
      <div data-marks="/atlas/search-index.json">
        <ul data-marks-list="favourites"></ul>
        <ul data-marks-list="read"></ul>
        <ul data-marks-list="gone"></ul>
        <template data-marks-row><li></li></template>
        <template data-marks-gone><li></li></template>
      </div>`;
    const pages = [
      { route: '/patterns/bulkhead.html', title: 'Bulkhead', kind: 'patterns', categories: [] },
    ];
    const get = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ pages }) });
    const { rows } = await open({ [FAVOURITES_KEY]: { bulkhead: true, retired: true } }, get, bare);
    expect(rows('favourites')).toEqual(['']);
    expect(rows('read')).toEqual(['']);
    expect(rows('gone')).toEqual(['']);
  });

  it('stays quiet when the list does not load and the page has no place for a message', async () => {
    const get = () => Promise.resolve({ ok: false, json: () => Promise.resolve({ pages: [] }) });
    const { message } = await open({}, get, '<div data-marks="/atlas/search-index.json"></div>');
    expect(message()).toBe('');
  });

  it('stops when the page has no template for a row', async () => {
    const body =
      '<div data-marks="/atlas/search-index.json"><ul data-marks-list="favourites"></ul></div>';
    await expect(open({ [FAVOURITES_KEY]: { bulkhead: true } }, undefined, body)).rejects.toThrow(
      'the marks page has no template data-marks-row',
    );
  });
});
