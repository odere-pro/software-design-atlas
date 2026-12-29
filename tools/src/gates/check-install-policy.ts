/**
 * Hold dependency install scripts to the policy that keeps third-party code
 * from running at install time.
 *
 * `make install` runs `npm ci --ignore-scripts`, so no dependency's
 * preinstall, install or postinstall runs on a laptop or in CI. npm never
 * reads the `allowScripts` key of the root package.json; it is the record of
 * the decision, and this gate is what keeps the record true:
 *
 *   every `npm ci` in the Makefile         →  carries --ignore-scripts
 *   every lockfile package with a script   →  `allowScripts.<name>` is false
 *   `//allowScripts`                        →  a string saying why they stay off
 *   every .npmrc at root, tools/, site/    →  never sets ignore-scripts=false
 *
 * The flag, not an `.npmrc`, is the policy: site/package.json runs its
 * generators from `predev`/`prebuild` lifecycle scripts, which a repo-wide
 * `ignore-scripts=true` would skip without a word.
 *
 * Usage: check-install-policy   (takes no arguments)
 */

import fs from 'node:fs';
import path from 'node:path';

import { main, type GateContext, type GateSpec } from '../lib/gate.js';

const MAKEFILE = 'Makefile';
const LOCK = 'package-lock.json';
const MANIFEST = 'package.json';
const NPMRC_DIRS = ['', 'tools', 'site'];

function readJson(ctx: GateContext, file: string): Record<string, unknown> | null {
  const abs = path.join(ctx.root, file);
  if (!fs.existsSync(abs)) {
    ctx.fail(file, 'is missing');
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8')) as Record<string, unknown>;
  } catch (e) {
    ctx.fail(file, `is not valid JSON: ${(e as Error).message}`);
    return null;
  }
}

function checkMakefile(ctx: GateContext): void {
  const abs = path.join(ctx.root, MAKEFILE);
  if (!fs.existsSync(abs)) {
    ctx.fail(MAKEFILE, 'is missing — the install recipe lives there');
    return;
  }
  let seen = 0;
  fs.readFileSync(abs, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (!line.startsWith('\t') || !/\bnpm ci\b/.test(line)) return;
      seen += 1;
      if (!/\s--ignore-scripts\b/.test(line)) {
        ctx.fail(MAKEFILE, '`npm ci` has no --ignore-scripts, so a dependency install script would run', i + 1);
      }
    });
  if (seen === 0) ctx.fail(MAKEFILE, 'has no `npm ci` recipe line to hold to --ignore-scripts');
}

/** Package names in the lockfile that declare an install script. */
function scriptPackages(lock: Record<string, unknown>): string[] {
  const packages = (lock.packages ?? {}) as Record<string, { hasInstallScript?: boolean }>;
  const names = new Set<string>();
  for (const [key, meta] of Object.entries(packages)) {
    if (meta.hasInstallScript !== true || !key.includes('node_modules/')) continue;
    names.add(key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length));
  }
  return [...names].sort();
}

function checkAllowScripts(ctx: GateContext): number {
  const lock = readJson(ctx, LOCK);
  const manifest = readJson(ctx, MANIFEST);
  if (lock === null || manifest === null) return 0;
  const names = scriptPackages(lock);
  const allow = manifest.allowScripts;
  const table = typeof allow === 'object' && allow !== null ? (allow as Record<string, unknown>) : {};
  for (const name of names) {
    if (!(name in table)) {
      ctx.fail(MANIFEST, `allowScripts has no entry for ${name}, which has an install script — add "${name}": false`);
    } else if (table[name] !== false) {
      ctx.fail(MANIFEST, `allowScripts.${name} is not false — an install script must stay off`);
    }
  }
  if (names.length > 0) {
    const reason = manifest['//allowScripts'];
    if (typeof reason !== 'string' || reason.trim() === '') {
      ctx.fail(MANIFEST, '"//allowScripts" is missing or empty — state why the install scripts are not needed');
    }
  }
  return names.length;
}

function checkNpmrc(ctx: GateContext): void {
  for (const dir of NPMRC_DIRS) {
    const rel = path.posix.join(dir, '.npmrc');
    const abs = path.join(ctx.root, rel);
    if (!fs.existsSync(abs)) continue;
    fs.readFileSync(abs, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (/^\s*ignore-scripts\s*=\s*false\s*$/i.test(line)) {
          ctx.fail(rel, 'sets ignore-scripts=false, which undoes the install policy', i + 1);
        }
      });
  }
}

export const spec: GateSpec = {
  name: 'install-policy',
  usage: 'usage: check-install-policy   (takes no arguments: npm ci runs with --ignore-scripts and every install script is listed off)',
  run(ctx: GateContext): string {
    checkMakefile(ctx);
    const n = checkAllowScripts(ctx);
    checkNpmrc(ctx);
    return `[install-policy] npm ci ignores scripts; ${n} dependencies with an install script are listed off`;
  },
};

main(spec, import.meta.url);
