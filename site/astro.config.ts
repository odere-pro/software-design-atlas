import { fileURLToPath } from 'node:url';

import sitemap from '@astrojs/sitemap';
import type { AstroIntegration } from 'astro';
import { defineConfig } from 'astro/config';

import { publicRoot } from '../tools/src/site/site-output.ts';

const root = publicRoot();

const docs = fileURLToPath(new URL('../docs/', import.meta.url));

const reloadOnDocs: AstroIntegration = {
  name: 'reload-on-docs',
  hooks: {
    'astro:server:setup': ({ server }) => {
      server.watcher.add(docs);
      server.watcher.on('change', (file) => {
        if (!file.startsWith(docs)) return;
        for (const { moduleGraph } of Object.values(server.environments))
          moduleGraph.invalidateAll();
        server.ws.send({ type: 'full-reload' });
      });
    },
  },
};

export default defineConfig({
  site: root.origin,
  base: root.pathname,
  build: { format: 'file', inlineStylesheets: 'never' },
  integrations: [sitemap(), reloadOnDocs],
});
