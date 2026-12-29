import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { run } from '../lib/exec.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';

export const WORKSPACE = 'tools';
export const PROJECT = `${WORKSPACE}/tsconfig.json`;

const TSC = path.resolve(fileURLToPath(import.meta.url), '../../../../node_modules/.bin/tsc');

export interface Diagnostic {
  file: string | null;
  line: number | null;
  code: string;
  message: string;
}

export function parseDiagnostics(output: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const line of output.split('\n')) {
    const located = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(line);
    if (located) {
      out.push({
        file: located[1] as string,
        line: Number(located[2]),
        code: located[3] as string,
        message: located[4] as string,
      });
      continue;
    }
    const global = /^error (TS\d+): (.*)$/.exec(line);
    if (global) out.push({ file: null, line: null, code: global[1] as string, message: global[2] as string });
  }
  return out;
}

export const spec: GateSpec = {
  name: 'typecheck',
  usage: 'usage: check-types   (takes no arguments: the project is tools/tsconfig.json)',
  run(ctx: GateContext): string {
    const dir = path.join(ctx.root, WORKSPACE);
    if (!fs.existsSync(path.join(ctx.root, PROJECT))) {
      ctx.fail(PROJECT, 'is missing — the type check compiles the project it describes');
      return '';
    }
    const r = run(TSC, ['--noEmit', '--pretty', 'false', '--listFiles', '-p', 'tsconfig.json'], dir);
    const output = `${r.stdout}\n${r.stderr}`;

    for (const d of parseDiagnostics(output)) {
      const what = `${d.code} ${d.message}`;
      if (d.file === null) {
        ctx.failLine(what);
        continue;
      }
      const rel = path.relative(ctx.root, path.resolve(dir, d.file)).split(path.sep).join('/');
      ctx.fail(rel, what, d.line as number);
    }
    if (r.status !== 0 && ctx.findings === 0) {
      const tail = output.trim().split('\n').at(-1) as string;
      ctx.failLine(`tsc exited ${r.status} and named no diagnostic — its last line: ${tail}`);
    }

    const prefix = `${dir}${path.sep}`;
    const own = output
      .split('\n')
      .filter((l) => l.startsWith(prefix) && !l.includes(`${path.sep}node_modules${path.sep}`));
    return `[typecheck] ${new Set(own).size} files under ${WORKSPACE}/ type-check`;
  },
};

main(spec, import.meta.url);
