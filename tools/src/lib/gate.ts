import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export interface GateContext {
  readonly name: string;
  readonly root: string;
  readonly flags: ReadonlySet<string>;
  readonly options: ReadonlyMap<string, string>;
  readonly values: ReadonlyMap<string, readonly string[]>;
  readonly args: readonly string[];
  readonly fixing: boolean;
  fixed(file: string, what: string): void;
  readonly repairs: number;
  fail(file: string, what: string, line?: number): void;
  failLine(what: string): void;
  failRaw(line: string): void;
  note(what: string): void;
  readonly findings: number;
}

export class UsageError extends Error {}

export interface GateSpec {
  readonly name: string;
  readonly usage: string;
  readonly flags?: readonly string[];
  readonly options?: readonly string[];
  readonly positional?: boolean;
  readonly fixable?: boolean;
  run(ctx: GateContext): Promise<string> | string;
}

export interface GateIo {
  out(line: string): void;
  err(line: string): void;
}

const consoleIo: GateIo = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

export const GATE_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function isFindingPath(file: string): boolean {
  return file !== '' && !file.startsWith('/') && !/[\s:]/.test(file);
}

export function repoRoot(cwd?: string): string {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: cwd ?? process.cwd(),
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error('not inside a git repository');
  return r.stdout.trim();
}

export async function runGate(
  spec: GateSpec,
  argv: readonly string[],
  io: GateIo = consoleIo,
  cwd?: string,
): Promise<number> {
  if (!GATE_NAME.test(spec.name)) {
    throw new Error(`gate name "${spec.name}" is not lower-case letters, digits and hyphens starting with a letter`);
  }

  const declaredFlags = new Set(spec.flags ?? []);
  if (spec.fixable === true) declaredFlags.add('--fix');
  const declaredOptions = new Set(spec.options ?? []);
  const flags = new Set<string>();
  const options = new Map<string, string>();
  const values = new Map<string, string[]>();
  const args: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === '-h' || arg === '--help') {
      io.out(spec.usage);
      return 0;
    }
    if (declaredOptions.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined) {
        io.err(`[${spec.name}] ${arg} needs a value`);
        io.err(spec.usage);
        return 2;
      }
      options.set(arg, value);
      values.set(arg, [...(values.get(arg) ?? []), value]);
      i += 1;
      continue;
    }
    if (declaredFlags.has(arg)) {
      flags.add(arg);
      continue;
    }
    if (spec.positional === true && !arg.startsWith('-')) {
      args.push(arg);
      continue;
    }
    io.err(`[${spec.name}] unknown argument: ${arg}`);
    io.err(spec.usage);
    return 2;
  }

  let findings = 0;
  let repairs = 0;
  const shaped = (file: string): string => {
    if (!isFindingPath(file)) {
      throw new Error(`[${spec.name}] finding path "${file}" is not root-relative without spaces`);
    }
    return file;
  };
  const ctx: GateContext = {
    name: spec.name,
    root: repoRoot(cwd),
    flags,
    options,
    values,
    args,
    fixing: spec.fixable === true && flags.has('--fix'),
    fixed(file, what) {
      repairs += 1;
      io.err(`[${spec.name}] FIXED ${shaped(file)}: ${what}`);
    },
    get repairs() {
      return repairs;
    },
    fail(file, what, line) {
      findings += 1;
      io.err(`[${spec.name}] FAIL ${shaped(file)}${line === undefined ? '' : `:${line}`}: ${what}`);
    },
    failLine(what) {
      findings += 1;
      io.err(`[${spec.name}] FAIL: ${what}`);
    },
    failRaw(line) {
      findings += 1;
      io.err(line);
    },
    note(what) {
      io.err(`[${spec.name}] ${what}`);
    },
    get findings() {
      return findings;
    },
  };

  let summary: string;
  try {
    summary = await spec.run(ctx);
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`[${spec.name}] ${e.message}`);
      io.err(spec.usage);
      return 2;
    }
    throw e;
  }
  if (findings > 0) return 1;
  if (summary !== '') io.out(summary);
  return 0;
}

export function main(spec: GateSpec, moduleUrl: string): void {
  const entry = process.argv[1];
  if (entry === undefined || pathToFileURL(entry).href !== moduleUrl) return;
  runGate(spec, process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      process.stderr.write(`[${spec.name}] ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 2;
    },
  );
}
