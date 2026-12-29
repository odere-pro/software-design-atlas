import fs from 'node:fs';
import path from 'node:path';

export const STRUCTURE_FILE = 'docs/data/site-structure.json';

export function repoRoot(from: string = process.cwd()): string {
  for (let at = path.resolve(from); ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, STRUCTURE_FILE))) return at;
    if (path.dirname(at) === at)
      throw new Error(
        `no ${STRUCTURE_FILE} at or above ${from}: the site builds inside the repository`,
      );
  }
}
