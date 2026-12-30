export interface Band {
  readonly top: number;
  readonly bottom: number;
}

export function scrollFor(link: Band, column: Band, covered: number): number {
  const end = column.bottom - covered;
  if (link.top >= column.top && link.bottom <= end) return 0;
  return Math.round((link.top + link.bottom) / 2 - (column.top + end) / 2);
}

export function bindCurrent(view: Window): void {
  const side = view.document.querySelector<HTMLElement>('[data-side]');
  const column = side?.parentElement;
  const link = side?.querySelector<HTMLElement>('[data-side-pages] [aria-current="page"]');
  if (!side || !column || !link || link.getClientRects().length === 0) return;
  const foot = side.querySelector<HTMLElement>('[data-side-foot]');
  const covered = foot?.getBoundingClientRect().height ?? 0;
  column.scrollTop += scrollFor(
    link.getBoundingClientRect(),
    column.getBoundingClientRect(),
    covered,
  );
}
