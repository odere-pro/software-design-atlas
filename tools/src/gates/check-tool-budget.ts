import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isObject } from '../lib/data-json.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { RpcError } from '../mcp/protocol.js';
import { Atlas, listedTool, TOOLS } from '../mcp/server.js';

export const BUDGETS_FILE = 'docs/data/tool-budgets.json';

export const OVER = { none: null, queries: 'q', pages: 'id', bands: 'band', docs: 'doc', cites: 'cite' } as const;

export const LISTS = ['queries', 'pages', 'bands', 'docs', 'cites'] as const;

export interface CallShape {
  readonly name: string;
  readonly tool: string;
  readonly args: Readonly<Record<string, string | number | boolean>>;
  readonly over: keyof typeof OVER;
  readonly ceiling: number;
  readonly measureRefusal?: boolean;
}

export interface PathStep {
  readonly tool: string;
  readonly args: Readonly<Record<string, string | number | boolean>>;
  readonly value?: string;
  readonly take?: Readonly<Record<string, string>>;
}

export interface CallPath {
  readonly name: string;
  readonly over: keyof typeof OVER;
  readonly steps: readonly PathStep[];
  readonly chars: number;
  readonly refusals: number;
}

export interface Budgets {
  readonly queries: readonly string[];
  readonly pages: readonly string[];
  readonly bands: readonly string[];
  readonly docs: readonly string[];
  readonly cites: readonly string[];
  readonly shapes: readonly CallShape[];
  readonly paths: readonly CallPath[];
  readonly toolsList: number;
}

const isWords = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string' && s !== '');
const isTextMap = (v: unknown): v is Record<string, string> => isObject(v) && Object.values(v).every((s) => typeof s === 'string' && s !== '');
const isRegExp = (source: string): boolean => {
  try {
    new RegExp(source, 'm');
    return true;
  } catch {
    return false;
  }
};
const n = (v: number): string => v.toLocaleString('en-US');

function pathProblem(paths: unknown, tools: ReadonlySet<string>): string | null {
  if (!Array.isArray(paths) || paths.length === 0) return '"paths" is not a list of one or more call paths';
  for (const [i, p] of paths.entries()) {
    if (!isObject(p) || typeof p['name'] !== 'string' || p['name'] === '') return `paths[${String(i)}] has no "name"`;
    const at = `paths[${String(i)}] (${p['name']})`;
    if (typeof p['over'] !== 'string' || !Object.hasOwn(OVER, p['over'])) return `${at}: "over" is not one of ${Object.keys(OVER).join(', ')}`;
    if (!Number.isInteger(p['chars']) || (p['chars'] as number) < 1) return `${at}: "chars" is not a whole number of characters from 1`;
    if (!Number.isInteger(p['refusals']) || (p['refusals'] as number) < 0) return `${at}: "refusals" is not a whole number from 0`;
    const steps = p['steps'];
    if (!Array.isArray(steps) || steps.length === 0) return `${at}: "steps" is not a list of one or more calls`;
    for (const [j, s] of steps.entries()) {
      const step = `${at} steps[${String(j)}]`;
      if (!isObject(s) || typeof s['tool'] !== 'string' || !tools.has(s['tool'])) return `${step}: "tool" is not one of ${[...tools].join(', ')}`;
      if (!isObject(s['args'])) return `${step}: "args" is not an object`;
      if (s['value'] !== undefined && (typeof s['value'] !== 'string' || s['value'] === '')) return `${step}: "value" is not the name of an argument`;
      const take = s['take'];
      if (take === undefined) continue;
      if (j === 0) return `${step}: "take" reads the answer before it, and the first step has none`;
      if (!isTextMap(take) || !Object.values(take).every(isRegExp)) return `${step}: "take" is not an object of regular expressions`;
    }
  }
  return null;
}

export function budgetsOf(text: string): Budgets | string {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return 'is not valid JSON';
  }
  if (!isObject(doc)) return 'is not a JSON object';
  for (const list of LISTS) {
    if (!isWords(doc[list])) return `"${list}" is not a list of one or more non-empty strings`;
  }
  const shapes = doc['shapes'];
  if (!Array.isArray(shapes) || shapes.length === 0) return '"shapes" is not a list of one or more call shapes';
  const tools = new Set(TOOLS.map((t) => t.name));
  for (const [i, s] of shapes.entries()) {
    const at = `shapes[${String(i)}]`;
    if (!isObject(s) || typeof s['name'] !== 'string' || s['name'] === '') return `${at} has no "name"`;
    if (typeof s['tool'] !== 'string' || !tools.has(s['tool'])) return `${at} (${s['name']}): "tool" is not one of ${[...tools].join(', ')}`;
    if (!isObject(s['args'])) return `${at} (${s['name']}): "args" is not an object`;
    if (typeof s['over'] !== 'string' || !Object.hasOwn(OVER, s['over'])) return `${at} (${s['name']}): "over" is not one of ${Object.keys(OVER).join(', ')}`;
    if (!Number.isInteger(s['ceiling']) || (s['ceiling'] as number) < 1) return `${at} (${s['name']}): "ceiling" is not a whole number of characters from 1`;
    if (s['measureRefusal'] !== undefined && typeof s['measureRefusal'] !== 'boolean') return `${at} (${s['name']}): "measureRefusal" is not true or false`;
  }
  const why = pathProblem(doc['paths'], tools);
  if (why !== null) return why;
  if (!Number.isInteger(doc['toolsList']) || (doc['toolsList'] as number) < 1) return '"toolsList" is not a whole number of characters from 1';
  return { queries: doc['queries'], pages: doc['pages'], bands: doc['bands'], docs: doc['docs'], cites: doc['cites'], shapes, paths: doc['paths'], toolsList: doc['toolsList'] } as unknown as Budgets;
}

export interface Measured {
  readonly shape: CallShape;
  readonly value: string | null;
  readonly chars: number;
}

const callOf = (shape: CallShape, value: string | null): string => {
  const key = OVER[shape.over];
  return `${shape.tool} (${shape.name})${key === null ? '' : ` for ${key} "${value as string}"`}`;
};

export const spec: GateSpec = {
  name: 'tool-budget',
  usage: 'usage: check-tool-budget',
  async run(ctx: GateContext): Promise<string> {
    const file = path.join(ctx.root, BUDGETS_FILE);
    if (!fs.existsSync(file)) throw new UsageError(`${BUDGETS_FILE} is missing`);
    const budgets = budgetsOf(fs.readFileSync(file, 'utf8'));
    if (typeof budgets === 'string') throw new UsageError(`${BUDGETS_FILE} ${budgets}`);

    const atlas = new Atlas(ctx.root, {}, ctx.note);
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-budget-'));
    try {
      return await measure(ctx, budgets, atlas, new Atlas(ctx.root, { ATLAS_RAG_STORE: `file:${path.join(scratch, 'store.json')}`, ATLAS_RAG_EMBED: 'hash' }, ctx.note));
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  },
};

async function answerOf(atlas: Atlas, call: string, tool: string, args: Readonly<Record<string, unknown>>): Promise<{ readonly text: string; readonly refused: boolean }> {
  try {
    const r = await atlas.call({ name: tool, arguments: tool === 'atlas_find' ? { ...args, lane: 'keyword' } : args });
    return { text: (r.content[0] as { readonly text: string }).text, refused: r.isError === true };
  } catch (e) {
    if (e instanceof RpcError) throw new UsageError(`${BUDGETS_FILE}: ${call} does not fit the tool: ${e.message}`);
    throw e;
  }
}

async function walk(ctx: GateContext, budgets: Budgets, atlas: Atlas): Promise<number> {
  let runs = 0;
  for (const p of budgets.paths) {
    const values: readonly (string | null)[] = p.over === 'none' ? [null] : budgets[p.over];
    for (const value of values) {
      const run = `path ${p.name}${value === null ? '' : ` for ${OVER[p.over] as string} "${value}"`}`;
      let chars = 0;
      let refusals = 0;
      let before = '';
      let broken = false;
      for (const [j, step] of p.steps.entries()) {
        const at = `${run}, step ${String(j + 1)} (${step.tool})`;
        if (TOOLS.find((t) => t.name === step.tool)?.op.writes === true) throw new UsageError(`${BUDGETS_FILE}: ${at} calls a tool that writes`);
        const args: Record<string, unknown> = { ...step.args, ...(step.value === undefined ? {} : { [step.value]: value }) };
        for (const [arg, source] of Object.entries(step.take ?? {})) {
          const found = new RegExp(source, 'm').exec(before)?.[1];
          if (found === undefined) {
            ctx.fail(BUDGETS_FILE, `${at} finds no "${arg}" in the answer before it, by /${source}/`);
            broken = true;
          } else args[arg] = found;
        }
        if (broken) break;
        const a = await answerOf(atlas, at, step.tool, args);
        chars += a.text.length;
        if (a.refused) refusals += 1;
        before = a.text;
      }
      if (broken) continue;
      runs += 1;
      if (chars > p.chars) ctx.fail(BUDGETS_FILE, `${run} costs ${n(chars)} characters over ${String(p.steps.length)} calls, past its ceiling of ${n(p.chars)}`);
      if (refusals > p.refusals) ctx.fail(BUDGETS_FILE, `${run} is refused ${String(refusals)} times, past its ceiling of ${String(p.refusals)}`);
    }
  }
  return runs;
}

async function measure(ctx: GateContext, budgets: Budgets, atlas: Atlas, writer: Atlas): Promise<string> {
  const measured: Measured[] = [];
  for (const shape of budgets.shapes) {
    const writes = TOOLS.find((t) => t.name === shape.tool)?.op.writes === true;
    if (writes && shape.args['dry'] !== true) throw new UsageError(`${BUDGETS_FILE}: ${shape.name} calls ${shape.tool}, which writes, without "dry": true`);
    const key = OVER[shape.over];
    const values: readonly (string | null)[] = shape.over === 'none' ? [null] : budgets[shape.over];
    for (const value of values) {
      const call = callOf(shape, value);
      const { text, refused } = await answerOf(writes ? writer : atlas, call, shape.tool, { ...shape.args, ...(key === null ? {} : { [key]: value }) });
      if (refused && shape.measureRefusal !== true) {
        ctx.fail(BUDGETS_FILE, `${call} was refused: ${text}`);
        continue;
      }
      measured.push({ shape, value, chars: text.length });
      if (text.length > shape.ceiling) ctx.fail(BUDGETS_FILE, `${call} answers ${n(text.length)} characters, over its ceiling of ${n(shape.ceiling)}`);
    }
  }

  const named = new Set(budgets.shapes.map((s) => s.tool));
  for (const t of TOOLS) if (!named.has(t.name)) ctx.fail(BUDGETS_FILE, `${t.name} has no call shape: add one, measured, so its answers have a ceiling`);

  const runs = await walk(ctx, budgets, atlas);

  const listed = JSON.stringify({ tools: TOOLS.map(listedTool) }).length;
  if (listed > budgets.toolsList) ctx.fail(BUDGETS_FILE, `tools/list is ${n(listed)} characters, over its ceiling of ${n(budgets.toolsList)}; shorten a tool's description in tools/src/kb/ops.ts`);

  if (measured.length === 0) return '';
  const top = measured.reduce((a, b) => (b.chars / b.shape.ceiling > a.chars / a.shape.ceiling ? b : a));
  const share = Math.round((top.chars / top.shape.ceiling) * 100);
  return `[tool-budget] ${n(measured.length)} calls over ${n(budgets.shapes.length)} call shapes are inside their ceilings; the largest share is ${String(share)}%, ${callOf(top.shape, top.value)}, ${n(top.chars)} of ${n(top.shape.ceiling)} characters; ${n(runs)} runs of ${n(budgets.paths.length)} paths are inside theirs; tools/list is ${n(listed)} of ${n(budgets.toolsList)}`;
}

main(spec, import.meta.url);
