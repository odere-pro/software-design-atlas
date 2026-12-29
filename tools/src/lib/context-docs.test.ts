import { describe, expect, it } from 'vitest';

import {
  agentsProblems,
  frontProblems,
  headingFilled,
  indexProblems,
  isContextFile,
  levelProblems,
  outsideFences,
  readDevkit,
  tableUnder,
  todoProblems,
} from './context-docs.js';
import { layerText, LAYER_SETTINGS, ROOT_LAYER, todoText } from './fixtures.js';

describe('isContextFile', () => {
  it('knows the three names at any depth, and no other', () => {
    expect(['AGENTS.md', 'docs/TODO.md', 'a/b/CLAUDE.md'].map(isContextFile)).toEqual([true, true, true]);
    expect(['docs/NOT-AGENTS.md', 'AGENTS.md/x.md', 'README.md'].map(isContextFile)).toEqual([false, false, false]);
  });
});

describe('readDevkit', () => {
  it('reads the limits and the lists', () => {
    expect(readDevkit(LAYER_SETTINGS)).toEqual({ roots: ['tools/src'], code: ['.ts'], rootLines: 40, folderLines: 30 });
  });

  it('names each key it cannot read', () => {
    expect(readDevkit('roots = [1]\ncode = [oops]\nmax_root_lines = x\nmax_folder_lines = 5\n')).toEqual({
      missing: ['roots', 'code', 'max_root_lines'],
    });
    expect(readDevkit('')).toEqual({ missing: ['roots', 'code', 'max_root_lines', 'max_folder_lines'] });
  });
});

describe('outsideFences and headingFilled', () => {
  it('blank a fence up to a closing run of its own character, at least as long', () => {
    const text = ['a', '````md', '```', '~~~', '````', 'b', '~~~', 'c', '~~~~', 'd'].join('\n');
    expect(outsideFences(text).split('\n')).toEqual(['a', '', '', '', '', 'b', '', '', '', 'd']);
  });

  it('tell a missing heading from an empty one', () => {
    const re = /^#{1,6}[ \t]+Gotchas\b/;
    expect(headingFilled('# A\n', re)).toBeNull();
    expect(headingFilled('## Gotchas\n\n<!-- q\n  more -->\n## Next\nx\n', re)).toBe(false);
    expect(headingFilled('## Gotchas\n<!-- q -->\n## Gotchas\nOne.\n', re)).toBe(true);
    expect(headingFilled('## Gotchas\n### Sub\nOne.\n', re)).toBe(true);
  });
});

describe('frontProblems', () => {
  const block = (d: string, t: string, s: string): string => `---\ndescription: ${d}\ntags: ${t}\ntimestamp: ${s}\n---\n\nx\n`;
  const TIME = '2026-12-29T12:00:00Z';

  it('passes a block of the three keys', () => {
    expect(frontProblems(block('"A thing."', '[agents, root]', TIME), 'agents')).toEqual([]);
  });

  it('names a missing block, a wrong key and each wrong value', () => {
    expect(frontProblems('# x\n', 'agents')).toEqual(['no front matter block, or line 1 is not ---']);
    expect(frontProblems('---\ndescription: "A."\n', 'agents')).toEqual(['no front matter block, or line 1 is not ---']);
    expect(frontProblems('---\ntags\n---\n', 'agents')).toEqual(['the front matter keys are not description, tags and timestamp in this order']);
    expect(frontProblems(block('"No period"', '[agents,root]', 'today'), 'agents')).toHaveLength(3);
    expect(frontProblems(block('"A."', '[agents, root]', TIME), 'todo')).toEqual(['the first tag is not todo']);
  });
});

describe('agentsProblems', () => {
  it('passes the shape and names each missing part', () => {
    expect(agentsProblems(layerText('a/docs'), 'docs')).toEqual([]);
    expect(agentsProblems(layerText('docs', 'bottom'), 'other')).toEqual(['the first heading is not "# other"', 'no line starts with **Bottom line:**']);
    expect(agentsProblems(layerText('docs', 'Why'), 'docs')).toEqual(['no "## Why" heading']);
    expect(agentsProblems(layerText('docs', 'How', '\n## How\n\n<!-- q -->\n'), 'docs')).toEqual(['the "## How" heading is empty']);
  });
});

describe('todoProblems', () => {
  it('passes an empty list and a counted one', () => {
    expect(todoProblems(todoText('docs'), 'docs')).toEqual([]);
    expect(todoProblems(todoText('docs', ['| A | B | The owner |']), 'docs')).toEqual([]);
  });

  it('names a wrong count, a short row, a missing count and a missing table', () => {
    expect(todoProblems(todoText('docs', ['| A | B |'], 2), 'docs')).toEqual([
      'table row 1 does not fill the three columns',
      'the bottom line says 2 open items, the table has 1',
    ]);
    expect(todoProblems(todoText('docs').replace(/^\*\*Bottom.*$/m, ''), 'docs')).toHaveLength(1);
    expect(todoProblems(todoText('docs').replace('| Item |', '| Thing |'), 'x')).toEqual([
      'the first heading is not "# TODO: x"',
      'no table with the head | Item | Why it is open | Who decides |',
    ]);
  });
});

describe('levelProblems', () => {
  it('passes the root table, and names a missing table, row, column and path', () => {
    const all = (): boolean => true;
    expect(levelProblems(ROOT_LAYER, all)).toEqual([]);
    expect(levelProblems(ROOT_LAYER, (p) => p !== 'docs')).toEqual(['the Where path docs does not exist'].slice(1));
    expect(levelProblems(ROOT_LAYER, (p) => p !== 'docs/AGENTS.md')).toEqual(['the Where path docs/AGENTS.md does not exist']);
    expect(levelProblems('# x\n', all)).toEqual(['no "Context layers" heading with a layer table']);
    expect(levelProblems(ROOT_LAYER.replace(/^\| L3.*\n/m, ''), all)).toEqual(['the layer table rows are not L0, L1, L2, L3 and L4 in this order']);
    expect(levelProblems(ROOT_LAYER.replace('| Where |', '| Place |'), all)).toEqual(['the layer table has no Where column']);
  });
});

describe('indexProblems', () => {
  const table = '| File | What it holds |\n|---|---|\n| `a.ts`, `b-*.ts` | Code |\n| `golden/` | Data |\n\nAfter.\n';

  it('covers each file with a name or a glob, and names what neither side has', () => {
    expect(indexProblems(table, 'file table', ['a.ts', 'b-1.ts'], ['a.ts', 'b-1.ts', 'golden'])).toEqual([]);
    expect(indexProblems(table, 'file table', ['a.ts', 'c.ts'], ['a.ts', 'c.ts', 'golden'])).toEqual([
      'c.ts has no row in the file table',
      'the file table names b-*.ts, which does not exist',
    ]);
  });

  it('asks for a table only when there is something to list', () => {
    expect(indexProblems('# x\n', 'feature map', [])).toEqual([]);
    expect(indexProblems('# x\n', 'feature map', ['a'])).toEqual(['no feature map with the head | Feature | What it does | Imports |']);
  });

  it('reads a table that ends the file', () => {
    expect(tableUnder(['| A |', '|---|', '| 1 |'], ['A'])).toEqual([['1']]);
  });
});
