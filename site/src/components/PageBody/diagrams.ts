import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { createMermaidRenderer } from 'mermaid-isomorphic';

import { DIAGRAM_CONFIG } from './diagram-theme';

export interface Diagram {
  readonly svg: string;
  readonly css: string;
  readonly style: string;
}

const BATCH = 60;
const READABLE = 0.7;
const OWN = '\u0000';

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 10);

const { version } = createRequire(import.meta.url)('mermaid/package.json') as { version: string };

const CONFIG_KEY = JSON.stringify([DIAGRAM_CONFIG, READABLE, version]);

export const diagramKey = (code: string): string => hash(`${CONFIG_KEY}\n${code}`);

const WIDTH = /max-width:\s*([\d.]+)px;?/;

const STYLE = /<style>([\s\S]*?)<\/style>/;

export function settle(svg: string, id: string, key: string): Diagram {
  const own = new RegExp(`${id}(?![0-9])`, 'g');
  const css = (STYLE.exec(svg)?.[1] ?? '')
    .replaceAll('&gt;', '>')
    .replace(new RegExp(`#${id}(?![\\w-])`, 'g'), OWN)
    .replace(own, OWN);
  const style = `diagram-${hash(css)}`;
  return {
    svg: svg
      .replace(STYLE, '')
      .replace(own, `d-${key}`)
      .replace(
        WIDTH,
        (_, width: string) =>
          `max-width: ${width}px; min-width: ${String(Math.round(Number(width) * READABLE))}px;`,
      )
      .replace(/<svg\b/, `<svg data-diagram="${style}"`),
    css: css.split(OWN).join(`[data-diagram='${style}']`),
    style,
  };
}

const drawAll = createMermaidRenderer();

export class DiagramCache {
  private readonly held = new Map<string, Diagram>();

  constructor(private readonly dir: string) {}

  async draw(codes: readonly string[]): Promise<void> {
    const wanted = new Map(codes.map((code) => [diagramKey(code), code]));
    const missing = [...wanted].filter(([key]) => !this.held.has(key) && !this.read(key));
    fs.mkdirSync(this.dir, { recursive: true });
    for (let at = 0; at < missing.length; at += BATCH) {
      const batch = missing.slice(at, at + BATCH);
      const results = await drawAll(
        batch.map(([, code]) => code),
        { mermaidConfig: DIAGRAM_CONFIG },
      );
      results.forEach((result, i) => {
        const [key, code] = batch[i];
        if (result.status === 'rejected')
          throw new Error(`a diagram does not draw: ${String(result.reason)}\n${code}`);
        this.keep(key, settle(result.value.svg, result.value.id, key));
      });
    }
  }

  get(code: string): Diagram {
    const diagram = this.held.get(diagramKey(code));
    if (diagram === undefined) throw new Error(`a diagram was not drawn before its page:\n${code}`);
    return diagram;
  }

  styles(): Map<string, string> {
    return new Map([...this.held.values()].map(({ style, css }) => [style, css]));
  }

  private read(key: string): boolean {
    const file = path.join(this.dir, `${key}.json`);
    if (!fs.existsSync(file)) return false;
    this.held.set(key, JSON.parse(fs.readFileSync(file, 'utf8')) as Diagram);
    return true;
  }

  private keep(key: string, diagram: Diagram): void {
    const file = path.join(this.dir, `${key}.json`);
    const partial = `${file}.${String(process.pid)}`;
    fs.writeFileSync(partial, JSON.stringify(diagram));
    fs.renameSync(partial, file);
    this.held.set(key, diagram);
  }
}
