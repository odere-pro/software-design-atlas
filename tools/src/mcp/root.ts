import fs from 'node:fs';
import path from 'node:path';
import type { Writable } from 'node:stream';

import { rootFrom } from '../kb/corpus.js';

export const STRUCTURE_FILE = 'docs/data/site-structure.json';

export interface RootIo {
  readonly stdout: Writable;
  readonly stderr: Writable;
  readonly tag: string;
  readonly usage: string;
  readonly help: () => string;
  readonly valueFlags?: ReadonlySet<string>;
}

export type RootResult = { readonly root: string } | { readonly code: number };

export function misuse(io: Pick<RootIo, 'stderr' | 'tag' | 'usage'>, text: string): number {
  io.stderr.write(`${io.tag}: ${text}\n${io.usage}\n`);
  return 2;
}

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
