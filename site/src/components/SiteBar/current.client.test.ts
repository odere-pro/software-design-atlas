import { describe, expect, it } from 'vitest';

import { fixture } from '../../lib/dom-fixture';
import { bindCurrent, scrollFor } from './current.client';

describe('scrollFor', () => {
  it('leaves a link that shows in the column where it is', () => {
    expect(scrollFor({ top: 100, bottom: 130 }, { top: 0, bottom: 900 }, 120)).toBe(0);
  });

  it('moves a link below the column to the middle of the free part', () => {
    expect(scrollFor({ top: 1500, bottom: 1530 }, { top: 0, bottom: 900 }, 100)).toBe(1115);
  });

  it('moves a link that the foot of the column covers', () => {
    expect(scrollFor({ top: 820, bottom: 850 }, { top: 0, bottom: 900 }, 100)).toBe(435);
  });

  it('moves a link above the column down', () => {
    expect(scrollFor({ top: -300, bottom: -270 }, { top: 0, bottom: 900 }, 0)).toBe(-735);
  });
});

const column = (pages: string): string => `
  <aside>
    <div data-side>
      <nav><a href="/areas.html" aria-current="page">Areas</a></nav>
      <nav data-side-pages>${pages}</nav>
      <div data-side-foot></div>
    </div>
  </aside>`;

interface Box {
  top: number;
  bottom: number;
  height: number;
}

function open(body: string, boxes: Record<string, Box>, shown = true) {
  const { window, document } = fixture(body);
  const place = (selector: string, box: Box): void => {
    const element = document.querySelector<HTMLElement>(selector);
    if (element === null) return;
    element.getBoundingClientRect = () => box as DOMRect;
    element.getClientRects = () => (shown ? [box] : []) as unknown as DOMRectList;
  };
  for (const [selector, box] of Object.entries(boxes)) place(selector, box);
  const aside = document.querySelector('aside') as HTMLElement;
  bindCurrent(window as unknown as Window);
  return aside;
}

const boxes = {
  aside: { top: 0, bottom: 900, height: 900 },
  '[data-side-pages] a': { top: 1500, bottom: 1530, height: 30 },
  '[data-side-foot]': { top: 800, bottom: 900, height: 100 },
};

describe('bindCurrent', () => {
  it('scrolls the column to the link of the open page', () => {
    const aside = open(column('<a href="/a.html" aria-current="page">A</a>'), boxes);
    expect(aside.scrollTop).toBe(1115);
  });

  it('does not use the link of the areas', () => {
    const aside = open(column('<a href="/a.html">A</a>'), boxes);
    expect(aside.scrollTop).toBe(0);
  });

  it('does nothing while the list does not show', () => {
    const aside = open(column('<a href="/a.html" aria-current="page">A</a>'), boxes, false);
    expect(aside.scrollTop).toBe(0);
  });

  it('counts no cover when the column has no foot', () => {
    const body = column('<a href="/a.html" aria-current="page">A</a>').replace(
      '<div data-side-foot></div>',
      '',
    );
    expect(open(body, boxes).scrollTop).toBe(1065);
  });

  it('does nothing on a page with no column', () => {
    const { window, document } = fixture('<main></main>');
    bindCurrent(window as unknown as Window);
    expect(document.querySelector('main')).not.toBeNull();
  });
});
