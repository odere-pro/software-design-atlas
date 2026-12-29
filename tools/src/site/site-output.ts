import fs from 'node:fs';
import path from 'node:path';

import type { Structure } from '../lib/site-routes.js';

export const STRUCTURE = 'docs/data/site-structure.json';

export const DIST = 'site/dist';

export const REPO_OWNER = 'odere-pro';
export const REPO_NAME = 'software-design-atlas';

export const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;

export const SITE_NAME = 'Software Design Atlas';

export const AUTHOR_URL = `https://${REPO_OWNER}.github.io/`;

export const CONTENT_LICENSE = 'https://creativecommons.org/licenses/by/4.0/';

export const SOCIAL_IMAGE = {
  path: 'og.png',
  width: 1200,
  height: 630,
  alt: `${SITE_NAME}: design patterns, system design case studies, anti-patterns and principles`,
} as const;

export const REPO_BLOB = `${REPO_URL}/blob/main`;

export const PUBLIC_ROOT = `https://${REPO_OWNER}.github.io/${REPO_NAME}/`;

export function publicRoot(env: NodeJS.ProcessEnv = process.env): URL {
  const root = new URL(env['SITE_URL'] || PUBLIC_ROOT);
  if (!root.pathname.endsWith('/')) root.pathname += '/';
  return root;
}

export const SITE_OWNER = 'Oleksandr Derechei';

export function readStructure(root: string): Structure {
  return JSON.parse(fs.readFileSync(path.join(root, STRUCTURE), 'utf8')) as Structure;
}
