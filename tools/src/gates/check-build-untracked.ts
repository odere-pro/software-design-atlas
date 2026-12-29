import fs from 'node:fs';
import path from 'node:path';

import { trackedFiles } from '../lib/exec.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';

export const BUILD_DIRS = ['site/dist/', 'site/.astro/', 'site/coverage/'];

export const IGNORE_LINES = BUILD_DIRS;

export function ruleFor(file: string): string | null {
  if (file.endsWith('.html')) return 'an .html file is built output';
  for (const dir of BUILD_DIRS) {
    if (file.startsWith(dir)) return `${dir} holds build products`;
  }
  return null;
}

export const spec: GateSpec = {
  name: 'build-untracked',
  usage: 'usage: check-build-untracked   (takes no arguments)',
  run(ctx: GateContext): string {
    const tracked = trackedFiles(ctx.root, []);
    for (const f of tracked) {
      const rule = ruleFor(f);
      if (rule !== null) ctx.fail(f, `is tracked, but ${rule} — git rm --cached it; the build makes it`);
    }

    let lines: string[] = [];
    try {
      lines = fs.readFileSync(path.join(ctx.root, '.gitignore'), 'utf8').split('\n').map((l) => l.trim());
    } catch {
    }
    for (const want of IGNORE_LINES) {
      if (!lines.includes(want)) ctx.fail('.gitignore', `lacks the line ${want} — built output would show as untracked`);
    }

    return `[build-untracked] ${tracked.length} tracked files hold no built output; .gitignore keeps all ${IGNORE_LINES.length} build paths out`;
  },
};

main(spec, import.meta.url);
