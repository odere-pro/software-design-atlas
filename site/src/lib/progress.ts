import { onMarksChange, PRACTICED_KEY, READ_KEY, readFlags } from './store';

export interface Tally {
  read: number;
  practiced: number;
  total: number;
}

export type Mark = 'read' | 'practiced' | null;

export function marksIn(view: Window): (slug: string) => Mark {
  const read = readFlags(view, READ_KEY);
  const practiced = readFlags(view, PRACTICED_KEY);
  const has = (flags: Record<string, boolean>, slug: string): boolean =>
    Object.prototype.hasOwnProperty.call(flags, slug) && flags[slug] === true;
  return (slug) => (has(practiced, slug) ? 'practiced' : has(read, slug) ? 'read' : null);
}

export function tally(slugs: Iterable<string>, markOf: (slug: string) => Mark): Tally {
  const pages = new Set(slugs);
  const marks = [...pages].map(markOf);
  return {
    read: marks.filter((m) => m !== null).length,
    practiced: marks.filter((m) => m === 'practiced').length,
    total: pages.size,
  };
}

export const tallyText = ({ read, practiced, total }: Tally): string =>
  `${read} read, ${practiced} practiced of ${total}`;

export function drawTallies(view: Window): void {
  const markOf = marksIn(view);
  for (const line of view.document.querySelectorAll<HTMLElement>('[data-tally]')) {
    const text = tallyText(tally((line.dataset['tally'] ?? '').split(' ').filter(Boolean), markOf));
    if (line.textContent !== text) line.textContent = text;
  }
}

const MARK_TEXT = { read: 'Read', practiced: 'Practiced' } as const;

export function drawMarks(view: Window): void {
  const markOf = marksIn(view);
  for (const cell of view.document.querySelectorAll<HTMLElement>('[data-mark-of]')) {
    const mark = markOf(cell.dataset['markOf'] ?? '');
    cell.textContent = mark === null ? '' : MARK_TEXT[mark];
  }
}

export function bindTallies(view: Window): void {
  const draw = (): void => {
    drawTallies(view);
    drawMarks(view);
  };
  onMarksChange(view, draw);
  draw();
}
