import { describe, expect, it } from 'vitest';

import { linkHomeName } from './home-name';

const BAR = '<nav><p data-part="app-name">Atlas</p><ul></ul></nav>';

describe('linkHomeName', () => {
  it('makes the name a link to the home page', () => {
    expect(linkHomeName(BAR, '/atlas/', false)).toBe(
      '<nav><p class="home-name" data-part="app-name"><a class="home-link" href="/atlas/">Atlas</a></p><ul></ul></nav>',
    );
  });

  it('sets the words before the last word apart, so a narrow bar can show the last word only', () => {
    const bar = '<nav><p data-part="app-name">Software Design Atlas</p></nav>';
    expect(linkHomeName(bar, '/atlas/', false)).toContain(
      '<a class="home-link" href="/atlas/"><span class="home-lead">Software Design </span>Atlas</a>',
    );
  });

  it('marks the link as the current page on the home page', () => {
    expect(linkHomeName(BAR, '/atlas/', true)).toContain('href="/atlas/" aria-current="page"');
  });

  it('stops the build when the kit changes the name', () => {
    expect(() => linkHomeName('<nav></nav>', '/atlas/', false)).toThrow('no app name to link');
  });
});
