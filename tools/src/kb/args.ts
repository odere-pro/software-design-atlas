import { KbUsageError } from './corpus.js';
import { CLI_COMMANDS, CLI_GLOBAL_FLAGS, flagName } from './spec.js';

export const BOOL_FLAGS: ReadonlySet<string> = new Set(
  [...CLI_GLOBAL_FLAGS, ...CLI_COMMANDS.flatMap((c) => c.flags)].filter((f) => !f.flag.includes(' ')).map((f) => flagName(f.flag)),
);

const GLOBAL_FLAGS: readonly string[] = CLI_GLOBAL_FLAGS.map((f) => flagName(f.flag));

export interface Args {
  readonly argv: readonly string[];
  readonly positional: readonly string[];
  flag(name: string): boolean;
  opt(name: string): string | null;
}

const isFlag = (a: string): boolean => a.startsWith('--') && !/\s/.test(a);

const SINGLE_DASH = /^-[A-Za-z]/;

function unknownFlag(token: string, known: ReadonlySet<string>): string {
  const equals = token.includes('=') ? ' (a flag takes its value as the next argument, not after an =)' : '';
  return `unknown flag ${token}${equals}. This command takes ${[...known].map((n) => `--${n}`).join(', ')}`;
}

export function parseArgs(argv: readonly string[], accepted?: readonly string[] | ReadonlySet<string>): Args {
  const known = accepted === undefined ? undefined : new Set([...accepted, ...GLOBAL_FLAGS]);
  const positional: string[] = [];
  const given = new Set<string>();
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (!isFlag(a)) {
      if (known !== undefined && SINGLE_DASH.test(a)) throw new KbUsageError(`${a} is not a flag: flags start with two dashes, so write --${a.slice(1)}`);
      positional.push(a);
      continue;
    }
    const name = a.slice(2);
    if (known !== undefined && !known.has(name)) throw new KbUsageError(unknownFlag(a, known));
    given.add(name);
    if (BOOL_FLAGS.has(name)) continue;
    const next = argv[i + 1];
    if (next === undefined || isFlag(next)) {
      if (known !== undefined) throw new KbUsageError(`${a} needs a value`);
      continue;
    }
    values.set(name, next);
    i += 1;
  }
  const read = (name: string): void => {
    if (known !== undefined && !known.has(name)) throw new Error(`kb.mjs reads --${name}, which tools/src/kb/spec.ts does not declare for this command`);
  };
  return {
    argv,
    positional,
    flag: (name) => {
      read(name);
      return given.has(name);
    },
    opt: (name) => {
      read(name);
      return values.get(name) ?? null;
    },
  };
}
