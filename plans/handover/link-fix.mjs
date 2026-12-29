// Rewrites a broken relative page link to the real page, found by its id (the basename), reading
// the repo-links gate's FAIL lines on stdin. Usage: make gate G=check-repo-links 2>&1 | node link-fix.mjs <repo root>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const root = process.argv[2];
const rows = JSON.parse(execFileSync('node', ['scripts/kb.mjs', 'ls', '--json'], { cwd: root, encoding: 'utf8' }));
const list = Array.isArray(rows) ? rows : rows.pages ?? rows.items ?? [];
const byId = new Map(list.map((p) => [p.id, 'docs/' + p.path.replace(/\.html$/, '.md')]));
const input = readFileSync(0, 'utf8');
const re = /^\[repo-links\] FAIL (docs\/[^:]+):(\d+): links (\S+?)(?:#[^\s,]+)?, which (?:does not exist|climbs out of the repository)/;
const edits = new Map();
for (const line of input.split('\n')) {
  const m = re.exec(line);
  if (!m) continue;
  const [, file, , target] = m;
  const id = path.basename(target, '.md');
  const real = byId.get(id);
  if (!real) { console.error(`no page for ${id} (${file})`); continue; }
  const rel = path.relative(path.dirname(file), real);
  (edits.get(file) ?? edits.set(file, []).get(file)).push({ id, rel });
}
for (const [file, list] of edits) {
  const abs = path.join(root, file);
  let text = readFileSync(abs, 'utf8');
  for (const { id, rel } of list) {
    // Any link whose target ends in /<id>.md or is <id>.md, keeping the fragment.
    const linkRe = new RegExp(`\\]\\((?:[^()\\s]*/)?${id}\\.md(#[^)\\s]*)?\\)`, 'g');
    text = text.replace(linkRe, (_, frag = '') => `](${rel}${frag})`);
  }
  writeFileSync(abs, text);
  console.log(`${file}: ${list.map((e) => `${e.id} → ${e.rel}`).join('; ')}`);
}
