/**
 * The policy has three ways to rot: the flag leaves the Makefile, a new
 * dependency brings an install script nobody listed, or an .npmrc turns
 * scripts back on.
 */

import { afterEach, beforeEach, describe, it } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { spec } from './check-install-policy.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  tree();
});
afterEach(() => sb.cleanup());

const MAKEFILE = 'install:\n\t@npm ci --ignore-scripts 1>&2\n';

function tree(opts: { make?: string; lock?: string[]; allow?: Record<string, unknown>; reason?: unknown } = {}): void {
  sb.write('Makefile', opts.make ?? MAKEFILE);
  const packages: Record<string, unknown> = { '': {} };
  for (const n of opts.lock ?? ['esbuild']) packages[`node_modules/${n}`] = { hasInstallScript: true };
  packages['node_modules/plain'] = {};
  sb.write('package-lock.json', JSON.stringify({ packages }));
  sb.write(
    'package.json',
    JSON.stringify({
      '//allowScripts': opts.reason === undefined ? 'The binary ships as a platform package.' : opts.reason,
      allowScripts: opts.allow ?? { esbuild: false },
    }),
  );
}

describe('check-install-policy', () => {
  it('passes with the flag, every script package listed off and no override', async () => {
    expectPass(await sb.run(spec));
  });

  it('fails a Makefile npm ci without --ignore-scripts, naming the line', async () => {
    tree({ make: 'install:\n\t@npm ci 1>&2\n' });
    expectFail(await sb.run(spec), /Makefile:2: .*--ignore-scripts/);
  });

  it('fails a lockfile package with an install script that allowScripts does not list', async () => {
    tree({ lock: ['esbuild', 'fsevents'] });
    expectFail(await sb.run(spec), 'no entry for fsevents');
  });

  it('fails an allowScripts entry that is not false', async () => {
    tree({ allow: { esbuild: true } });
    expectFail(await sb.run(spec), 'allowScripts.esbuild is not false');
  });

  it('fails when the reason is missing', async () => {
    tree({ reason: '' });
    expectFail(await sb.run(spec), '"//allowScripts"');
  });

  it('fails an .npmrc that turns scripts back on', async () => {
    sb.write('site/.npmrc', 'ignore-scripts=false\n');
    expectFail(await sb.run(spec), /site\/\.npmrc:1:/);
  });

  it('exits 2 on an unknown flag', async () => {
    expectMisuse(await sb.run(spec, ['--bogus']));
  });
});
