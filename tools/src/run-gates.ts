import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { Gate, Registry } from './gen/gen-gates.js';
import { exitStatus, lines, run } from './lib/exec.js';
import { repoRoot } from './lib/gate.js';
import { matches } from './lib/glob.js';

const SRC = 'docs/data/gates.json';
const DEFAULT_TARGET = 'validate';
const SETUP = 'make install';

export interface Job {
  readonly gate: Gate;
  readonly command: string;
}

export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function targetOf(g: Gate): string {
  return g.local_target ?? DEFAULT_TARGET;
}

export function driven(reg: Registry, target: string): Gate[] {
  return reg.gates.filter((g) => g.local_command !== undefined && targetOf(g) === target);
}

export function selectChanged(gates: readonly Gate[], changed: readonly string[]): Job[] {
  const jobs: Job[] = [];
  for (const g of gates) {
    const command = g.local_command as string;
    if (g.scans === undefined) {
      jobs.push({ gate: g, command });
      continue;
    }
    const hit = changed.filter((f) => matches(f, g.scans as string[]));
    if (hit.length === 0) continue;
    jobs.push({
      gate: g,
      command: g.positional ? `${command} ${hit.map(shellQuote).join(' ')}` : command,
    });
  }
  return jobs;
}

const paths = (listing: string): string[] => listing.split('\0').filter((f) => f !== '');

export function changedFiles(root: string): string[] {
  const base = (): string => {
    for (const ref of ['origin/main', 'main']) {
      const r = run('git', ['merge-base', 'HEAD', ref], root);
      if (r.status === 0 && r.stdout.trim() !== '') return r.stdout.trim();
    }
    return '';
  };
  const from = base();
  const out = new Set<string>();
  if (from !== '') {
    for (const f of paths(run('git', ['diff', '--name-only', '-z', from], root).stdout)) out.add(f);
  }
  for (const f of paths(run('git', ['ls-files', '-z', '--others', '--exclude-standard'], root).stdout)) out.add(f);
  return [...out].filter((f) => fs.existsSync(path.join(root, f))).sort();
}

export interface Outcome {
  readonly job: Job;
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly output: string;
  readonly ms: number;
}

const have = new Map<string, boolean>();

function onPath(tool: string, root: string): boolean {
  if (!have.has(tool)) have.set(tool, run('bash', ['-c', `command -v ${shellQuote(tool)}`], root).status === 0);
  return have.get(tool) === true;
}

async function exec(job: Job, root: string, startedAt: number): Promise<Outcome> {
  const missing = (job.gate.requires ?? []).filter((t) => t !== 'node' && !onPath(t, root));
  if (missing.length > 0) {
    const said = `${job.gate.id} cannot run — it needs ${missing.map((m) => `\`${m}\``).join(', ')} on PATH. Install it, then run: ${SETUP}\n`;
    return { job, status: 1, stdout: '', stderr: said, output: said, ms: 0 };
  }
  return new Promise<Outcome>((resolve, reject) => {
    const child = spawn('bash', ['-c', job.command], { cwd: root });
    let stdout = '';
    let stderr = '';
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      stdout += text;
      output += text;
    });
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      stderr += text;
      output += text;
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (signal !== null) {
        const said = `   ${job.gate.id} was ended by ${signal} before it exited\n`;
        stderr += said;
        output += said;
      }
      resolve({ job, status: exitStatus(code, signal), stdout, stderr, output, ms: Date.now() - startedAt });
    });
  });
}

export interface DriverIo {
  out(line: string): void;
  err(line: string): void;
}

const consoleIo: DriverIo = {
  out: (l) => process.stdout.write(`${l}\n`),
  err: (l) => process.stderr.write(`${l}\n`),
};

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;

export async function runJobs(
  jobs: readonly Job[],
  root: string,
  io: DriverIo,
  opts: { jobs: number; failFast: boolean },
): Promise<number> {
  const started = Date.now();
  const width = Math.max(0, ...jobs.map((j) => j.gate.name.length));
  const done: Outcome[] = [];
  let next = 0;
  let stop = false;

  const worker = async (): Promise<void> => {
    for (;;) {
      if (stop || next >= jobs.length) return;
      const job = jobs[next] as Job;
      next += 1;
      const outcome = await exec(job, root, Date.now());
      done.push(outcome);
      const summary = outcome.status === 0 ? (lines(outcome.stdout)[0] ?? '') : '';
      io.err(
        `  ${outcome.status === 0 ? '✓' : '✗'} ${job.gate.name.padEnd(width)}  ${seconds(outcome.ms).padStart(6)}` +
          (summary === '' ? '' : `  ${summary}`),
      );
      if (outcome.status === 0) for (const l of lines(outcome.stderr)) io.err(l);
      if (outcome.status !== 0 && opts.failFast) stop = true;
    }
  };

  const width2 = Math.max(1, Math.min(opts.jobs, jobs.length));
  await Promise.all(Array.from({ length: width2 }, () => worker()));

  const order = new Map(jobs.map((j, i) => [j.gate.id, i]));
  const failed = done
    .filter((o) => o.status !== 0)
    .sort((a, b) => (order.get(a.job.gate.id) as number) - (order.get(b.job.gate.id) as number));

  for (const o of failed) {
    io.err('');
    io.err(`── ${o.job.gate.name} ${'─'.repeat(Math.max(0, 68 - o.job.gate.name.length))}`);
    io.err(o.output.replace(/\n$/, ''));
    io.err(`   repro: ${o.job.gate.command}`);
    io.err(`   fix:   ${o.job.gate.fix}`);
    io.err(`   more:  ${o.job.gate.runbook}`);
  }

  if (failed.length > 0) {
    io.err('');
    io.err(
      `✗ ${failed.length} of ${done.length} gate(s) failed: ${failed.map((o) => o.job.gate.id).join(', ')}` +
        (stop ? ' (FAILFAST=1 — the rest did not run)' : ''),
    );
    return 1;
  }
  io.out(`✓ ${done.length} gates, no findings (${seconds(Date.now() - started)})`);
  return 0;
}

const USAGE =
  'usage: run-gates [--target <name>] [--changed [file…]] [--fix] [--list]\n' +
  '       FAILFAST=1 stops at the first failure; JOBS=n sets the concurrency';

export interface Options {
  target: string;
  changed: boolean;
  fix: boolean;
  list: boolean;
  files: string[];
}

export function parse(argv: readonly string[]): Options | string {
  const o: Options = { target: DEFAULT_TARGET, changed: false, fix: false, list: false, files: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if (a === '--target') {
      const v = argv[i + 1];
      if (v === undefined) return '--target needs a value';
      o.target = v;
      i += 1;
      continue;
    }
    if (a === '--changed') {
      o.changed = true;
      continue;
    }
    if (a === '--fix') {
      o.fix = true;
      continue;
    }
    if (a === '--list') {
      o.list = true;
      continue;
    }
    if (a === '-h' || a === '--help') return USAGE;
    if (a.startsWith('-')) return `unknown argument: ${a}`;
    o.files.push(a);
    o.changed = true;
  }
  return o;
}

function misuse(io: DriverIo, cause: string): number {
  io.err(`[run-gates] ${cause}`);
  io.err(USAGE);
  return 2;
}

export async function drive(argv: readonly string[], io: DriverIo = consoleIo, cwd?: string): Promise<number> {
  const parsed = parse(argv);
  if (parsed === USAGE) {
    io.out(USAGE);
    return 0;
  }
  if (typeof parsed === 'string') return misuse(io, parsed);

  const root = repoRoot(cwd);
  const src = path.join(root, SRC);
  if (!fs.existsSync(src)) return misuse(io, `missing ${SRC}`);
  let reg: Registry;
  try {
    reg = JSON.parse(fs.readFileSync(src, 'utf8')) as Registry;
  } catch {
    return misuse(io, `${SRC} is not valid JSON`);
  }
  if (!Array.isArray(reg.gates)) return misuse(io, `${SRC} holds no gates array`);

  const gates = driven(reg, parsed.target);
  if (gates.length === 0) return misuse(io, `no gate declares local_target "${parsed.target}" in ${SRC}`);

  let jobs: Job[];
  if (parsed.fix) {
    jobs = gates.filter((g) => g.fixable).map((g) => ({ gate: g, command: `${g.local_command as string} --fix` }));
    if (jobs.length === 0) return misuse(io, `no gate in "${parsed.target}" declares fixable in ${SRC}`);
  } else if (parsed.changed) {
    const changed = parsed.files.length > 0 ? parsed.files : changedFiles(root);
    if (changed.length === 0) {
      io.out('✓ nothing changed since the merge-base with origin/main — no gate to run');
      return 0;
    }
    jobs = selectChanged(gates, changed);
    if (jobs.length === 0) {
      io.out(`✓ ${changed.length} changed file(s), no gate scans them`);
      return 0;
    }
  } else {
    jobs = gates.map((g) => ({ gate: g, command: g.local_command as string }));
  }

  if (parsed.list) {
    for (const j of jobs) io.out(j.gate.id);
    return 0;
  }

  const failFast = process.env['FAILFAST'] === '1';
  const declared = Number(process.env['JOBS'] ?? '');
  const concurrency = failFast
    ? 1
    : Number.isInteger(declared) && declared > 0
      ? declared
      : Math.max(1, Math.min(8, os.cpus().length - 1));

  io.err(
    `[${parsed.target}] ${jobs.length} gate(s)` +
      (failFast ? ', one at a time (FAILFAST=1)' : `, ${concurrency} at a time`),
  );
  return runJobs(jobs, root, io, { jobs: concurrency, failFast });
}

export function main(moduleUrl: string): void {
  const entry = process.argv[1];
  if (entry === undefined || pathToFileURL(entry).href !== moduleUrl) return;
  drive(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      process.stderr.write(`[run-gates] ${(err as Error).message}\n`);
      process.exitCode = 2;
    },
  );
}

main(import.meta.url);
