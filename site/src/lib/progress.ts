// How far a reader is through a list of pages, counted and drawn one way
// everywhere: a hub, a tour, a track, an area and the marks page.
//
// A practiced page counts as read. The two are separate stores, and marks made
// before the site kept a read store hold practiced pages alone.
import { PRACTICED_KEY, readFlags, READ_KEY } from './store';

export interface Tally {
  /** The pages read, practiced ones among them. */
  read: number;
  practiced: number;
  total: number;
}

/** What one page is to the reader: the stronger of its two marks, or none. */
export type Mark = 'read' | 'practiced' | null;

/** A lookup of every page's mark, read from the stores once. */
export function marksIn(view: Window): (slug: string) => Mark {
  const read = readFlags(view, READ_KEY);
  const practiced = readFlags(view, PRACTICED_KEY);
  const has = (flags: Record<string, boolean>, slug: string): boolean =>
    Object.prototype.hasOwnProperty.call(flags, slug) && flags[slug] === true;
  return (slug) => (has(practiced, slug) ? 'practiced' : has(read, slug) ? 'read' : null);
}

/** Count a list of pages, each once however often it is named. */
export function tally(slugs: Iterable<string>, markOf: (slug: string) => Mark): Tally {
  const pages = new Set(slugs);
  const marks = [...pages].map(markOf);
  return {
    read: marks.filter((m) => m !== null).length,
    practiced: marks.filter((m) => m === 'practiced').length,
    total: pages.size,
  };
}

/**
 * Write a tally into `line`: the words, then a bar for the eye alone. A line
 * that already says it is left untouched, so a live region is not read out
 * again for a change somewhere else on the page.
 */
export function drawTally(line: Element, t: Tally): void {
  const text = `${t.read} read, ${t.practiced} practiced of ${t.total}`;
  if (line.textContent === text) return;
  line.textContent = text;
  if (t.total === 0) return;
  const bar = line.ownerDocument.createElement('progress');
  bar.className = 'kb-count-bar';
  bar.setAttribute('aria-hidden', 'true');
  bar.setAttribute('max', String(t.total));
  bar.setAttribute('value', String(t.read));
  line.append(bar);
}
