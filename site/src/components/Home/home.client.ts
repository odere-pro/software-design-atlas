import { searchWindow } from '@odere-pro/ui-components-kit-core';

import { bindTallies, marksIn, tally } from '../../lib/progress';
import { onMarksChange, readLast } from '../../lib/store';

export function bindHome(view: Window): void {
  const doc = view.document;
  const search = doc.querySelector<HTMLElement>('[data-ui-search-dialog]');
  doc.querySelector('[data-open-search]')?.addEventListener('click', () => {
    if (search !== null) searchWindow.openSearch(search);
  });

  const block = doc.querySelector<HTMLElement>('[data-continue]');
  if (block === null) return;
  const line = block.querySelector<HTMLElement>('[data-last]');
  const link = line?.querySelector('a');
  const home = link?.getAttribute('href') ?? '/';

  const draw = (): void => {
    const last = readLast(view);
    if (line && link && last !== null) {
      link.href = `${home}${last.route.slice(1)}`;
      link.textContent = last.title;
    }
    if (line) line.hidden = last === null;
    const markOf = marksIn(view);
    let started = 0;
    for (const row of block.querySelectorAll<HTMLElement>('[data-tour]')) {
      const { read, total } = tally((row.dataset['tour'] ?? '').split(' '), markOf);
      row.hidden = read === 0 || read === total;
      if (!row.hidden) started += 1;
    }
    block.hidden = last === null && started === 0;
  };
  onMarksChange(view, draw);
  draw();
  bindTallies(view);
}
