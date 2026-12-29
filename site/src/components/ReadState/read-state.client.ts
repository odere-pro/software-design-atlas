// Read: which pages the reader has reached the end of, marked for them and shown
// wherever a page is listed.
//
// A page is marked read when its foot, the previous and next links, is on
// screen and the page has been open for DWELL. The time is what tells reading
// from a jump to the bottom: a reader who jumps there and leaves has not read
// it. Pressing the Read toggle settles the question for this visit, so a page
// the reader has just unmarked does not mark itself again under them.
//
// The marks show on the lists a reader steers by: the sidebar's page links, the
// stages of a theme's tour and the rows of a hub. Each gets `data-kb-mark`,
// `read` or `practiced`, and the stylesheets draw it.
//
// Opening a page also remembers it as the last one, for the home page's
// Continue block. One page is kept, never a list of visits.
//
// Announces a change as `kb-read-change`, and shows the marks again on
// Practiced's `kb-practiced-change`.
import { marksIn } from '../../lib/progress';
import { READ_KEY, readFlags, setFlag, writeLast } from '../../lib/store';
import { routePrefix } from '../Search/search.client';

/** How long a page is open before its end counts as read, in milliseconds. */
export const DWELL = 20_000;

/** The slug a link's address names: its last segment without `.html`. */
const slugOf = (href: string | null): string =>
  ((href ?? '').split('/').pop() as string).replace(/\.html.*$/, '');

/** This page's route from the site root, read off how far up the bundle's address climbs. */
export function routeHere(doc: Document, pathname: string): string {
  const depth = routePrefix(doc).split('../').length;
  return `/${pathname.split('/').slice(-depth).join('/')}`;
}

export function init(doc: Document): void {
  const view = doc.defaultView;
  if (!view) return;
  const toggle = doc.querySelector<HTMLElement>('[data-kb-read]');
  const slug = toggle?.getAttribute('data-kb-read') ?? '';

  // Every place a page is listed, with the page it stands for.
  const listed: [Element, string][] = [
    ...[...doc.querySelectorAll('[data-kb-nav-page]')].map((a): [Element, string] => [
      a,
      a.getAttribute('data-kb-nav-page') as string,
    ]),
    ...[...doc.querySelectorAll('h3[id^="tour-"] > a[href*=".html"]')].map(
      (a): [Element, string] => [a, slugOf(a.getAttribute('href'))],
    ),
    ...[...doc.querySelectorAll('[data-kb-facet-keys]')].map((row): [Element, string] => [
      row,
      row.querySelector('[data-kb-practiced]')?.getAttribute('data-kb-practiced') ?? '',
    ]),
  ];

  const paint = (): void => {
    const markOf = marksIn(view);
    toggle?.setAttribute(
      'aria-pressed',
      readFlags(view, READ_KEY)[slug] === true ? 'true' : 'false',
    );
    for (const [at, page] of listed) {
      const mark = markOf(page);
      if (mark === null) at.removeAttribute('data-kb-mark');
      else at.setAttribute('data-kb-mark', mark);
    }
  };
  const announce = (): void => {
    paint();
    doc.dispatchEvent(new view.CustomEvent('kb-read-change'));
  };

  doc.addEventListener('kb-practiced-change', paint);
  view.addEventListener('storage', (ev) => {
    if (ev.key === READ_KEY) announce();
  });
  paint();
  // The mark is true now: read-state.css shows the toggle it held back.
  doc.documentElement.setAttribute('data-kb-read-ready', '');
  if (!toggle) return;

  writeLast(view, {
    route: routeHere(doc, view.location.pathname),
    title: (doc.querySelector('h1')?.textContent ?? slug).trim(),
  });

  let settled = false;
  toggle.addEventListener('click', () => {
    settled = true;
    setFlag(view, READ_KEY, slug, readFlags(view, READ_KEY)[slug] !== true);
    announce();
  });

  const foot = doc.querySelector('[data-kb-read-end]');
  if (!foot || !view.IntersectionObserver) return;
  const opened = Date.now();
  let timer = 0;
  new view.IntersectionObserver((entries) => {
    // Leaving the foot before the time is up starts the wait again on return.
    view.clearTimeout(timer);
    if (!entries.at(-1)?.isIntersecting) return;
    timer = view.setTimeout(
      () => {
        if (settled || readFlags(view, READ_KEY)[slug] === true) return;
        setFlag(view, READ_KEY, slug, true);
        announce();
      },
      Math.max(0, DWELL - (Date.now() - opened)),
    );
  }).observe(foot);
}
