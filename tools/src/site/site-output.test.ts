import { describe, expect, it } from 'vitest';

import { PUBLIC_ROOT, publicRoot } from './site-output.js';

describe('the public root of the site', () => {
  it.each([
    ['the address of the project when nothing is set', {}, PUBLIC_ROOT],
    ['the address of the project when SITE_URL is empty', { SITE_URL: '' }, PUBLIC_ROOT],
    ['SITE_URL', { SITE_URL: 'https://example.org/atlas/' }, 'https://example.org/atlas/'],
    ['SITE_URL with a slash at the end', { SITE_URL: 'https://example.org/atlas' }, 'https://example.org/atlas/'],
  ])('is %s', (_what, env, root) => {
    expect(publicRoot(env).href).toBe(root);
  });
});
