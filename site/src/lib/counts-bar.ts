import { marksIn, tally, type Tally } from './progress';
import { onMarksChange } from './store';

export const countText = ({ read, total }: Tally): string => `${read} / ${total} read`;

export const practicedText = ({ practiced }: Tally): string => `${practiced} practiced`;

function write(element: Element | null, text: string): void {
  if (element !== null && element.textContent !== text) element.textContent = text;
}

export function drawCounts(view: Window): void {
  const markOf = marksIn(view);
  for (const root of view.document.querySelectorAll<HTMLElement>('[data-count-of]')) {
    const count = tally(String(root.dataset['countOf']).split(' ').filter(Boolean), markOf);
    const bar = root.querySelector('progress');
    if (bar === null) {
      write(root, countText(count));
      continue;
    }
    bar.setAttribute('value', String(count.read));
    bar.setAttribute('aria-valuetext', countText(count));
    write(bar.nextElementSibling, countText(count));
    write(root.querySelector('p'), practicedText(count));
  }
}

export function drawRowMarks(view: Window): void {
  const markOf = marksIn(view);
  for (const row of view.document.querySelectorAll<HTMLElement>('[data-row-mark]')) {
    const mark = markOf(String(row.dataset['rowMark']));
    for (const sign of row.querySelectorAll<HTMLElement>('[data-mark]'))
      sign.hidden = sign.dataset['mark'] !== mark;
  }
}

export function bindCounts(view: Window): void {
  const draw = (): void => {
    drawCounts(view);
    drawRowMarks(view);
  };
  onMarksChange(view, draw);
  draw();
}
