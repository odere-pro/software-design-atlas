import fs from 'node:fs';
import path from 'node:path';

import { gitFiles } from '../lib/exec.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { indentOf, mdLines } from '../lib/md-lines.js';

export const NAME = 'mermaid-parse';

export const SCOPE = ['docs/*.md', 'docs/**/*.md'];

export interface Fence {
  readonly line: number;
  readonly source: string;
}

const OPEN = /^[ \t]*(`{3,}|~{3,})[ \t]*(\S*)/;

export function fencesOf(text: string): Fence[] {
  const out: Fence[] = [];
  let open: { char: string; length: number; indent: number; line: number; mermaid: boolean; body: string[] } | null = null;
  const done = (): void => {
    if (open?.mermaid === true) out.push({ line: open.line, source: open.body.join('\n') });
    open = null;
  };
  for (const l of mdLines(text)) {
    if (open === null) {
      if (l.zone !== 'fence') continue;
      const m = OPEN.exec(l.text) as RegExpExecArray;
      const run = m[1] as string;
      open = { char: run[0] as string, length: run.length, indent: indentOf(l.text), line: l.no + 1, mermaid: m[2] === 'mermaid', body: [] };
      continue;
    }
    const close = new RegExp(`^[ \\t]*${open.char === '`' ? '`' : '~'}{${String(open.length)},}[ \\t]*$`);
    if (close.test(l.text)) {
      done();
      continue;
    }
    open.body.push(l.text.slice(Math.min(open.indent, indentOf(l.text))));
  }
  done();
  return out;
}

export function describe(err: unknown): { what: string; at: number | null } {
  const msg = err instanceof Error ? err.message : String(err);
  const first = (msg.split('\n', 1)[0] as string).trim();
  const m = /on line (\d+)/.exec(first);
  return { what: first === '' ? 'mermaid gave no message' : first, at: m === null ? null : Number(m[1]) };
}

type Parse = (text: string) => Promise<unknown>;

let parser: Promise<Parse> | null = null;

export function loadParser(): Promise<Parse> {
  parser ??= (async () => {
    const { Window } = await import('happy-dom');
    (globalThis as { window?: unknown }).window ??= new Window();
    const { default: mermaid } = await import('mermaid');
    return (text: string) => mermaid.parse(text);
  })();
  return parser;
}

export const spec: GateSpec = {
  name: NAME,
  usage: 'usage: check-mermaid [file ...]   (no files: every markdown file under docs/)',
  positional: true,
  async run(ctx: GateContext): Promise<string> {
    let files: string[];
    if (ctx.args.length > 0) {
      for (const f of ctx.args) {
        if (!fs.existsSync(path.join(ctx.root, f))) throw new UsageError(`no such file: ${f}`);
      }
      files = [...ctx.args];
    } else {
      files = gitFiles(ctx.root, SCOPE).filter((f) => fs.existsSync(path.join(ctx.root, f)));
    }
    const parse = await loadParser();
    let diagrams = 0;
    let withDiagrams = 0;
    for (const file of files) {
      const fences = fencesOf(fs.readFileSync(path.join(ctx.root, file), 'utf8'));
      if (fences.length > 0) withDiagrams += 1;
      for (const f of fences) {
        diagrams += 1;
        try {
          await parse(f.source);
        } catch (err) {
          const { what, at } = describe(err);
          ctx.fail(file, `diagram does not parse — ${what}`, at === null ? f.line : f.line + at - 1);
        }
      }
    }
    return `[${NAME}] ${String(diagrams)} mermaid diagram(s) in ${String(withDiagrams)} of ${String(files.length)} markdown file(s) parse`;
  },
};

main(spec, import.meta.url);
