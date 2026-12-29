import { execFileSync } from 'node:child_process';

import { repoRoot } from './repo-root';

export type Git = (args: readonly string[], cwd: string) => string | null;

const realGit: Git = (args, cwd) => {
  try {
    return execFileSync('git', [...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
};

export function newestDates(log: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const chunk of log.split('\0').slice(1)) {
    const [date, ...files] = chunk.split('\n');
    for (const f of files) {
      const file = f.trim();
      if (file !== '' && !out.has(file)) out.set(file, date.trim());
    }
  }
  return out;
}

export function dateReader(
  git: Git = realGit,
  root: () => string = repoRoot,
): (source: string | null) => string | null {
  let dates: Map<string, string> | undefined;
  return (source) => {
    if (source === null) return null;
    dates ??= newestDates(
      git(['log', '--format=%x00%cI', '--name-only', '--', 'docs'], root()) ?? '',
    );
    return dates.get(source) ?? null;
  };
}

export const lastModified = dateReader();
