import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { fileHits, literals, PROGRAM, ROOT, spec, styleOf, valuesOnly } from './check-site-tokens.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => sb.cleanup());

const lines = (css: string): number[] => literals(css).map((hit) => hit.line);

describe('a colour literal', () => {
  it('is a hex colour or a colour function in a value', () => {
    expect(lines('a { color: #fff; }\nb { color: #A1B2C3D4; }\nc { color: rgb(1 2 3); }\nd { color: OKLCH(50% 0 0); }')).toEqual([1, 2, 3, 4]);
    expect(literals('a { color: hsl (1 2% 3%); }')[0]?.what).toContain('`hsl(…)` is a colour literal');
  });

  it('is not an id selector, a comment, a string, an address or a token', () => {
    expect(lines('#fff { color: var(--ui-color-text); }\n/* #fff */\na::after { content: "#fff"; }\nb { mask: url(#abc); }')).toEqual([]);
  });

  it('is found in an at-rule, in a nested rule and in a custom property', () => {
    expect(lines('@import "x" supports(color: #fff);\n@media print { a { --x: #fff; } }\n{ stray }')).toEqual([1, 2]);
    expect(valuesOnly('a { b }')).toBe('  {   }');
  });
});

describe('a file of the site', () => {
  it('is read for its styles only in an Astro component: a style element and a style attribute', () => {
    const astro = '<p title="#fff">#fff</p>\n<b style="color: #000">x</b>\n<style>\n  a { color: #111; }\n</style>\n';
    expect(fileHits('x.astro', astro).map((hit) => hit.line)).toEqual([2, 4]);
    expect(styleOf(astro)).toHaveLength(astro.length);
    expect(fileHits('x.ts', "const colour = '#fff';")).toEqual([]);
  });

  it('is named for a variable of the old theme and for a class of the kit', () => {
    expect(fileHits('x.css', 'a { color: var(--sl-color-text); gap: var(--kb-gap); }\n.ui-card { margin: 0; }')).toMatchObject([
      { line: 1, what: expect.stringContaining('`--sl-color-text` is a variable of the old theme') },
      { line: 1, what: expect.stringContaining('`--kb-gap`') },
      { line: 2, what: expect.stringContaining('`.ui-card` selects a class of the kit') },
    ]);
    expect(fileHits('x.ts', "root.closest('.ui-section')")).toHaveLength(1);
  });
});

describe('the gate', () => {
  const clean = (): void => {
    sb.write(`${ROOT}/styles/site.css`, '.atlas { color: var(--ui-color-text); }\n');
    sb.write(`${ROOT}/a.test.ts`, "'.ui-card'");
    sb.write(`${ROOT}/a-fixture.ts`, "'.ui-card'");
    sb.write(`${ROOT}/note.md`, '.ui-card #fff');
  };

  it('passes the sources of the site, less the tests and what is no source', async () => {
    clean();
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe('[site-tokens] 1 source files under site/src: no colour literal, no variable of the old theme, no selector on a class of the kit');
  });

  it('names a finding at its line, and reads only the files it is given', async () => {
    clean();
    sb.write(`${ROOT}/b.css`, '\na { color: #fff; }\n');
    expectFail(await sb.run(spec), 'site/src/b.css:2: `#fff` is a colour literal');
    expectPass(await sb.run(spec, [`${ROOT}/styles/site.css`]));
    sb.write(PROGRAM, '');
    expectFail(await sb.run(spec, [PROGRAM]), 'site/src/b.css:2');
  });

  it('is a finding with no site to read, and a misuse with a file that does not exist or an unknown flag', async () => {
    expectFail(await sb.run(spec), 'site/src does not exist');
    clean();
    expectMisuse(await sb.run(spec, ['site/src/none.css']));
    expectMisuse(await sb.run(spec, ['--nope']));
  });
});
