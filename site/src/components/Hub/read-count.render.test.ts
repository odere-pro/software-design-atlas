import { describe, expect, it } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import ReadCount from './ReadCount.astro';

const render = (props: Record<string, unknown>): Promise<string> =>
  renderComponent(ReadCount, { props: { label: 'Your progress', ...props } });

describe('ReadCount', () => {
  it('shows a bar with the count of the pages and the slugs that a script counts', async () => {
    const html = await render({ slugs: ['a', 'b', 'c'] });
    expect(html).toMatch(/<div[^>]*class="ui-progress-bar read-count"[^>]*data-count-of="a b c"/);
    expect(html).toMatch(/<label[^>]*>Your progress<\/label>/);
    expect(html).toMatch(/<progress[^>]*value="0"[^>]*max="3"[^>]*aria-valuetext="0 \/ 3 read"/);
    expect(html).toMatch(/<span[^>]*data-ui-progress-text[^>]*>0 \/ 3 read<\/span>/);
    expect(html).not.toContain('practiced');
  });

  it('shows the count of the practiced pages under the bar when asked', async () => {
    const html = await render({ slugs: ['a'], practiced: true });
    expect(html).toMatch(/<p[^>]*>\s*0 practiced\s*<\/p>/);
  });

  it('shows nothing for a set with no page', async () => {
    expect((await render({ slugs: [] })).trim()).toBe('');
  });
});
