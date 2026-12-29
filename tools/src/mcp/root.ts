/**
 * The `--root` flag and the tree check shared by the programs under
 * tools/src/mcp/: which directory to serve, and whether it holds a knowledge
 * base. The parse writes to the program's streams only to answer `--help` or
 * to report misuse; it never throws, so a caller turns the result into an exit
 * code. It does not read the tree beyond one `existsSync`.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { Writable } from 'node:stream';

import { rootFrom } from '../kb/corpus.js';

/** The file whose presence says a directory holds a knowledge base. */
export const STRUCTURE_FILE = 'docs/data/site-structure.json';

/** The streams and wording one program gives `rootOf`. */
export interface RootIo {
  readonly stdout: Writable;
  readonly stderr: Writable;
  /** The word that starts a misuse line, as in `mcp` for `mcp: unknown argument: -x`. */
  readonly tag: string;
  /** The usage line that follows a misuse report. */
  readonly usage: string;
  /** The text `--help` prints. */
  readonly help: () => string;
  /** Flags other than `--root` that take one value and are read elsewhere; `rootOf` steps over them. */
  readonly valueFlags?: ReadonlySet<string>;
}

/** What `rootOf` decided: the root to serve, or the exit code to return (0 after `--help`, 2 on misuse). */
export type RootResult = { readonly root: string } | { readonly code: number };

/** Writes `text` and the usage line to stderr, tagged by the program; returns the misuse exit code, 2. */
export function misuse(io: Pick<RootIo, 'stderr' | 'tag' | 'usage'>, text: string): number {
  io.stderr.write(`${io.tag}: ${text}\n${io.usage}\n`);
  return 2;
}

/**
 * The root `argv` and `env` name: `--root <dir>` beats `KB_ROOT`, which beats
 * this repository. `--help` or `-h` prints the help and answers 0, in the order
 * the arguments come; an argument that is neither a known flag nor one of
 * `io.valueFlags` is misuse, as is a flag without its value and a root that
 * holds no knowledge base.
 */
export function rootOf(argv: readonly string[], env: NodeJS.ProcessEnv, io: RootIo): RootResult {
  let root = rootFrom(env);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '--help' || a === '-h') {
      io.stdout.write(`${io.help()}\n`);
      return { code: 0 };
    }
    if (a !== '--root' && !io.valueFlags?.has(a)) return { code: misuse(io, `unknown argument: ${a}`) };
    const value = argv[i + 1];
    if (value === undefined) return { code: misuse(io, `${a} needs a value`) };
    if (a === '--root') root = path.resolve(value);
    i += 1;
  }
  if (!fs.existsSync(path.join(root, STRUCTURE_FILE))) return { code: misuse(io, `${root} holds no knowledge base: no ${STRUCTURE_FILE}`) };
  return { root };
}
