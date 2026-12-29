import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { exitStatus } from './exec.js';
import { runGate, type GateIo, type GateSpec } from './gate.js';

export const REPO_ROOT = path.resolve(fileURLToPath(import.meta.url), '../../../..');

export function rmTree(target: string): void {
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
}

export const PERMISSIONS_ENFORCED: boolean = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perm-probe-'));
  const file = path.join(dir, 'f');
  try {
    fs.writeFileSync(file, 'x');
    fs.chmodSync(file, 0o000);
    try {
      fs.readFileSync(file);
      return false;
    } catch {
      return true;
    }
  } finally {
    rmTree(dir);
  }
})();

export interface Captured {
  readonly status: number;
  readonly out: string;
  readonly err: string;
  readonly output: string;
}

export class Sandbox {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  write(rel: string, content: string): string {
    const p = path.join(this.dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
    return p;
  }

  read(rel: string): string {
    return fs.readFileSync(path.join(this.dir, rel), 'utf8');
  }

  exists(rel: string): boolean {
    return fs.existsSync(path.join(this.dir, rel));
  }

  mkdir(rel: string): void {
    fs.mkdirSync(path.join(this.dir, rel), { recursive: true });
  }

  rm(rel: string): void {
    rmTree(path.join(this.dir, rel));
  }

  linkRepo(...names: readonly string[]): void {
    for (const n of names) {
      const target = path.join(this.dir, n);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      rmTree(target);
      fs.symlinkSync(path.join(REPO_ROOT, n), target);
    }
  }

  copyRepo(...names: readonly string[]): void {
    for (const n of names) this.copyRepoAs(n, n);
  }

  copyRepoAs(from: string, to: string): void {
    const target = path.join(this.dir, to);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(path.join(REPO_ROOT, from), target, { recursive: true });
  }

  git(...args: readonly string[]): { status: number; stdout: string; stderr: string } {
    const r = spawnSync('git', [...args], { cwd: this.dir, encoding: 'utf8' });
    return { status: exitStatus(r.status, r.signal), stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  }

  commit(message: string): void {
    this.git('add', '-A');
    this.git('commit', '-q', '-m', message);
  }

  snapshot(): Map<string, string> {
    const out = new Map<string, string>();
    const walk = (rel: string): void => {
      for (const e of fs.readdirSync(path.join(this.dir, rel), { withFileTypes: true })) {
        const child = rel === '' ? e.name : `${rel}/${e.name}`;
        if (child === '.git') continue;
        if (e.isSymbolicLink()) out.set(child, `-> ${fs.readlinkSync(path.join(this.dir, child))}`);
        else if (e.isDirectory()) walk(child);
        else out.set(child, fs.readFileSync(path.join(this.dir, child), 'utf8'));
      }
    };
    walk('');
    return out;
  }

  async run(spec: GateSpec, argv: readonly string[] = []): Promise<Captured> {
    return capture(spec, argv, this.dir);
  }

  cleanup(): void {
    if (process.env['KB_TEST_KEEP'] === '1') {
      process.stderr.write(`[sandbox] kept: ${this.dir}\n`);
      return;
    }
    rmTree(path.dirname(this.dir));
  }
}

export function makeSandbox(): Sandbox {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kb-tools-')));
  const dir = path.join(root, 'project');
  fs.mkdirSync(dir);
  const sb = new Sandbox(dir);
  sb.git('init', '-q', '-b', 'main', '.');
  sb.git('config', 'user.email', 'tests@kb.invalid');
  sb.git('config', 'user.name', 'kb tests');
  sb.git('config', 'commit.gpgsign', 'false');
  sb.git('config', 'gc.auto', '0');
  sb.git('config', 'maintenance.auto', 'false');
  return sb;
}

function statusError(r: Captured, wanted: string): Error {
  const said = r.output === '' ? '(it said nothing)' : r.output.replace(/^/gm, '    ');
  return new Error(`expected ${wanted}, got exit ${String(r.status)}:\n${said}`);
}

export function expectPass(r: Captured): void {
  if (r.status !== 0) throw statusError(r, 'a clean run (exit 0)');
}

export function expectFail(r: Captured, needle?: string | RegExp): void {
  if (r.status !== 1) throw statusError(r, 'a finding (exit 1)');
  if (needle === undefined) return;
  const hit = typeof needle === 'string' ? r.output.includes(needle) : needle.test(r.output);
  if (!hit) {
    throw new Error(
      `the finding did not mention ${String(needle)}:\n${r.output.replace(/^/gm, '    ')}`,
    );
  }
}

export function expectMisuse(r: Captured): void {
  if (r.status !== 2) throw statusError(r, 'misuse (exit 2)');
}

export function expectStatus(r: Captured, status: number): void {
  if (r.status !== status) throw statusError(r, `exit ${String(status)}`);
}

export async function capture(
  spec: GateSpec,
  argv: readonly string[],
  cwd: string,
): Promise<Captured> {
  const out: string[] = [];
  const err: string[] = [];
  const merged: string[] = [];
  const io: GateIo = {
    out: (l) => {
      out.push(l);
      merged.push(l);
    },
    err: (l) => {
      err.push(l);
      merged.push(l);
    },
  };
  const status = await runGate(spec, argv, io, cwd);
  return {
    status,
    out: out.join('\n'),
    err: err.join('\n'),
    output: merged.join('\n'),
  };
}
