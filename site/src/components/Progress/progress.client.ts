import { bindTallies, marksIn, tally } from '../../lib/progress';
import { onMarksChange, readLast } from '../../lib/store';

export function bindProgress(view: Window): void {
  const root = view.document.querySelector<HTMLElement>('[data-progress]');
  if (root === null) return;
  const line = root.querySelector<HTMLElement>('[data-last]');
  const link = line?.querySelector('a');
  const home = link?.getAttribute('href') ?? '/';
  const none = root.querySelector<HTMLElement>('[data-no-tours]');

  const draw = (): void => {
    const last = readLast(view);
    if (line && link && last !== null) {
      link.href = `${home}${last.route.slice(1)}`;
      link.textContent = last.title;
    }
    if (line) line.hidden = last === null;
    const markOf = marksIn(view);
    let started = 0;
    for (const row of root.querySelectorAll<HTMLElement>('[data-tour]')) {
      row.hidden = tally((row.dataset['tour'] ?? '').split(' '), markOf).read === 0;
      if (!row.hidden) started += 1;
    }
    if (none) none.hidden = started > 0;
  };
  onMarksChange(view, draw);
  draw();
  bindTallies(view);
}
