import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { run } from '../lib/exec.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';

export const WORKSPACE = 'tools';
export const CONFIG = `${WORKSPACE}/vitest.config.ts`;

const VITEST = path.resolve(fileURLToPath(import.meta.url), '../../../../node_modules/.bin/vitest');

export interface SuiteReport {
  numPassedTests: number;
  testResults: {
    name: string;
    status: string;
    message?: string;
    assertionResults: { fullName: string; status: string; failureMessages: string[] }[];
  }[];
}

export interface Shortfall {
  metric: string;
  actual: string;
  floor: string;
}

export function parseShortfalls(output: string): Shortfall[] {
  const out: Shortfall[] = [];
  const re = /Coverage for (\w+) \(([\d.]+)%\) does not meet (?:global )?threshold \(([\d.]+)%\)/g;
  for (const m of output.matchAll(re)) {
    out.push({ metric: m[1] as string, actual: m[2] as string, floor: m[3] as string });
  }
  return out;
}

export function firstLine(s: string | undefined): string {
  const [head = '', next = ''] = (s ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  return head.endsWith(':') && next !== '' ? `${head} ${next}` : head;
}

export const spec: GateSpec = {
  name: 'tests-vitest',
  usage: 'usage: check-suite   (takes no arguments: the coverage floors hold for the whole suite)',
  run(ctx: GateContext): string {
    const dir = path.join(ctx.root, WORKSPACE);
    if (!fs.existsSync(path.join(ctx.root, CONFIG))) {
      ctx.fail(CONFIG, 'is missing — the suite and its coverage floors are configured there');
      return '';
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-suite-'));
    const reportFile = path.join(tmp, 'report.json');
    try {
      const r = run(VITEST, ['run', '--coverage', '--reporter=json', `--outputFile=${reportFile}`], dir, {
        NO_COLOR: '1',
      });
      const output = `${r.stdout}\n${r.stderr}`;
      let report: SuiteReport | null = null;
      try {
        report = JSON.parse(fs.readFileSync(reportFile, 'utf8')) as SuiteReport;
      } catch {
        report = null;
      }
      const rel = (abs: string): string => path.relative(ctx.root, abs).split(path.sep).join('/');

      const files = [...(report?.testResults ?? [])].sort((a, b) => a.name.localeCompare(b.name));
      for (const file of files) {
        const failed = file.assertionResults.filter((a) => a.status === 'failed');
        for (const a of failed) {
          ctx.fail(rel(file.name), `${a.fullName} — ${firstLine(a.failureMessages[0])}`);
        }
        if (file.status === 'failed' && failed.length === 0) {
          ctx.fail(rel(file.name), `failed to run — ${firstLine(file.message)}`);
        }
      }
      for (const s of parseShortfalls(output)) {
        ctx.fail(
          CONFIG,
          `coverage for ${s.metric} is ${s.actual}%, below its floor of ${s.floor}% — cover the new code; ` +
            'never lower a floor to land a change',
        );
      }
      if (r.status !== 0 && ctx.findings === 0) {
        const tail = output.trim().split('\n').at(-1) as string;
        ctx.failLine(`vitest exited ${r.status} and named no failing test or floor — its last line: ${tail}`);
      }
      return `[tests-vitest] ${report?.numPassedTests ?? 0} tests in ${files.length} files pass; every coverage floor holds`;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  },
};

main(spec, import.meta.url);
