// Practiced: every check on the page, kept in step with the reader's store, and
// every count of how far the reader is: a hub's, a tour's, a track's, an
// area's.
//
// The store is the HTML site's (`elevation-map-progress-v1`, slug → true), so
// marks made there survive. Unmarking deletes the key rather than writing
// false, and marking a page practiced marks it read, since nobody uses in real
// work what they have not read. The toggles ship unpressed and practiced.css
// keeps them invisible until `data-kb-practiced-ready` is on <html>, which this
// module sets after its first paint of the stored marks: no flash of the wrong
// state, and no second inline script.
//
// A hub's count reads the toggles on the page, one per slug, so it counts
// exactly the pages it lists. Every other count reads the page list the build
// baked into the markup (`data-kb-practiced-tour="a b c"`), so it counts pages
// that are not on this one. A count marked `data-kb-practiced-quiet` hides
// until a page of its list is read.
//
// The home page's Continue block (`data-kb-practiced-tours`) holds the last page
// opened and the tours the reader is furthest into, and shows only once there
// is something to continue. Its names become links here, from the route each
// row carries: in the built page they are plain text, because the link gate
// holds every page to one hub and the home page counts as one.
//
// Announces a change as `kb-practiced-change`, and counts again on ReadState's
// `kb-read-change`.
import { drawTally, marksIn, tally } from '../../lib/progress';
import { PRACTICED_KEY, READ_KEY, readLast, setFlag } from '../../lib/store';
import { hrefFor, routePrefix } from '../Search/search.client';

/** The most tours the home page offers to continue: a page belongs to several, so reading one starts many. */
export const TOURS_SHOWN = 5;

export function init(doc: Document): void {
  const view = doc.defaultView;
  const toggles = [...doc.querySelectorAll<HTMLElement>('[data-kb-practiced]')];
  const tours = [...doc.querySelectorAll<HTMLElement>('[data-kb-practiced-tour]')];
  if (!view || (toggles.length === 0 && tours.length === 0)) return;
  const counts = [...doc.querySelectorAll<HTMLElement>('[data-kb-practiced-count]')];
  const block = doc.querySelector<HTMLElement>('[data-kb-practiced-tours]');
  const slugOf = (t: Element): string => t.getAttribute('data-kb-practiced') as string;

  const linkTo = (route: string, text: string): HTMLAnchorElement => {
    const a = doc.createElement('a');
    a.href = hrefFor(routePrefix(doc), route);
    a.textContent = text;
    return a;
  };
  for (const row of block?.querySelectorAll('[data-kb-practiced-route]') ?? []) {
    const name = row.firstElementChild;
    name?.replaceWith(
      linkTo(row.getAttribute('data-kb-practiced-route') as string, name.textContent.trim()),
    );
  }

  const paint = (): void => {
    const markOf = marksIn(view);
    for (const t of toggles)
      t.setAttribute('aria-pressed', markOf(slugOf(t)) === 'practiced' ? 'true' : 'false');
    const listed = tally(toggles.map(slugOf), markOf);
    for (const c of counts) drawTally(c, listed);

    const started: { row: HTMLElement; read: number; share: number }[] = [];
    for (const t of tours) {
      const slugs = (t.getAttribute('data-kb-practiced-tour') as string).split(/\s+/);
      const n = tally(slugs.filter(Boolean), markOf);
      drawTally(t.querySelector('[data-kb-practiced-tour-text]') ?? t, n);
      if (t.hasAttribute('data-kb-practiced-quiet')) t.hidden = n.read === 0;
      if (block?.contains(t) !== true) continue;
      t.hidden = true;
      if (n.read > 0) started.push({ row: t, read: n.read, share: n.read / n.total });
    }
    if (block) paintBlock(block, started);
  };

  const paintBlock = (
    home: HTMLElement,
    started: { row: HTMLElement; read: number; share: number }[],
  ): void => {
    started.sort((a, b) => b.read - a.read || b.share - a.share);
    for (const { row } of started.slice(0, TOURS_SHOWN)) {
      row.hidden = false;
      row.parentElement?.append(row);
    }
    const last = readLast(view);
    const line = home.querySelector<HTMLElement>('[data-kb-practiced-last]');
    if (line) {
      line.hidden = last === null;
      line.replaceChildren(
        ...(last === null ? [] : ['Last page: ', linkTo(last.route, last.title)]),
      );
    }
    home.hidden = last === null && started.length === 0;
  };

  doc.addEventListener('click', (ev) => {
    const toggle = (ev.target as Element | null)?.closest?.('[data-kb-practiced]');
    if (!toggle) return;
    const on = marksIn(view)(slugOf(toggle)) !== 'practiced';
    setFlag(view, PRACTICED_KEY, slugOf(toggle), on);
    if (on) setFlag(view, READ_KEY, slugOf(toggle), true);
    paint();
    doc.dispatchEvent(new view.CustomEvent('kb-practiced-change'));
  });
  doc.addEventListener('kb-read-change', paint);
  view.addEventListener('storage', (ev) => {
    if (ev.key !== PRACTICED_KEY) return;
    paint();
    doc.dispatchEvent(new view.CustomEvent('kb-practiced-change'));
  });

  paint();
  // The marks are true now: practiced.css shows the toggles it held back.
  doc.documentElement.setAttribute('data-kb-practiced-ready', '');
}
