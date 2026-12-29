/**
 * Run the code sketches of the pages, so a later edit cannot break one unseen.
 *
 * A sketch is a claim about behaviour, and reading it is a poor check: a
 * rollback that loses rows and a hash that repeats its collisions both read
 * well. Each file `tests/sketches/<page id>.mjs` default-exports a list of
 * cases for that page's code fences, and this gate runs them against the code
 * as the page prints it today:
 *
 *   has      text found in exactly one code fence of the page: which sketch
 *   proves   the promise of the page the case holds, in one sentence
 *   get      the names the sketch declares that the case needs
 *   stubs    a function returning stand-ins for the names it does not declare
 *   modules  replacements for what it imports; other imports are Node's own
 *   run      the check itself, given the names, `assert` and the stand-ins
 *   notRun   instead of all but `has`: why this sketch cannot run
 *
 * A page with no case file is not a finding: the count in the summary says how
 * many pages are held. A case whose sketch is gone is one, so a case file
 * cannot outlive what it tests.
 *
 * Whatever a sketch or a case does wrong is a finding, never a crash: a case
 * file that throws on import, a case without the keys above, a promise nobody
 * handles, a throw from a timer, a call to `process.exit`. The one thing not
 * caught is a loop that never yields, which no timer in this process can cut.
 * `console.log` is silent while cases run, since stdout holds the summary line
 * alone; print with `console.error` while writing a case.
 *
 * Usage: check-sketches [--page <id> …]   (no page: every case file)
 *        (0 pass · 1 findings · 2 misuse)
 */

import nodeAssert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setImmediate as tick, setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import ts from 'typescript';

import { gitFiles } from '../lib/exec.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';

/** Where the case files live, one per page, named by the page id. */
export const CASE_DIR = 'tests/sketches';
/** How long one case may take before it is a finding. */
export const CASE_LIMIT_MS = 10_000;
/** How long a page's leftover timers may still report a failure before the next page starts. */
export const DRAIN_MS = 500;
/** The most of an error message a finding repeats. */
const WHY_CHARS = 300;

type Names = Record<string, unknown>;
export interface Case {
  readonly has: string;
  readonly notRun?: string;
  readonly proves?: string;
  readonly get?: readonly string[];
  readonly stubs?: () => Names;
  readonly modules?: Names;
  readonly run?: (names: Names, tools: { assert: typeof nodeAssert; stubs: Names }) => unknown;
}

/** Every code fence of a page but its diagrams, without the indent of a list item. */
export function fences(markdown: string): { line: number; lang: string; code: string }[] {
  const out: { line: number; lang: string; code: string }[] = [];
  const re = /^([ \t]*)(`{3,}|~{3,})([\w-]+)[^\n]*\n([\s\S]*?)^\1\2[ \t]*$/gm;
  for (const m of markdown.matchAll(re)) {
    const [, indent = '', , lang = '', body = ''] = m;
    if (lang === 'mermaid') continue;
    const code = body.split('\n').map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l)).join('\n');
    out.push({ line: markdown.slice(0, m.index).split('\n').length, lang, code });
  }
  return out;
}

/** Run a sketch with its stand-ins in scope and hand back the names asked for. */
export async function load(code: string, c: Case, stubs: Names): Promise<Names> {
  const js = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const own = createRequire(import.meta.url);
  const require = (name: string): unknown => c.modules?.[name] ?? own(name);
  // The constructor every async function shares, this one included.
  const AsyncFunction = load.constructor as new (...a: string[]) => (...a: unknown[]) => Promise<Names>;
  const body = `${js}\nreturn { ${(c.get ?? []).join(', ')} };`;
  return new AsyncFunction('require', 'exports', ...Object.keys(stubs), body)(require, {}, ...Object.values(stubs));
}

/** An error as one line: an assertion puts its two values below its first line. */
export function why(e: unknown): string {
  const text = stripVTControlCharacters(e instanceof Error ? e.message || e.name : String(e));
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > WHY_CHARS ? `${line.slice(0, WHY_CHARS)}…` : line;
}

/** What is wrong with a case's shape, or null. A case that checks nothing must not count as held. */
export function misshapen(c: Partial<Case> | null | undefined): string | null {
  const text = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';
  if (!text(c?.has)) return 'has no `has`, the text that finds its sketch';
  if (c?.notRun !== undefined) return text(c.notRun) ? null : 'has an empty `notRun`: say why the sketch cannot run';
  if (!text(c?.proves)) return 'has no `proves`, the promise it holds';
  return typeof c?.run === 'function' ? null : 'has neither a `run` function nor a `notRun` reason';
}

/** Where a failure goes that no case awaited: the running case, or its file once the case is over. */
interface Stray {
  report(e: unknown): void;
}

/**
 * Take over what a sketch could end or litter the process with, and hand back
 * the undo. Other listeners step aside meanwhile, so each failure is told once.
 */
function hold(stray: Stray): () => void {
  const heard = (e: unknown): void => stray.report(e);
  const undo = ['uncaughtException', 'unhandledRejection'].map((name) => {
    const before = process.rawListeners(name) as ((e: unknown) => void)[];
    process.removeAllListeners(name).on(name, heard);
    return (): void => {
      process.removeAllListeners(name);
      for (const listener of before) process.on(name, listener);
    };
  });
  const { exit } = process;
  process.exit = () => {
    throw new Error('it called process.exit');
  };
  const { log, info, debug } = console;
  console.log = console.info = console.debug = () => {};
  return () => {
    Object.assign(console, { log, info, debug });
    process.exit = exit;
    for (const back of undo) back();
  };
}

const timers = (): number => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;

/** Wait for the timers a page's cases left behind, for a while: one may still throw. */
async function drain(baseline: number): Promise<void> {
  const end = performance.now() + DRAIN_MS;
  while (timers() > baseline && performance.now() < end) await sleep(5);
}

async function runCase(code: string, c: Case, stray: Stray): Promise<void> {
  const { run } = c as Required<Case>; // `misshapen` has passed the case.
  const stubs = c.stubs?.() ?? {};
  let timer: NodeJS.Timeout | undefined;
  const cut = new Promise<never>((_, reject) => {
    stray.report = reject;
    timer = setTimeout(() => reject(new Error(`took longer than ${CASE_LIMIT_MS} ms`)), CASE_LIMIT_MS);
  });
  const work = (async () => {
    await run(await load(code, c, stubs), { assert: nodeAssert, stubs });
    await tick(); // Node reports an unhandled rejection before this resolves.
  })();
  try {
    await Promise.race([work, cut]);
  } finally {
    clearTimeout(timer);
  }
}

/** The cases of one file, or null when it holds none the gate can read. */
async function readCases(ctx: GateContext, file: string): Promise<Case[] | null> {
  let cases: unknown;
  try {
    cases = ((await import(pathToFileURL(path.join(ctx.root, file)).href)) as { default?: unknown }).default;
  } catch (e) {
    ctx.fail(file, `cannot be loaded: ${why(e)}`);
    return null;
  }
  if (Array.isArray(cases) && cases.length > 0) return cases as Case[];
  ctx.fail(file, 'does not default-export a list of cases');
  return null;
}

export const spec: GateSpec = {
  name: 'sketches',
  usage: 'usage: check-sketches [--page <id> …]   (no page: every case file under tests/sketches/)',
  options: ['--page'],
  async run(ctx: GateContext): Promise<string> {
    const onDisk = (f: string): boolean => fs.existsSync(path.join(ctx.root, f));
    const files =
      ctx.values.get('--page')?.map((id) => `${CASE_DIR}/${id}.mjs`) ??
      gitFiles(ctx.root, [`${CASE_DIR}/*.mjs`]).filter(onDisk);
    for (const f of files) if (!onDisk(f)) throw new UsageError(`no case file ${f}`);
    if (files.length === 0) ctx.failLine(`no case file under ${CASE_DIR}/, so no sketch is held`);
    const pages = new Map(
      gitFiles(ctx.root, ['docs/**/*.md']).filter(onDisk).map((f) => [path.basename(f, '.md'), f]),
    );
    let ran = 0;
    let read = 0;

    /** Hold one page's sketches to its case file. */
    const check = async (file: string, stray: Stray): Promise<void> => {
      const page = pages.get(path.basename(file, '.mjs'));
      if (!page) {
        ctx.fail(file, 'no page under docs/ has this id: rename the case file with the page, or delete it');
        return;
      }
      const code = fences(fs.readFileSync(path.join(ctx.root, page), 'utf8'));
      for (const [i, c] of ((await readCases(ctx, file)) ?? []).entries()) {
        const wrong = misshapen(c);
        if (wrong !== null) {
          ctx.fail(file, `case ${i + 1} ${wrong}`);
          continue;
        }
        const hits = code.filter((f) => f.code.includes(c.has));
        const hit = hits[0];
        if (!hit || hits.length > 1) {
          ctx.fail(file, `"${c.has}" is in ${hits.length} code fences of ${page}, not one: point the case at its sketch`);
          continue;
        }
        if (c.notRun !== undefined) {
          read++;
          continue;
        }
        const between = stray.report;
        try {
          await runCase(hit.code, c, stray);
          ran++;
        } catch (e) {
          ctx.fail(page, `the sketch does not hold "${c.proves}": ${why(e)}`, hit.line);
        } finally {
          stray.report = between;
        }
      }
    };

    for (const file of files) {
      const stray: Stray = {
        report: (e) => ctx.fail(file, `something failed outside any running case: ${why(e)}`),
      };
      const release = hold(stray);
      try {
        const baseline = timers();
        await check(file, stray);
        await tick();
        await drain(baseline);
      } finally {
        release();
      }
    }
    return `[${ctx.name}] ${ran} sketch cases hold on ${files.length} pages; ${read} sketches are marked as read, not run`;
  },
};

main(spec, import.meta.url);
