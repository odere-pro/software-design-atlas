import type { Structure } from '../../../tools/src/lib/site-routes';

const hub = { description: 'd', intro: 'i', tags: [] };

export const structure: Structure = {
  areas: [
    { id: 'patterns', label: 'Patterns', hub, pages: [] },
    {
      id: 'caching',
      label: 'Caching',
      nestUnder: 'patterns',
      hub,
      pages: [
        {
          slug: 'cache-aside',
          label: 'Cache-Aside',
          source: 'docs/patterns/caching/cache-aside.md',
        },
        { slug: 'cdn', label: 'CDN', source: 'docs/patterns/caching/cdn.md' },
      ],
    },
    {
      id: 'hazards',
      label: 'Hazards',
      hub,
      pages: [{ slug: 'god-object', label: 'God Object', source: 'docs/hazards/god-object.md' }],
    },
    {
      id: 'map',
      label: 'Stack',
      nav: 'link',
      hub,
      pages: [{ slug: 'stack', label: 'Stack', source: 'generated', route: '/map/stack.html' }],
    },
  ],
};
