import type { SearchGroup } from '@odere-pro/ui-components-kit-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fixture } from '../../lib/dom-fixture';
import { bindSearch, type Fetch } from './search.client';

const { showResults, showMessage, openSearch } = vi.hoisted(() => ({
  showResults: vi.fn(),
  showMessage: vi.fn(),
  openSearch: vi.fn(),
}));
vi.mock('@odere-pro/ui-components-kit-core', () => ({
  searchWindow: { showResults, showMessage, openSearch },
}));

const DIALOG =
  '<div data-ui-search-dialog data-index="/atlas/search-index.json"><input type="search"></div>';
const PAYLOAD = {
  pages: [
    {
      route: '/patterns/circuit-breaker.html',
      title: 'Circuit Breaker',
      kind: 'patterns',
      description: 'd',
      area: 'patterns',
      status: 'stable',
      tags: [],
      categories: ['pattern'],
    },
  ],
  terms: [],
  tagLabels: {},
};

function open(get: Fetch, body = DIALOG) {
  const { window, document } = fixture(body);
  const send = (name: string, detail: object): void => {
    const event = new window.CustomEvent(name, { detail });
    document.querySelector('div')?.dispatchEvent(event as unknown as Event);
  };
  bindSearch(document, get);
  return { window, document, send };
}

const answer = (ok = true): Fetch =>
  vi.fn(() => Promise.resolve({ ok, json: () => Promise.resolve(PAYLOAD) }));

beforeEach(() => vi.clearAllMocks());

describe('bindSearch', () => {
  it('loads the index at the first search only, and shows the pages found', async () => {
    const get = answer();
    const { send } = open(get);
    expect(get).not.toHaveBeenCalled();
    send('searchText', { text: 'circuit', filter: '' });
    send('searchText', { text: 'nothing', filter: '' });
    await vi.waitFor(() => expect(showResults).toHaveBeenCalledTimes(2));
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/atlas/search-index.json');
    const [, groups, text] = showResults.mock.calls[0] as [unknown, SearchGroup[], string];
    expect(text).toBe('circuit');
    expect(groups[0]?.items[0]).toMatchObject({ href: '/atlas/patterns/circuit-breaker.html' });
    expect(showResults.mock.calls[1]?.[1]).toEqual([]);
  });

  it('says that a load failed, and loads again at the next search', async () => {
    const get = vi
      .fn<Fetch>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(answer(false))
      .mockImplementation(answer());
    const { send } = open(get);
    send('searchText', { text: 'a', filter: '' });
    await vi.waitFor(() => expect(showMessage).toHaveBeenCalledTimes(1));
    send('searchText', { text: 'a', filter: '' });
    await vi.waitFor(() => expect(showMessage).toHaveBeenCalledTimes(2));
    send('searchText', { text: 'circuit', filter: '' });
    await vi.waitFor(() => expect(showResults).toHaveBeenCalledTimes(1));
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('puts the term that the reader chose in the field and searches for it', () => {
    const { document, send } = open(answer());
    const field = document.querySelector('input');
    const typed = vi.fn();
    field?.addEventListener('input', typed);
    send('choose', { value: 'latency' });
    expect(field?.value).toBe('latency');
    expect(openSearch).toHaveBeenCalledTimes(1);
    expect(typed).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a search window, an index or a field', () => {
    const get = answer();
    open(get, '<div></div>').send('searchText', { text: 'a', filter: '' });
    open(get, '<div data-ui-search-dialog data-index="/x.json"></div>').send('choose', {
      value: 'a',
    });
    expect(get).not.toHaveBeenCalled();
    expect(openSearch).not.toHaveBeenCalled();
  });
});
