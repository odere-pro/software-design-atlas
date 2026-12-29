import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { allowlistJson, LAYER_SETTINGS, layersTree, layerText, POINTER_TEXT, ROOT_LAYER, todoText } from '../lib/fixtures.js';
import { capture, expectFail, expectMisuse, expectPass, makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { ALLOWLIST, COMPONENT_MAX_LINES, findLayers, governedDirs, lineCount, longLines, scopeOf, spec } from './check-context-layers.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  layersTree(sb);
});
afterEach(() => sb.cleanup());

const findings = (err: string): string[] =>
  err
    .split('\n')
    .filter((l) => l.startsWith('[context-layers] FAIL '))
    .map((l) => l.slice('[context-layers] FAIL '.length));

const failures = async (args: string[] = []): Promise<string[]> => {
  const r = await sb.run(spec, args);
  expectFail(r);
  return findings(r.err);
};

const LONG = 'A line that two layers share, and that is well over sixty characters.';
const padTo = (text: string, lines: number): string => `${text}${'word\n'.repeat(lines - lineCount(text))}`;
const allow = (match: string): void => {
  sb.write(ALLOWLIST, allowlistJson([{ name: 'old', match, reason: 'goes at the cutover', owner: 'O', since: '2026-12-29' }] as never));
};

describe('a clean tree', () => {
  it('exits 0 with one stdout line and empty stderr', async () => {
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.err).toBe('');
    expect(r.out).toMatch(/^\[context-layers\] root \d+\/40 lines, 2 folders within 30, 0 component layers, 0 allowlist entries applied, \d+ links resolve$/);
  });

  it('is the real tree', async () => {
    const r = await capture(spec, [], REPO_ROOT);
    expect(r.status, r.output).toBe(0);
  });
});

describe('the settings', () => {
  it('are one finding when devkit.toml is missing or unreadable', async () => {
    sb.write('devkit.toml', LAYER_SETTINGS.replace('code = [".ts"]\n', ''));
    expect(await failures()).toEqual(['devkit.toml: has no readable one-line code']);
    sb.rm('devkit.toml');
    expect(await failures()).toEqual(['devkit.toml: is missing — the line limits and the feature roots are read from it']);
  });
});

describe('the root layer', () => {
  it('is one finding when missing', async () => {
    sb.rm('AGENTS.md');
    expect(await failures()).toEqual(['AGENTS.md: the root layer is missing (see docs/concepts/context-layering.md)']);
  });

  it('holds front matter, the layer table, live links and its limit', async () => {
    sb.write('AGENTS.md', padTo(`${ROOT_LAYER.replace('tags: [agents, root]', 'tags: [root]').replace('`docs/`', '`gone/*.md`, `docs/*.md`')}\n[x](nowhere.md)\n`, 41));
    expect(await failures()).toEqual([
      'AGENTS.md: the first tag is not agents',
      'AGENTS.md: the Where path gone/*.md does not exist',
      'AGENTS.md: dead link: (nowhere.md) resolves to nowhere.md, which does not exist',
      expect.stringMatching(/^AGENTS\.md: 41 lines, more than max_root_lines 40/),
    ]);
    sb.write('AGENTS.md', padTo(ROOT_LAYER, 40));
    expectPass(await sb.run(spec));
  });

  it('has a CLAUDE.md that only points to it', async () => {
    sb.write('CLAUDE.md', `${POINTER_TEXT}\nOne more rule.\n`);
    expect(await failures()).toEqual([expect.stringMatching(/^CLAUDE\.md: is not the pointer to the root layer/)]);
    sb.rm('CLAUDE.md');
    expect(await failures()).toHaveLength(1);
  });
});

describe('a governed directory', () => {
  it('needs both files, the day it appears', async () => {
    sb.mkdir('tests');
    expect(await failures()).toEqual(['tests/AGENTS.md: governed directory tests/ has no context layer (see docs/concepts/context-layering.md)']);
    sb.write('tests/AGENTS.md', layerText('tests'));
    expect(await failures()).toEqual(['tests/TODO.md: tests/ has no list of open items (see docs/concepts/context-layering.md)']);
  });

  it('is held to the shape, the limit, its links and one home per fact', async () => {
    sb.write('AGENTS.md', `${ROOT_LAYER}\n${LONG}\n`);
    sb.write('docs/AGENTS.md', padTo(layerText('docs', 'Why', `\n  ${LONG}\n[x](gone.md)\n`), 31));
    sb.write('docs/TODO.md', todoText('docs', [], 3));
    expect(await failures()).toEqual([
      'docs/AGENTS.md: no "## Why" heading',
      expect.stringMatching(/^docs\/AGENTS\.md: 31 lines, more than max_folder_lines 30/),
      'docs/AGENTS.md: dead link: (gone.md) resolves to docs/gone.md, which does not exist',
      `docs/AGENTS.md: line copied from the root layer — keep one copy and link to it: ${LONG}`,
      'docs/TODO.md: the bottom line says 3 open items, the table has 0',
    ]);
  });

  it('is never dot-prefixed or exempt, and a tree with none is one finding', async () => {
    for (const d of ['.github', 'tmp', 'node_modules', 'plans']) sb.write(`${d}/note.md`, 'x\n');
    expectPass(await sb.run(spec));
    expect(governedDirs(sb.dir)).toEqual(['docs', 'scripts']);
    sb.rm('docs');
    sb.rm('scripts');
    const r = await sb.run(spec);
    expectFail(r, 'no governed directory found');
  });
});

describe('a feature root', () => {
  const map = (rows: string): string => layerText('src', undefined, `\n| Feature | What it does | Imports |\n|---|---|---|\n${rows}`);
  const files = (rows: string): string => layerText('lib', undefined, `\n| File | What it holds |\n|---|---|\n${rows}`);

  beforeEach(() => {
    layersTree(sb, ['docs', 'scripts', 'tools']);
    sb.write('tools/src/lib/a.ts', 'export {};\n');
    sb.write('tools/src/AGENTS.md', map('| `lib` | Shares | none |\n'));
    sb.write('tools/src/lib/AGENTS.md', files('| `*.ts` | Code |\n'));
    sb.write('tools/src/lib/TODO.md', todoText('lib'));
  });

  it('passes with a map, a file table and no TODO.md of its own', async () => {
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toContain('5 folders within 30');
  });

  it('names a feature with no row and a file with no row', async () => {
    sb.write('tools/src/kb/AGENTS.md', layerText('kb'));
    sb.write('tools/src/kb/TODO.md', todoText('kb'));
    sb.write('tools/src/lib/AGENTS.md', files('| `b.ts` | Gone |\n'));
    expect(await failures()).toEqual([
      'tools/src/AGENTS.md: kb has no row in the feature map',
      'tools/src/lib/AGENTS.md: a.ts has no row in the file table',
      'tools/src/lib/AGENTS.md: the file table names b.ts, which does not exist',
    ]);
  });
});

describe('a component folder', () => {
  const layer = (omit = '', pad = 0): string =>
    `# Term\n${['Intent', 'Purpose', 'Gotchas', 'Tradeoffs']
      .filter((h) => h !== omit)
      .map((h) => `\n## ${h}\n\nTrue.\n`)
      .join('')}${'\nFiller.\n'.repeat(pad)}`;

  beforeEach(() => {
    layersTree(sb, ['docs', 'scripts', 'site']);
    sb.mkdir('site/src/components/Term');
  });

  it('keeps its CLAUDE.md with four filled headings and a line budget', async () => {
    expect(await failures()).toEqual(['site/src/components/Term/CLAUDE.md: folder site/src/components/Term/ has no component layer (see docs/concepts/context-layering.md)']);
    sb.write('site/src/components/Term/CLAUDE.md', layer());
    expectPass(await sb.run(spec));
    sb.write('site/src/components/Term/CLAUDE.md', layer('Gotchas', COMPONENT_MAX_LINES));
    expect(await failures(['site/src/components/Term/term.css'])).toEqual([
      `site/src/components/Term/CLAUDE.md: 47 lines, budget ${COMPONENT_MAX_LINES}`,
      'site/src/components/Term/CLAUDE.md: "Gotchas" is missing or empty — a component layer answers all four',
    ]);
  });
});

describe('placement', () => {
  it('fails a context file off the governed set, and says where the text goes', async () => {
    sb.write('docs/specs/CLAUDE.md', '# stray\n');
    sb.write('docs/specs/TODO.md', '# stray\n');
    expect(await failures()).toEqual([
      expect.stringMatching(/^docs\/specs\/CLAUDE\.md: only the root has a CLAUDE\.md/),
      expect.stringMatching(/^docs\/specs\/TODO\.md: a context file belongs at the root/),
    ]);
    expect(findLayers(sb.dir)).toEqual(['AGENTS.md', 'CLAUDE.md', 'docs/AGENTS.md', 'docs/specs/CLAUDE.md', 'scripts/AGENTS.md']);
  });

  it('skips installed code, output, the root scratch folder and second checkouts', async () => {
    for (const d of ['tmp', 'node_modules/x', 'docs/dist', '.claude/worktrees/w1/docs']) sb.write(`${d}/CLAUDE.md`, '# x\n');
    expectPass(await sb.run(spec));
    sb.write('docs/tmp/CLAUDE.md', '# a nested tmp is ordinary\n');
    expect(await failures()).toHaveLength(1);
  });

  it('excuses the place an entry names, never the links, and fails an entry that excuses nothing', async () => {
    sb.write('docs/specs/AGENTS.md', '# kept\n');
    allow('docs/*/AGENTS.md');
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toContain('1 allowlist entry applied');
    sb.write('docs/specs/AGENTS.md', '# kept\n\n[x](gone.md)\n');
    expect(await failures()).toEqual(['docs/specs/AGENTS.md: dead link: (gone.md) resolves to docs/specs/gone.md, which does not exist']);
    sb.rm('docs/specs');
    expect(await failures()).toEqual([expect.stringContaining(`${ALLOWLIST}: entry "old" excuses nothing`)]);
    sb.rm(ALLOWLIST);
    expect(await failures()).toEqual([expect.stringContaining(`${ALLOWLIST}: is missing`)]);
  });
});

describe('a narrowed run', () => {
  it('checks only the folder governing the path, and skips the placement walk', async () => {
    sb.write('docs/AGENTS.md', layerText('docs', 'How'));
    sb.write('scripts/deep/CLAUDE.md', '# stray\n');
    const r = await sb.run(spec, ['scripts/build.mjs']);
    expectPass(r);
    expect(r.out).toBe('[context-layers] 1 folder(s) in scope, 0 links resolve');
    expect(await failures(['docs/page.md'])).toEqual(['docs/AGENTS.md: no "## How" heading']);
    expect(await failures([ALLOWLIST])).toHaveLength(2);
  });

  it('is misuse when no folder governs the path', async () => {
    const before = sb.snapshot();
    expectMisuse(await sb.run(spec, ['README.md']));
    expect(sb.snapshot()).toEqual(before);
  });

  it('maps a path to the deepest folder', () => {
    const folders = ['docs', 'tools', 'tools/src', 'tools/src/lib'];
    expect(scopeOf(folders, ['TODO.md', './docs/a.md', 'tools/src/lib/x.ts', 'tools/'])).toEqual(new Set(['', 'docs', 'tools/src/lib', 'tools']));
    expect(scopeOf(folders, ['devkit.toml'])).toBe('whole');
    expect(scopeOf(folders, ['plans/x.md'])).toBeNull();
  });
});

describe('longLines', () => {
  it('trims before it measures', () => {
    expect(longLines(`   ${'x'.repeat(60)}   \n${'y'.repeat(59)}\n`)).toEqual(new Set(['x'.repeat(60)]));
  });
});
