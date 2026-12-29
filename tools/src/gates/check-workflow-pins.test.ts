/**
 * An unpinned reference has to fail with the file and line, and a pinned one,
 * a local action and a comment have to pass.
 */

import { afterEach, beforeEach, describe, it } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { spec } from './check-workflow-pins.js';

const SHA = 'a'.repeat(40);
const DIGEST = `sha256:${'b'.repeat(64)}`;

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => sb.cleanup());

const workflow = (...lines: string[]): void => {
  sb.write('.github/workflows/ci.yml', `jobs:\n  a:\n    steps:\n${lines.map((l) => `      ${l}`).join('\n')}\n`);
};

describe('check-workflow-pins', () => {
  it('passes pinned actions, a pinned image, a local action and a commented-out floating tag', async () => {
    workflow(
      `- uses: actions/checkout@${SHA} # v4.4.0`,
      '- uses: ./.github/actions/local',
      `- uses: docker://alpine:3.20@${DIGEST}`,
      '# uses: actions/checkout@v4',
      `  image: ollama/ollama:0.40.15@${DIGEST}`,
    );
    expectPass(await sb.run(spec));
  });

  it('names the file and line of a floating uses', async () => {
    workflow(`- uses: actions/checkout@${SHA} # v4.4.0`, '- uses: actions/setup-node@v4');
    expectFail(await sb.run(spec), /ci\.yml:5: .*actions\/setup-node@v4/);
  });

  it('rejects a SHA with no version comment', async () => {
    workflow(`- uses: actions/checkout@${SHA}`);
    expectFail(await sb.run(spec), 'no "# vX.Y.Z" comment');
  });

  it('rejects an image with no digest', async () => {
    workflow('image: ollama/ollama', `image: ollama/ollama:0.40.15`);
    const r = await sb.run(spec);
    expectFail(r, /ci\.yml:4: image "ollama\/ollama"/);
    expectFail(r, /ci\.yml:5: image "ollama\/ollama:0\.40\.15"/);
  });

  it('rejects a docker:// action with no digest', async () => {
    workflow('- uses: docker://alpine');
    expectFail(await sb.run(spec), 'docker action');
  });

  it('exits 2 on an unknown flag', async () => {
    expectMisuse(await sb.run(spec, ['--bogus']));
  });
});
