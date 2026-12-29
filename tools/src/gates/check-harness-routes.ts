import fs from 'node:fs';
import path from 'node:path';

import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { linkTargets, resolveTarget } from '../lib/links.js';
import { bashAllows, coverOf, namedCommands, reachedWrite } from '../lib/permissions.js';
import { outsideFences } from '../lib/context-docs.js';
import { findLayers } from './check-context-layers.js';
import { CLAUDE, CLAUDE_DIRS, claudeDirs } from './check-harness.js';
import { SETTINGS } from './check-harness.js';

export const UNTRACKED: ReadonlyArray<readonly [prefix: string, madeBy: string | null]> = [
  ['tmp/', null],
  ['tmp/kb-fact-check/', 'node .claude/skills/kb-fact-check/fetch.mjs'],
  ['tmp/kb-harvest/', 'node .claude/skills/kb-harvest/harvest.mjs'],
  ['tmp/site-extract/', 'node .claude/skills/site-extract/structure.mjs'],
  ['tmp/designs/', 'mkdir -p tmp/designs/'],
  ['tools/coverage/', 'make tools-test'],
  ['node_modules/', 'make install'],
  ['site/dist/', 'make site-build'],
  ['site/.astro/', 'make site-build'],
  ['.claude/settings.local.json', null],
];

export const PROMPT_KEPT: ReadonlyArray<readonly [prefix: string, reason: string]> = [
  ['sed', 'edits files in place with -i, and a page change goes through the kb.mjs writers'],
  ['node -e', 'runs whatever code it is handed, so allowing it allows everything'],
  ['git mv', 'moves tracked files in a tree other sessions share'],
  ['git config', 'changes how git behaves for every session in the clone'],
  ['gh issue', 'writes to GitHub, where other people read it'],
  ['gh api', 'can write anything the token can, and a read looks like a write'],
  ['head', 'read-only, but not on the allow list the owner chose; a skill that pipes into it prompts once'],
  ['git checkout', 'overwrites a file from the index other sessions share; restore with git show HEAD:<path> instead'],
  ['bash tests/run.sh', 'the owner allowed the whole-suite run exactly; one file with its flags asks first'],
  ['python3', 'runs whatever file it is handed, so a script that ships with a skill asks first'],
];

export const WRITES: readonly string[] = [
  'rm', 'rmdir', 'cp', 'mv', 'ln', 'touch', 'tee', 'dd', 'chmod', 'chown', 'truncate', 'sed', 'perl', 'awk',
  'curl', 'wget', 'rsync', 'eval', 'exec', 'xargs', 'bash -c', 'sh -c', 'zsh -c', 'node -e', 'node --eval',
  'node -p', 'node --print', 'npx', 'npm install', 'npm i', 'npm ci', 'npm run', 'npm exec', 'python', 'python3',
  'git commit', 'git push', 'git checkout', 'git restore', 'git reset', 'git stash', 'git mv', 'git rm',
  'git clean', 'git config', 'git rebase', 'git merge', 'git cherry-pick', 'git branch', 'git tag',
  'git worktree', 'git switch', 'git pull', 'git fetch', 'git apply', 'git am', 'gh',
];

export function allowProblems(allowed: readonly string[]): string[] {
  const out: string[] = [];
  for (const p of allowed) {
    const w = reachedWrite(p, WRITES);
    if (w === null) continue;
    out.push(
      `permissions.allow holds Bash(${p}), which lets \`${w}\` run with no prompt — the list holds read-only and ` +
        'repo-script commands only; drop the entry, or narrow it to a read',
    );
  }
  return out;
}

export function commandProblems(text: string, allowed: readonly string[]): { line: number; what: string }[] {
  const kept = PROMPT_KEPT.map(([prefix]) => prefix);
  const out: { line: number; what: string }[] = [];
  for (const [cmd, how] of namedCommands(text)) {
    if (coverOf(cmd, allowed, kept, how) !== null) continue;
    const { line, cut, template } = how;
    const shown = template ? `${cmd}…` : cut ? `${cmd} …` : cmd;
    out.push({
      line,
      what:
        `names \`${shown}\`, which no permissions.allow entry in ${SETTINGS} covers and PROMPT_KEPT does not list — ` +
        'a session that follows it stops on a permission prompt; allow it, or keep the prompt with a reason in ' +
        'PROMPT_KEPT in tools/src/gates/check-harness-routes.ts',
    });
  }
  return out;
}

export function allowedCommands(root: string): string[] {
  try {
    return bashAllows(JSON.parse(fs.readFileSync(path.join(root, SETTINGS), 'utf8')));
  } catch {
    return [];
  }
}

const PATH_CHAR = /[\w./-]/;

export function untrackedMentions(text: string): Map<string, number> {
  const rows = [...UNTRACKED].sort((a, b) => b[0].length - a[0].length);
  const out = new Map<string, number>();
  text.split('\n').forEach((line, i) => {
    for (let at = 0; at < line.length; at += 1) {
      if (at > 0 && PATH_CHAR.test(line[at - 1] as string)) continue;
      const from = line.startsWith('./', at) ? at + 2 : at;
      const row = rows.find(([prefix]) => line.startsWith(prefix, from));
      if (row === undefined) continue;
      if (!out.has(row[0])) out.set(row[0], i + 1);
      at = from + row[0].length - 1;
    }
  });
  return out;
}

export function untrackedProblems(text: string): { line: number; what: string }[] {
  const out: { line: number; what: string }[] = [];
  const made = new Map(UNTRACKED);
  for (const [prefix, line] of untrackedMentions(text)) {
    const madeBy = made.get(prefix) as string | null;
    if (madeBy === null) {
      out.push({
        line,
        what: `points at ${prefix}, which is untracked by design and nothing makes — the route is dead on every checkout but its author's`,
      });
    } else if (!text.includes(madeBy)) {
      out.push({
        line,
        what: `points at ${prefix} without naming \`${madeBy}\`, the command that makes it — say how to make the path exist before sending a session there`,
      });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

export function withoutCodeSpans(text: string): string {
  return text.replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));
}

export function layerFiles(root: string): string[] {
  return findLayers(root);
}

export function harnessFiles(root: string): string[] {
  const out: string[] = [];
  const present = claudeDirs(root);
  for (const [name, d] of Object.entries(CLAUDE_DIRS)) {
    if (d.reads.length === 0 || d.entry === null || !present.includes(name)) continue;
    const folder = 'folder' in d.entry;
    const walk = (rel: string, depth: number): void => {
      for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const child = `${rel}/${e.name}`;
        if (e.isDirectory()) {
          if (folder) walk(child, depth + 1);
        } else if (d.reads.includes(path.extname(e.name)) && (folder ? depth > 0 : true)) {
          out.push(child);
        }
      }
    };
    walk(`${CLAUDE}/${name}`, 0);
  }
  return out.sort();
}

export const spec: GateSpec = {
  name: 'harness-routes',
  usage: 'usage: check-harness-routes   (no arguments)',
  run(ctx: GateContext): string {
    const abs = path.join(ctx.root, CLAUDE);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      return '[harness-routes] no .claude/ folder — 0 harness files checked';
    }

    const files = harnessFiles(ctx.root);
    const layers = layerFiles(ctx.root);
    const allowed = allowedCommands(ctx.root);
    for (const what of allowProblems(allowed)) ctx.fail(SETTINGS, what);
    let links = 0;
    let named = 0;
    let commands = 0;
    for (const rel of files) {
      const text = fs.readFileSync(path.join(ctx.root, rel), 'utf8');
      withoutCodeSpans(outsideFences(text))
        .split('\n')
        .forEach((line, i) => {
          for (const t of linkTargets(line)) {
            const resolved = resolveTarget(rel, t);
            if (resolved === null) continue;
            links += 1;
            if (!fs.existsSync(path.join(ctx.root, resolved))) {
              ctx.fail(rel, `dead link: (${t}) resolves to ${resolved}, which does not exist`, i + 1);
            }
          }
        });
      const mentions = untrackedMentions(text);
      const problems = untrackedProblems(text);
      named += mentions.size - problems.length;
      for (const p of problems) ctx.fail(rel, p.what, p.line);
      const uncovered = commandProblems(text, allowed);
      commands += namedCommands(text).size - uncovered.length;
      for (const p of uncovered) ctx.fail(rel, p.what, p.line);
    }
    for (const rel of layers) {
      const text = fs.readFileSync(path.join(ctx.root, rel), 'utf8');
      const uncovered = commandProblems(text, allowed);
      commands += namedCommands(text).size - uncovered.length;
      for (const p of uncovered) ctx.fail(rel, p.what, p.line);
    }

    return (
      `[harness-routes] ${files.length} harness files route to live paths: ${links} links resolve, ` +
      `${named} untracked ${named === 1 ? 'path names its' : 'paths name their'} command, ` +
      `${commands} named ${commands === 1 ? 'command is' : 'commands are'} allowed or prompt-kept`
    );
  },
};

main(spec, import.meta.url);
