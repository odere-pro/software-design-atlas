import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { SCHEMA_DIR } from '../contract/contract.js';
import { exitStatus } from '../lib/exec.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import type { Sandbox } from '../lib/sandbox.js';
import type { Structure } from '../lib/site-routes.js';
import { GLOSSARY_JSON, SITE_GITIGNORE } from './site-fixtures.js';
import { STRUCTURE } from './site-output.js';

export const COPIED = [
  'LICENSE',
  'package.json',
  'scripts/fm-json.sh',
  'scripts/lib-frontmatter.sh',
  'tools/package.json',
  'tools/tsconfig.json',
  'tools/src',
  'site/package.json',
  'site/astro.config.ts',
  'site/tsconfig.json',
  'site/src',
  'site/public',
  'docs/data/tags.json',
  SCHEMA_DIR,
] as const;

export const SANDBOX_CONFIG = [
  "import config from './astro.config.ts';",
  '',
  'export default { ...config, vite: { ...config.vite, resolve: { ...config.vite?.resolve, preserveSymlinks: true } } };',
  '',
].join('\n');

export function siteSandbox(sb: Sandbox): void {
  sb.linkRepo('node_modules');
  for (const p of COPIED) sb.copyRepo(p);
  sb.write('.gitignore', `node_modules\n${SITE_GITIGNORE}`);
  sb.write('site/astro.sandbox.ts', SANDBOX_CONFIG);
  writeRecordFixture(sb.dir);
  const structure = JSON.parse(sb.read(STRUCTURE)) as Structure;
  const areas = structure.areas.map((area) => (area.id === 'reference' ? { ...area, nav: 'none' } : area));
  sb.write(STRUCTURE, JSON.stringify({ ...structure, areas }, null, 2));
  sb.write('docs/data/search-synonyms.json', '{}');
  sb.write('docs/data/glossary.json', GLOSSARY_JSON);
  sb.write('docs/data/learning-paths.json', JSON.stringify({ version: 1, updated: '2026-09-24', note: 'Fixture paths.', profiles: [] }));
  sb.commit('the site sandbox');
}

export interface BuildStep {
  readonly name: string;
  readonly status: number;
  readonly output: string;
}

export interface SiteBuild {
  readonly status: number;
  readonly steps: readonly BuildStep[];
  readonly output: string;
}

export interface BuildOptions {
  readonly noVersionControl?: boolean;
}

function folderWithBrokenGit(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-nogit-'));
  fs.writeFileSync(path.join(dir, 'git'), '#!/bin/sh\nexit 127\n', { mode: 0o755 });
  return dir;
}

const OF_THE_TEST_RUN = /^(?:NODE_ENV|MODE|DEV|PROD|SSR|TEST|BASE_URL|VITE.*)$/;

function env(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !OF_THE_TEST_RUN.test(name)));
  return { ...own, ASTRO_TELEMETRY_DISABLED: '1', NO_COLOR: '1', FORCE_COLOR: '0', ...extra };
}

export function postbuild(sb: Sandbox): BuildStep {
  const r = spawnSync('npm', ['run', '--silent', 'postbuild'], { cwd: path.join(sb.dir, 'site'), env: env(), encoding: 'utf8' });
  return { name: 'postbuild', status: exitStatus(r.status, r.signal), output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function astroBuild(sb: Sandbox, options: BuildOptions): BuildStep {
  const bare = options.noVersionControl === true ? folderWithBrokenGit() : null;
  const astro = path.join(sb.dir, 'node_modules', 'astro', 'bin', 'astro.mjs');
  try {
    const r = spawnSync(process.execPath, ['--preserve-symlinks', '--preserve-symlinks-main', astro, 'build', '--config', 'astro.sandbox.ts'], {
      cwd: path.join(sb.dir, 'site'),
      env: env(bare === null ? {} : { PATH: `${bare}${path.delimiter}${process.env['PATH'] ?? ''}` }),
      encoding: 'utf8',
    });
    return { name: 'astro build', status: exitStatus(r.status, r.signal), output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  } finally {
    if (bare !== null) fs.rmSync(bare, { recursive: true, force: true });
  }
}

export function buildSite(sb: Sandbox, options: BuildOptions = {}): SiteBuild {
  const steps = [astroBuild(sb, options)];
  if (steps[0]?.status === 0) steps.push(postbuild(sb));
  return {
    status: steps.at(-1)?.status ?? 1,
    steps,
    output: steps.map((s) => `--- ${s.name} (exit ${s.status})\n${s.output}`).join('\n'),
  };
}
