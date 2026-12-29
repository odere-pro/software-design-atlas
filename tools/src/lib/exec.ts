import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface RunResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function run(
  cmd: string,
  args: readonly string[],
  cwd: string,
  env?: Readonly<Record<string, string>>,
  input?: string,
  timeoutMs?: number,
): RunResult {
  const r = spawnSync(cmd, [...args], {
    cwd,
    encoding: 'utf8',
    ...(env ? { env: { ...process.env, ...env } } : {}),
    ...(input === undefined ? {} : { input }),
    ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
    maxBuffer: 256 * 1024 * 1024,
  });
  const failedPipe =
    r.error !== undefined &&
    input !== undefined &&
    (r.error as NodeJS.ErrnoException).code === 'EPIPE';
  if (r.error && !failedPipe) throw r.error;
  return { status: exitStatus(r.status, r.signal), stdout: r.stdout, stderr: r.stderr };
}

export function exitStatus(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code;
  const n = signal === null ? undefined : os.constants.signals[signal];
  return n === undefined ? 1 : 128 + n;
}

export function lines(s: string): string[] {
  return s.split('\n').filter((l) => l !== '');
}

export function records(s: string): string[] {
  if (s === '') return [];
  return (s.endsWith('\n') ? s.slice(0, -1) : s).split('\n');
}

export function gitFiles(root: string, patterns: readonly string[]): string[] {
  const r = run(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...patterns],
    root,
  );
  if (r.status !== 0) throw new Error(`git ls-files failed: ${r.stderr.trim()}`);
  return [...new Set(r.stdout.split('\0').filter((l) => l !== ''))].sort();
}

export function trackedFiles(root: string, patterns: readonly string[]): string[] {
  const r = run('git', ['ls-files', '-z', '--cached', '--', ...patterns], root);
  if (r.status !== 0) throw new Error(`git ls-files failed: ${r.stderr.trim()}`);
  return [...new Set(r.stdout.split('\0').filter((l) => l !== ''))]
    .filter((f) => fs.existsSync(path.join(root, f)))
    .sort();
}
