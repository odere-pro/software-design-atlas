import { parseMarkdown } from '@odere-pro/ui-components-kit-markdown';
import { describe, expect, it } from 'vitest';

import { openingOf } from './opening';

describe('openingOf', () => {
  it('takes a plain first paragraph as the lead, on one line, and out of the body', () => {
    const { lead, tree } = openingOf(parseMarkdown('Stops calling\na service.\n\nMore.'));
    expect(lead).toBe('Stops calling a service.');
    expect(tree.children).toHaveLength(1);
    expect(JSON.stringify(tree.children)).toContain('More.');
  });

  it('leaves a first paragraph with markup in the body, so no link is lost', () => {
    const tree = parseMarkdown('See [the theme](x.md).\n\nMore.');
    expect(openingOf(tree)).toEqual({ lead: '', tree });
  });

  it('has no lead for a page that opens with a heading or with nothing', () => {
    expect(openingOf(parseMarkdown('## Head\n\nText.')).lead).toBe('');
    expect(openingOf(parseMarkdown('')).lead).toBe('');
  });
});
