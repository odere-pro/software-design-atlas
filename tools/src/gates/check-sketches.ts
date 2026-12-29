import nodeAssert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setImmediate as tick, setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import ts from 'typescript';

import { gitFiles } from '../lib/exec.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';

export const CASE_DIR = 'tests/sketches';
export const CASE_LIMIT_MS = 10_000;
export const DRAIN_MS = 500;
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

export async function load(code: string, c: Case, stubs: Names): Promise<Names> {
  const js = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const own = createRequire(import.meta.url);
  const require = (name: string): unknown => c.modules?.[name] ?? own(name);
  const AsyncFunction = load.constructor as new (...a: string[]) => (...a: unknown[]) => Promise<Names>;
  const body = `${js}\nreturn { ${(c.get ?? []).join(', ')} };`;
  return new AsyncFunction('require', 'exports', ...Object.keys(stubs), body)(require, {}, ...Object.values(stubs));
}

export function why(e: unknown): string {
  const text = stripVTControlCharacters(e instanceof Error ? e.message || e.name : String(e));
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > WHY_CHARS ? `${line.slice(0, WHY_CHARS)}…` : line;
}

export function misshapen(c: Partial<Case> | null | undefined): string | null {
  const text = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';
  if (!text(c?.has)) return 'has no `has`, the text that finds its sketch';
  if (c?.notRun !== undefined) return text(c.notRun) ? null : 'has an empty `notRun`: say why the sketch cannot run';
  if (!text(c?.proves)) return 'has no `proves`, the promise it holds';
  return typeof c?.run === 'function' ? null : 'has neither a `run` function nor a `notRun` reason';
}

interface Stray {
  report(e: unknown): void;
}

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

interface CaseTimers {
  drain(): Promise<void>;
  stop(): void;
}

function watchTimers(): CaseTimers {
  const open = new Map<number, NodeJS.Timeout>();
  let watching = true;
  const hook = createHook({
    init(id, type, _trigger, resource) {
      if (watching && type === 'Timeout') open.set(id, resource as NodeJS.Timeout);
    },
    destroy(id) {
      open.delete(id);
    },
  }).enable();
  const pending = (): boolean => [...open.values()].some((timer) => timer.hasRef());
  return {
    async drain() {
      watching = false;
      const end = performance.now() + DRAIN_MS;
      while (pending() && performance.now() < end) await sleep(5);
    },
    stop: () => void hook.disable(),
  };
}

async function runCase(code: string, c: Case, stray: Stray): Promise<void> {
  const { run } = c as Required<Case>;
  const stubs = c.stubs?.() ?? {};
  let timer: NodeJS.Timeout | undefined;
  const cut = new Promise<never>((_, reject) => {
    stray.report = reject;
    timer = setTimeout(() => reject(new Error(`took longer than ${CASE_LIMIT_MS} ms`)), CASE_LIMIT_MS);
  });
  const work = (async () => {
    await run(await load(code, c, stubs), { assert: nodeAssert, stubs });
    await tick();
  })();
  try {
    await Promise.race([work, cut]);
  } finally {
    clearTimeout(timer);
  }
}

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
      const timers = watchTimers();
      try {
        await check(file, stray);
        await tick();
        await timers.drain();
      } finally {
        timers.stop();
        release();
      }
    }
    return `[${ctx.name}] ${ran} sketch cases hold on ${files.length} pages; ${read} sketches are marked as read, not run`;
  },
};

main(spec, import.meta.url);
