import { drawTallies } from '../../lib/progress';
import {
  FAVOURITES_KEY,
  flipFavourite,
  isFavourite,
  onMarksChange,
  PRACTICED_KEY,
  READ_KEY,
  readFlags,
  setFlag,
  writeFlags,
  writeLast,
} from '../../lib/store';

export function bindPageMarks(view: Window): void {
  const doc = view.document;
  const root = doc.querySelector<HTMLElement>('[data-page-marks]');
  const slug = root?.dataset['pageMarks'];
  if (!root || slug === undefined) return;
  const button = (value: string): HTMLButtonElement | null =>
    root.querySelector(`button[data-value='${value}']`);
  const favourite = button('favourite');
  const practiced = button('practiced');
  const authored = favourite?.dataset['authored'] === 'true';

  const draw = (): void => {
    favourite?.setAttribute(
      'aria-pressed',
      String(isFavourite(slug, authored, readFlags(view, FAVOURITES_KEY))),
    );
    practiced?.setAttribute('aria-pressed', String(readFlags(view, PRACTICED_KEY)[slug] === true));
    drawTallies(view);
  };

  favourite?.addEventListener('click', () => {
    writeFlags(
      view,
      FAVOURITES_KEY,
      flipFavourite(slug, authored, readFlags(view, FAVOURITES_KEY)),
    );
    draw();
  });
  practiced?.addEventListener('click', () => {
    setFlag(view, PRACTICED_KEY, slug, readFlags(view, PRACTICED_KEY)[slug] !== true);
    draw();
  });
  onMarksChange(view, draw);

  const end = doc.querySelector('[data-read-end]');
  if (end !== null && 'IntersectionObserver' in view) {
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      setFlag(view, READ_KEY, slug, true);
      drawTallies(view);
    });
    seen.observe(end);
  }
  writeLast(view, { route: root.dataset['route'] ?? '', title: root.dataset['title'] ?? '' });
  draw();
}
