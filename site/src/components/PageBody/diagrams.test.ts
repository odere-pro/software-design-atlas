import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DiagramCache, diagramKey, settle } from './diagrams';

const draw = vi.hoisted(() => vi.fn());
vi.mock('mermaid-isomorphic', () => ({ createMermaidRenderer: () => draw }));

const svgOf = (id: string, width = 1000): string =>
  `<svg id="${id}" style="max-width: ${String(width)}px;" aria-labelledby="${id}-title">` +
  `<style>#${id}{fill:red;}#${id} .label&gt;tspan{fill:blue;}#${id} [id$="${id}-arrow"]{x:y;}</style>` +
  `<marker id="${id}-arrow"/><path marker-end="url(#${id}-arrow)"/></svg>`;

const drawn = (codes: readonly string[]) =>
  Promise.resolve(
    codes.map((_, i) => ({
      status: 'fulfilled',
      value: { id: `m-${String(i)}`, svg: svgOf(`m-${String(i)}`) },
    })),
  );

describe('diagramKey', () => {
  it('is the same for the same code and differs for other code', () => {
    expect(diagramKey('a')).toBe(diagramKey('a'));
    expect(diagramKey('a')).not.toBe(diagramKey('b'));
  });
});

describe('settle', () => {
  const diagram = settle(svgOf('m-1'), 'm-1', 'abc');

  it('takes the styles out of the SVG and gives its ids the key of the diagram', () => {
    expect(diagram.svg).not.toContain('<style>');
    expect(diagram.svg).toContain(`data-diagram="${diagram.style}"`);
    expect(diagram.svg).toContain('id="d-abc"');
    expect(diagram.svg).toContain('aria-labelledby="d-abc-title"');
    expect(diagram.svg).toContain('url(#d-abc-arrow)');
  });

  it('scopes the styles to the diagram and restores each child combinator', () => {
    const own = `[data-diagram='${diagram.style}']`;
    expect(diagram.css).toContain(`${own}{fill:red;}`);
    expect(diagram.css).toContain(`${own} .label>tspan{fill:blue;}`);
    expect(diagram.css).not.toContain('&gt;');
    expect(diagram.css).not.toContain('m-1');
  });

  it('keeps a diagram at 70% of its width or more, so its text stays legible', () => {
    expect(diagram.svg).toContain('max-width: 1000px; min-width: 700px;');
  });

  it('gives two diagrams with the same styles one style name', () => {
    expect(settle(svgOf('m-2', 400), 'm-2', 'def').style).toBe(diagram.style);
    expect(settle(svgOf('m-2', 400), 'm-2', 'def').css).toBe(diagram.css);
  });

  it('does not take m-12 for m-1', () => {
    expect(settle('<svg><g id="m-12"/></svg>', 'm-1', 'k').svg).toContain('id="m-12"');
  });
});

describe('DiagramCache', () => {
  let dir = '';
  beforeEach(() => {
    dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-diagrams-')), 'cache');
    draw.mockReset().mockImplementation(drawn);
  });
  afterEach(() => {
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  });

  it('draws each code one time, and reads it from the disk after that', async () => {
    const first = new DiagramCache(dir);
    await first.draw(['a', 'b', 'a']);
    await first.draw(['a']);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(draw.mock.calls[0]?.[0]).toEqual(['a', 'b']);
    expect(first.styles().size).toBe(1);

    const second = new DiagramCache(dir);
    await second.draw(['b']);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(second.get('b')).toEqual(first.get('b'));
    expect(fs.readdirSync(dir).sort()).toEqual(
      ['a', 'b'].map((code) => `${diagramKey(code)}.json`).sort(),
    );
  });

  it('draws in batches of 60', async () => {
    await new DiagramCache(dir).draw(Array.from({ length: 61 }, (_, i) => `code ${String(i)}`));
    expect(draw.mock.calls.map(([codes]) => (codes as string[]).length)).toEqual([60, 1]);
  });

  it('stops with the code of a diagram that does not draw', async () => {
    draw.mockResolvedValue([{ status: 'rejected', reason: new Error('parse error') }]);
    await expect(new DiagramCache(dir).draw(['bad code'])).rejects.toThrow(/parse error\nbad code/);
  });

  it('stops when a page asks for a diagram that was not drawn', () => {
    expect(() => new DiagramCache(dir).get('a')).toThrow('not drawn before its page');
  });
});
