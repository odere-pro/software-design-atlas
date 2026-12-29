import { describe, expect, it } from 'vitest';

import { base } from '../../site';
import { cellMarkup } from './cell';

describe('cellMarkup', () => {
  it('points a link of the site under its base and leaves an outside link', () => {
    expect(
      cellMarkup('<a href="/capabilities/cdn.html#x">CDN</a>, <a href="https://a.test/">A</a>'),
    ).toBe(
      `<a class="ui-link" href="${base}capabilities/cdn.html#x">CDN</a>, <a class="ui-link" href="https://a.test/">A</a>`,
    );
    expect(cellMarkup('—')).toBe('—');
  });
});
