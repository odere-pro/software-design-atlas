import fs from 'node:fs';
import path from 'node:path';

import { Allowlist, entryProblem as problemOf, readAllowlist, type AllowEntry } from '../lib/allowlist.js';
import { gitFiles } from '../lib/exec.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';

export const ALLOWLIST = 'docs/data/allow/test-colocation.json';
export const MODULE_ROOT = 'tools/src/';
export const HOOK_DIR = '.claude/hooks/';

export function hookTestHomes(hook: string): string[] {
  const stem = path.basename(hook).replace(/\.[^.]+$/, '');
  return [`tools/src/hooks/${stem}.test.ts`, `tests/hooks/${stem}.test.sh`];
}

export type Entry = AllowEntry;

export const isTest = (file: string): boolean => file.endsWith('.test.ts');

export function importsModule(suite: string, stem: string): boolean {
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:from\\s+|import\\s*\\(\\s*)['"]\\./${escaped}(?:\\.js|\\.ts)?['"]`).test(suite);
}

const EMPTY_REASON = 'has an empty reason — say why the thing needs no test';

export function entryProblem(entry: unknown): string | null {
  return problemOf(entry, EMPTY_REASON);
}

export const spec: GateSpec = {
  name: 'test-colocation',
  usage: 'usage: check-test-colocation   (takes no arguments: the scan is always whole)',
  run(ctx: GateContext): string {
    const entries = readAllowlist(ctx, ALLOWLIST, {
      missing: 'the colocation gate reads its exceptions from here, even when there are none',
      emptyReason: EMPTY_REASON,
    });
    if (entries === null) return '';
    const list = new Allowlist(entries);
    const excused = (file: string): boolean => list.excuses(file);
    const read = (file: string): string => {
      const abs = path.join(ctx.root, file);
      return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
    };

    const files = gitFiles(ctx.root, [MODULE_ROOT]).filter((f) => f.endsWith('.ts'));
    const present = new Set(files);
    const modules = files.filter((f) => !isTest(f) && !f.endsWith('.d.ts'));
    let covered = 0;
    for (const mod of modules) {
      const dir = path.posix.dirname(mod);
      const stem = path.posix.basename(mod, '.ts');
      const sibling = `${dir}/${stem}.test.ts`;
      const suites = files.filter((f) => isTest(f) && path.posix.dirname(f) === dir);
      if (present.has(sibling) || suites.some((s) => importsModule(read(s), stem))) {
        covered += 1;
        continue;
      }
      if (excused(mod)) continue;
      ctx.fail(
        mod,
        `has no test — add ${sibling}, import it from a suite in ${dir}/, or add a reasoned entry to ${ALLOWLIST}`,
      );
    }

    const hooks = gitFiles(ctx.root, [HOOK_DIR]);
    let hooksCovered = 0;
    for (const hook of hooks) {
      const name = path.posix.basename(hook);
      const claimed = hookTestHomes(hook).filter((t) => fs.existsSync(path.join(ctx.root, t)));
      const naming = claimed.filter((t) => read(t).includes(name));
      if (naming.length > 0) {
        hooksCovered += 1;
        continue;
      }
      if (excused(hook)) continue;
      if (claimed.length > 0) {
        for (const t of claimed) {
          ctx.fail(t, `is the test for ${hook} by its path, but never names ${name} — it cannot be running it`);
        }
        continue;
      }
      ctx.fail(
        hook,
        `has no test — add ${hookTestHomes(hook)[0] as string} that runs it by name, or a reasoned entry to ${ALLOWLIST}`,
      );
    }

    for (const e of list.unused()) {
      ctx.fail(ALLOWLIST, `entry "${e.name}" excuses nothing — its match ${e.match} names no untested module or hook; delete it`);
    }

    const hookWord = hooksCovered === 1 ? 'hook' : 'hooks';
    return (
      `[test-colocation] ${covered} modules and ${hooksCovered} ${hookWord} have tests; ` +
      `${list.applied} allowlist ${list.applied === 1 ? 'entry' : 'entries'} applied`
    );
  },
};

main(spec, import.meta.url);
