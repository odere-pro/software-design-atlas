import { searchWindow } from '@odere-pro/ui-components-kit-core';

import type { SearchPayload } from '../../../../tools/src/lib/site-search';
import { groupsFor } from './results';

export type Fetch = (address: string) => Promise<Pick<Response, 'ok' | 'json'>>;

export function bindSearch(doc: Document, get: Fetch = (address) => fetch(address)): void {
  const root = doc.querySelector<HTMLElement>('[data-ui-search-dialog][data-index]');
  const index = root?.dataset['index'];
  if (!root || index === undefined) return;
  const base = index.replace(/[^/]*$/, '');
  let payload: Promise<SearchPayload> | undefined;

  const load = (): Promise<SearchPayload> =>
    (payload ??= get(index).then((answer) => {
      if (!answer.ok) throw new Error(`no search index at ${index}`);
      return answer.json() as Promise<SearchPayload>;
    }));

  root.addEventListener('searchText', (event) => {
    const { text } = (event as CustomEvent<{ text: string }>).detail;
    load().then(
      (found) =>
        searchWindow.showResults(
          root,
          groupsFor(text, found, (route) => `${base}${route.replace(/^\//, '')}`),
          text,
        ),
      () => {
        payload = undefined;
        searchWindow.showMessage(root, 'The search did not load. Try again.');
      },
    );
  });

  root.addEventListener('choose', (event) => {
    const field = root.querySelector('input');
    if (field === null) return;
    field.value = (event as CustomEvent<{ value: string }>).detail.value;
    searchWindow.openSearch(root);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
