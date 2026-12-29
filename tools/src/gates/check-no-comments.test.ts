import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { commentsOf } from '../lib/comments.js';
import { blocksOf, HELD, isAllowed, LICENCES, spec } from './check-no-comments.js';

const CLEAN: Readonly<Record<string, string>> = {
  '.claude/hooks/guard.sh': '#!/usr/bin/env bash\necho "a # b"\n',
  '.githooks/pre-commit': '#!/usr/bin/env bash\nexit 0\n',
  '.github/workflows/a.yml': 'on: push\n',
  Makefile: 'HELP_a := Do a\na:\n\t@echo a\n',
  'scripts/kb.mjs': "#!/usr/bin/env node\nconst url = 'https://example.com';\n",
  'site/src/a.ts': 'export const a = 1;\n',
  'tools/src/b.ts': 'export const b = 2;\n',
  'tests/run.sh': '#!/usr/bin/env bash\ncat <<EOF\n# not a comment\nEOF\n',
};

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  for (const [file, text] of Object.entries(CLEAN)) sb.write(file, text);
});
afterEach(() => sb.cleanup());

describe('no-comments', () => {
  it('passes a tree with no comment, and a # or // in a string is none', async () => {
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toContain('[no-comments] 0 comments in 8 code files of 8 held paths');
  });

  it('names the file and the first line of a block, one finding a block', async () => {
    sb.write('scripts/kb.mjs', 'const a = 1;\n// why\n//  and more\nconst b = 2; // beside\n');
    const r = await sb.run(spec);
    expectFail(r, 'scripts/kb.mjs:2: comment "// why // and more"');
    expect(r.err).toContain('scripts/kb.mjs:4: comment "// beside"');
    expect(r.err.match(/FAIL scripts\/kb\.mjs/g)).toHaveLength(2);
    expect(r.err).toContain('AGENTS.md');
    expect(r.err).toContain('TODO.md');
  });

  it('cuts a long comment in the finding', async () => {
    sb.write('Makefile', `# ${'word '.repeat(40)}\na:\n\t@echo a\n`);
    expectFail(await sb.run(spec), 'wor…"');
  });

  it('reads a file that git does not track yet, and skips one that is deleted', async () => {
    sb.commit('base');
    sb.rm('scripts/kb.mjs');
    sb.write('scripts/new.sh', '# fresh\necho\n');
    const r = await sb.run(spec);
    expectFail(r, 'scripts/new.sh:1: comment "# fresh"');
    expect(r.err).not.toContain('kb.mjs');
  });

  it('leaves files with no code reader, and paths that are not held', async () => {
    sb.write('.claude/skills/a/SKILL.md', '<!-- a note -->\n');
    sb.write('plans/a.ts', '// not held\n');
    expectPass(await sb.run(spec));
  });

  it('fails when a held path has no code file, so a moved folder cannot pass', async () => {
    sb.rm('tests/run.sh');
    sb.write('tests/AGENTS.md', '# tests\n');
    expectFail(await sb.run(spec), 'HELD names "tests/", which holds no code file to read');
  });

  it('refuses an argument', async () => {
    expectMisuse(await sb.run(spec, ['scripts/kb.mjs']));
  });

  it('allows the licence note it lists, and no other words above it', async () => {
    const { file, opens } = LICENCES[0] as (typeof LICENCES)[number];
    sb.write(file, `#!/usr/bin/env node\n${opens}\n// more\nexport {};\n`);
    expectPass(await sb.run(spec));
    sb.write(file, `#!/usr/bin/env node\n// mine\n${opens}\nexport {};\n`);
    expectFail(await sb.run(spec), 'comment "// mine');
  });

  it('holds this repository clean, and each licence note is still there', () => {
    for (const { file, opens } of LICENCES) {
      expect(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')).toContain(opens);
    }
    for (const held of HELD) expect(fs.existsSync(path.join(REPO_ROOT, held)), held).toBe(true);
  });
});

describe('isAllowed', () => {
  const only = (file: string, text: string): boolean => {
    const [block] = blocksOf(text, commentsOf(file, text) ?? []);
    if (block === undefined) throw new Error('no comment');
    return isAllowed(file, block);
  };

  it('keeps the version beside a pinned action, in a workflow only', () => {
    const uses = '      - uses: actions/checkout@abc # v4.2.0\n';
    expect(only('.github/workflows/validate.yml', uses)).toBe(true);
    expect(only('.claude/a.yml', uses)).toBe(false);
    expect(only('.github/workflows/validate.yml', 'a: 1 # because\n')).toBe(false);
  });

  it('keeps a reference directive, and not one with a remark under it', () => {
    expect(only('a.ts', '/// <reference types="astro/client" />\n')).toBe(true);
    expect(only('a.ts', '/// <reference types="astro/client" />\n// why\n')).toBe(false);
  });
});
