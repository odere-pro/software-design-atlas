import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';

import { run as spawn, type RunResult } from '../lib/exec.js';
import { readAllowlist, type AllowEntry } from '../lib/allowlist.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { browserRequired, REQUIRE_BROWSER } from '../lib/require-browser.js';
import { DIST } from '../site/site-output.js';

export const CONFIG = 'tools/e2e/playwright.config.ts';

export const INSTALL = 'make site-deps';

export const ALLOW = 'docs/data/allow/site-e2e.json';

const CLI = path.resolve(fileURLToPath(import.meta.url), '../../../../node_modules/@playwright/test/cli.js');

export interface E2eError {
  message?: string;
  location?: { file: string; line: number };
}
export interface E2eTest {
  projectName: string;
  status: string;
  annotations?: { type: string; description?: string }[];
  results: { error?: E2eError; errors?: E2eError[] }[];
}
export interface E2eSpec {
  title: string;
  file: string;
  line?: number;
  tests: E2eTest[];
}
export interface E2eSuite {
  specs?: E2eSpec[];
  suites?: E2eSuite[];
}
export interface E2eReport {
  config?: { rootDir: string };
  suites: E2eSuite[];
  errors?: E2eError[];
  stats: { duration: number };
}

export interface Outcome {
  flow: string;
  project: string;
  file: string;
  status: 'passed' | 'failed' | 'skipped';
  why: string;
}

const ANSI = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*m`, 'g');

export function errorLine(err: E2eError | undefined, root: string, fallback?: { file: string; line: number }): string {
  const lines = (err?.message ?? 'failed with no message')
    .replace(ANSI, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  const [head = '', next = ''] = lines;
  const detail = /^(Locator|Expected):/.test(next) ? ` — ${next}` : '';
  const at = err?.location ?? fallback;
  const loc = at === undefined ? '' : ` (${path.relative(root, at.file).split(path.sep).join('/')}:${at.line})`;
  return `${head.replace(/^Error:\s*/, '')}${detail}${loc}`;
}

export function specsOf(suites: readonly E2eSuite[]): E2eSpec[] {
  return suites.flatMap((s) => [...(s.specs ?? []), ...specsOf(s.suites ?? [])]);
}

export function outcomes(report: E2eReport, root: string): Outcome[] {
  const out: Outcome[] = [];
  for (const spec of specsOf(report.suites)) {
    const start =
      report.config === undefined || spec.line === undefined
        ? undefined
        : { file: path.join(report.config.rootDir, spec.file), line: spec.line };
    for (const t of spec.tests) {
      const last = t.results.at(-1);
      const status = t.status === 'skipped' ? 'skipped' : t.status === 'expected' ? 'passed' : 'failed';
      const why =
        status === 'failed'
          ? errorLine(last?.error ?? last?.errors?.[0], root, start)
          : status === 'skipped'
            ? (t.annotations?.find((a) => a.type === 'skip')?.description ?? 'skipped')
            : '';
      out.push({ flow: spec.title, project: t.projectName, file: spec.file, status, why });
    }
  }
  return out.sort((a, b) => (a.flow === b.flow ? a.project.localeCompare(b.project) : a.flow.localeCompare(b.flow)));
}

export function summary(all: readonly Outcome[], ms: number): string {
  const flows = new Set(all.map((o) => o.flow)).size;
  const projects = [...new Set(all.map((o) => o.project))].sort();
  const passed = all.filter((o) => o.status === 'passed').length;
  const skipped = new Map<string, { n: number; why: string }>();
  for (const o of all.filter((x) => x.status === 'skipped')) {
    const seen = skipped.get(o.flow) ?? { n: 0, why: o.why };
    skipped.set(o.flow, { n: seen.n + 1, why: seen.why });
  }
  const skips = [...skipped].map(([flow, s]) => `${flow} ×${s.n}: ${s.why}`).join('; ');
  return (
    `[site-e2e] ${flows} flow(s) × ${projects.length} project(s) (${projects.join(', ')}): ` +
    `${passed} passed, ${all.length - passed} skipped${skips === '' ? '' : ` (${skips})`} in ${(ms / 1000).toFixed(1)}s`
  );
}

export type Runner = (root: string, reportFile: string) => RunResult;

export const runPlaywright: Runner = (root, reportFile) =>
  spawn(process.execPath, [CLI, 'test', '-c', CONFIG, '--reporter=json'], root, {
    PLAYWRIGHT_JSON_OUTPUT_NAME: reportFile,
    NO_COLOR: '1',
    FORCE_COLOR: '0',
  });

export function browserInstalled(executable: () => string = () => chromium.executablePath()): boolean {
  try {
    return fs.existsSync(executable());
  } catch {
    return false;
  }
}

export function checkSkips(ctx: GateContext, all: readonly Outcome[]): void {
  const entries = readAllowlist(ctx, ALLOW, {
    missing: 'it lists the flows that may skip and how often, even when none may',
    emptyReason: 'says nothing about why the flow may skip',
  });
  if (entries === null) return;
  const allowed = new Map<string, AllowEntry & { count?: unknown }>(entries.map((e) => [e.match, e]));
  const skips = new Map<string, number>();
  for (const o of all.filter((x) => x.status === 'skipped')) skips.set(o.flow, (skips.get(o.flow) ?? 0) + 1);
  for (const [flow, n] of skips) {
    const entry = allowed.get(flow);
    if (entry === undefined) {
      ctx.fail(ALLOW, `flow "${flow}" skipped in ${n} project(s) and has no entry — fix what skips it, or add an entry with a reason`);
    } else if (!Number.isInteger(entry.count) || (entry.count as number) < 1) {
      ctx.fail(ALLOW, `entry "${entry.name}" has no count (a whole number from 1)`);
    } else if (n > (entry.count as number)) {
      ctx.fail(ALLOW, `flow "${flow}" skipped in ${n} project(s), more than the ${entry.count} its entry allows`);
    }
  }
  for (const entry of entries as (AllowEntry & { count?: unknown })[]) {
    const n = skips.get(entry.match) ?? 0;
    if (Number.isInteger(entry.count) && (entry.count as number) > n) {
      ctx.fail(ALLOW, `entry "${entry.name}" allows ${entry.count} skip(s) of "${entry.match}" but ${n} happened — lower or delete it`);
    }
  }
}

export function check(ctx: GateContext, runner: Runner, installed: boolean, required = false): string {
  if (!fs.existsSync(path.join(ctx.root, DIST, 'index.html'))) {
    ctx.failLine(`no built site at ${DIST} — build it first: make site-build`);
    return '';
  }
  if (!installed && required) {
    ctx.failLine(`no Chromium installed and ${REQUIRE_BROWSER}=1 — run ${INSTALL}, then this gate`);
    return '';
  }
  if (!installed) {
    return `[site-e2e] skipped: no Chromium installed, so no flow was run — run ${INSTALL}, then this gate`;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-e2e-'));
  const reportFile = path.join(tmp, 'report.json');
  try {
    const r = runner(ctx.root, reportFile);
    let report: E2eReport | null;
    try {
      report = JSON.parse(fs.readFileSync(reportFile, 'utf8')) as E2eReport;
    } catch {
      report = null;
    }
    for (const err of report?.errors ?? []) ctx.failLine(`the run itself failed: ${errorLine(err, ctx.root)}`);
    const all = report === null ? [] : outcomes(report, ctx.root);
    for (const o of all.filter((x) => x.status === 'failed')) {
      ctx.failRaw(`[${ctx.name}] FAIL ${o.flow}: [${o.project}] ${o.why}`);
    }
    if (r.status !== 0 && ctx.findings === 0) {
      const tail = `${r.stdout}\n${r.stderr}`.trim().split('\n').at(-1) as string;
      ctx.failLine(`playwright exited ${r.status} and named no failing flow — its last line: ${tail}`);
    }
    if (r.status === 0 && all.length === 0) ctx.failLine(`playwright ran no flow — is ${CONFIG} finding its specs?`);
    if (ctx.findings === 0) checkSkips(ctx, all);
    return summary(all, report?.stats.duration ?? 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export const spec: GateSpec = {
  name: 'site-e2e',
  usage: 'usage: check-site-e2e   (no arguments; reads site/dist; needs make site-deps)',
  run(ctx: GateContext): string {
    return check(ctx, runPlaywright, browserInstalled(), browserRequired());
  },
};

main(spec, import.meta.url);
