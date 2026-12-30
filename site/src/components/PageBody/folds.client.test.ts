import { describe, expect, it, vi } from 'vitest';

import { fixture } from '../../lib/dom-fixture';
import { bindFolds } from './folds.client';

const PAGE = `
  <details id="outer">
    <summary>Outer</summary>
    <details id="inner">
      <summary>Inner</summary>
      <div id="deep">code</div>
    </details>
  </details>
  <details id="other"><summary>Other</summary><div id="far">text</div></details>
  <figure id="shown">
    <details id="held"><summary>Held</summary><pre>code</pre></details>
    <figcaption>What the code shows</figcaption>
  </figure>
  <section id="part"><details id="kept"><summary>Kept</summary><pre>code</pre></details></section>
  <p id="plain">text</p>`;

function open(hash: string) {
  const { window, document } = fixture(PAGE);
  const view = window as unknown as Window & typeof globalThis;
  const shown = vi.fn();
  for (const element of document.querySelectorAll('[id]')) element.scrollIntoView = shown;
  const go = (next: string): void => {
    view.location.hash = next;
    view.dispatchEvent(new view.Event('hashchange'));
  };
  view.location.hash = hash;
  bindFolds(view);
  const isOpen = (id: string): boolean =>
    document.getElementById(id)?.hasAttribute('open') === true;
  return { go, isOpen, shown };
}

describe('bindFolds', () => {
  it('opens each fold around the target of the address, and shows the target', () => {
    const { isOpen, shown } = open('#deep');
    expect([isOpen('outer'), isOpen('inner'), isOpen('other')]).toEqual([true, true, false]);
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('opens a fold when a link of the page goes to a place in it', () => {
    const { go, isOpen, shown } = open('');
    expect([isOpen('outer'), isOpen('other')]).toEqual([false, false]);
    go('#far');
    expect([isOpen('outer'), isOpen('other')]).toEqual([false, true]);
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('opens a fold that is the target itself', () => {
    const { isOpen } = open('#other');
    expect(isOpen('other')).toBe(true);
  });

  it('opens the fold in a figure that is the target, and no fold in a larger part', () => {
    const { go, isOpen, shown } = open('#shown');
    expect([isOpen('held'), isOpen('kept')]).toEqual([true, false]);
    go('#part');
    expect(isOpen('kept')).toBe(false);
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('leaves the page alone for a target outside a fold, an open fold and an unknown id', () => {
    const { go, isOpen, shown } = open('#plain');
    go('#none');
    go('#deep');
    go('#deep');
    expect(isOpen('other')).toBe(false);
    expect(shown).toHaveBeenCalledTimes(1);
  });
});
