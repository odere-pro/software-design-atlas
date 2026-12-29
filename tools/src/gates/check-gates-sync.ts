import fs from 'node:fs';
import path from 'node:path';

import {
  anchorOf,
  CHANGE_PLACE,
  ciJobs,
  COUNT_BLOCK,
  COUNT_FILES,
  fileOf,
  FIX,
  readRegistry,
  renderGateCount,
  SRC,
  TRIAGE,
  workflowOf,
  type Gate,
  type Registry,
} from '../gen/gen-gates.js';
import { markers } from '../lib/generated.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';

const MAKEFILE = 'Makefile';
const PROGRAM_DIRS: readonly [string, string][] = [
  ['tools/src/gates', 'check-'],
  ['tools/src/gen', 'gen-'],
];
const DEFAULT_TARGET = 'validate';
const DRIVER = 'node_modules/.bin/tsx tools/src/run-gates.ts';

const GATE_TARGETS = ['validate', 'tools-test'];

export interface Step {
  name: string;
  job: string;
  body: string;
}

export function readSteps(text: string): Step[] {
  const lines = text.split('\n');
  const steps: Step[] = [];
  let inJobs = false;
  let job = '';
  let current: Step | null = null;

  const close = (): void => {
    if (current !== null && current.name !== '') steps.push(current);
    current = null;
  };

  for (const line of lines) {
    if (/^\S/.test(line)) {
      close();
      inJobs = line.trimEnd() === 'jobs:';
      continue;
    }
    if (!inJobs) continue;

    const jobKey = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (jobKey) {
      close();
      job = jobKey[1] as string;
      continue;
    }
    if (/^ {6}- /.test(line)) {
      close();
      const named = /^ {6}- name:\s*(.+?)\s*$/.exec(line);
      current = { name: named ? unquote(named[1] as string) : '', job, body: `${line}\n` };
      continue;
    }
    if (current !== null) {
      if (/^ {8}\S/.test(line) || /^ {9,}/.test(line) || line.trim() === '') {
        const named = /^ {8}name:\s*(.+?)\s*$/.exec(line);
        if (named) current.name = unquote(named[1] as string);
        current.body += `${line}\n`;
        continue;
      }
      close();
    }
  }
  close();
  return steps;
}

const unquote = (s: string): string =>
  (s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) ? s.slice(1, -1) : s;

export function normalise(s: string): string {
  return s
    .replace(/\$\(TSX\)/g, 'node_modules/.bin/tsx')
    .replace(/\$\(DRIVER\)/g, DRIVER)
    .replace(/\\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function runsCommand(haystack: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9._/-])${escaped}`).test(haystack);
}

export function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, '')
    .replace(/ /g, '-');
}

function headingAnchors(text: string): Set<string> {
  const out = new Set<string>();
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const h = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (h) out.add(slug(h[1] as string));
    for (const m of line.matchAll(/<a id="([^"]+)"/g)) out.add(m[1] as string);
  }
  return out;
}

export function programsOf(g: Gate): string[] {
  const out = new Set<string>();
  for (const text of [g.wired, g.local_command, g.command]) {
    for (const m of (text ?? '').matchAll(/(?<![\w./-])tools\/src\/(?:gates|gen|rag)\/[\w-]+\.ts/g)) out.add(m[0]);
  }
  return [...out];
}

function gateTarget(root: string, command: string): string | null {
  const stem = /\bmake gate G=([\w-]+)/.exec(command)?.[1];
  if (stem === undefined) return null;
  for (const [dir] of PROGRAM_DIRS) {
    const f = `${dir}/${stem}.ts`;
    if (fs.existsSync(path.join(root, f))) return f;
  }
  return `${PROGRAM_DIRS[0]?.[0] as string}/${stem}.ts`;
}

function checkWorkflow(ctx: GateContext, reg: Registry, where: string, file: string): number {
  const abs = path.join(ctx.root, file);
  const claimed = reg.gates.filter((g) => g.runs.includes(where));
  if (!fs.existsSync(abs)) {
    if (claimed.length > 0) {
      ctx.fail(file, `does not exist, but ${claimed.length} registry row(s) say they run there`);
    }
    return 0;
  }
  const steps = readSteps(fs.readFileSync(abs, 'utf8'));
  const byName = new Map(steps.map((s) => [s.name, s]));
  const perJob = new Map<string, number>();
  for (const g of claimed) {
    if (g.ci_job !== undefined) perJob.set(g.ci_job, (perJob.get(g.ci_job) ?? 0) + 1);
  }

  for (const g of claimed) {
    if (g.ci_step === undefined) {
      ctx.fail(SRC, `${g.id} runs in ${where} but declares no ci_step`);
      continue;
    }
    const step = byName.get(g.ci_step);
    if (step === undefined) {
      ctx.fail(file, `no step named "${g.ci_step}" — registered by ${g.id} in ${SRC}`);
      continue;
    }
    if (g.ci_job !== undefined && step.job !== g.ci_job) {
      ctx.fail(file, `step "${g.ci_step}" is in job "${step.job}", registry says "${g.ci_job}"`);
    }
    if (g.wired !== undefined && !runsCommand(normalise(step.body), normalise(g.wired))) {
      ctx.fail(file, `step "${g.ci_step}" does not run the registry's command: ${g.wired}`);
    }
    const crowded = (perJob.get(step.job) ?? 0) > 1;
    if (crowded && !/^ {8}if:/m.test(step.body)) {
      ctx.fail(
        file,
        `step "${g.ci_step}" has no \`if:\` — one red gate before it would hide it. ` +
          "Add `if: ${{ !cancelled() && steps.setup.outcome == 'success' }}`",
      );
    }
  }

  const registered = new Set(claimed.map((g) => g.ci_step));
  const setup = new Set(Object.keys(reg.setup_steps ?? {}));
  for (const step of steps) {
    if (registered.has(step.name) || setup.has(step.name)) continue;
    ctx.fail(
      file,
      `step "${step.name}" (job ${step.job}) is in no registry entry — add it to ${SRC}, ` +
        'or to setup_steps there if it checks nothing',
    );
  }
  return 1;
}

function checkJobs(ctx: GateContext, reg: Registry, file: string): void {
  const abs = path.join(ctx.root, file);
  if (!fs.existsSync(abs)) return;
  const present = new Set(
    readSteps(fs.readFileSync(abs, 'utf8'))
      .map((s) => s.job)
      .filter((j) => j !== ''),
  );
  const withGates = new Set(ciJobs(reg));
  const reporting = reg.reporting_jobs ?? {};

  for (const job of [...present].sort()) {
    if (withGates.has(job) || reporting[job] !== undefined) continue;
    ctx.fail(
      file,
      `job "${job}" holds no gate and is in no reporting_jobs entry — add it to ${SRC} with the reason it checks nothing`,
    );
  }
  for (const job of Object.keys(reporting).sort()) {
    if (!present.has(job)) {
      ctx.fail(SRC, `reporting_jobs names "${job}", which is not a job in ${file}`);
    } else if (withGates.has(job)) {
      ctx.fail(
        SRC,
        `reporting_jobs names "${job}", but registry gates run there — a job holding a gate is a gate job`,
      );
    }
  }
}

export function readJobConditions(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  let inJobs = false;
  let job = '';
  let collecting = false;

  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) {
      inJobs = line.trimEnd() === 'jobs:';
      job = '';
      collecting = false;
      continue;
    }
    if (!inJobs) continue;

    const jobKey = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (jobKey) {
      job = jobKey[1] as string;
      collecting = false;
      continue;
    }
    if (job === '') continue;

    const cond = /^ {4}if:\s*(.*)$/.exec(line);
    if (cond) {
      const head = (cond[1] as string).trim();
      found[job] = head === '>-' || head === '>' || head === '|' ? '' : head;
      collecting = true;
      continue;
    }
    if (collecting) {
      if (/^ {4}\S/.test(line)) {
        collecting = false;
        continue;
      }
      if (line.trim() !== '') found[job] = `${found[job] as string} ${line.trim()}`.trim();
    }
  }
  return found;
}

function checkConditionalJobs(ctx: GateContext, reg: Registry, file: string): void {
  const abs = path.join(ctx.root, file);
  if (!fs.existsSync(abs)) return;
  const text = fs.readFileSync(abs, 'utf8');
  const conditions = readJobConditions(text);
  const declared = reg.conditional_jobs ?? {};
  const jobs = new Set(
    readSteps(text)
      .map((step) => step.job)
      .filter((j) => j !== ''),
  );
  const gates = (c: string): boolean => /github\.event_name|github\.ref\b/.test(c);

  for (const job of Object.keys(declared).sort()) {
    if (!jobs.has(job)) {
      ctx.fail(SRC, `conditional_jobs names "${job}", which is not a job in ${file}`);
      continue;
    }
    const cond = conditions[job];
    if (cond === undefined || cond === '') {
      ctx.fail(
        file,
        `job "${job}" is in conditional_jobs but has no \`if:\` — it runs on every change, and the generated counts promise it does not`,
      );
    } else if (!gates(cond)) {
      ctx.fail(
        file,
        `job "${job}" has an \`if:\` that turns on neither \`github.event_name\` nor \`github.ref\` — say in ${SRC} what makes it conditional`,
      );
    }
  }
  for (const [job, cond] of Object.entries(conditions).sort()) {
    if (declared[job] !== undefined || !gates(cond)) continue;
    ctx.fail(
      SRC,
      `job "${job}" in ${file} is gated on the event, so an ordinary change skips it — add it to ` +
        'conditional_jobs with the reason, or the generated counts promise checks nobody starts',
    );
  }
}

function checkMakefile(ctx: GateContext, reg: Registry): void {
  const abs = path.join(ctx.root, MAKEFILE);
  if (!fs.existsSync(abs)) {
    ctx.fail(MAKEFILE, 'is missing — the driver targets live there');
    return;
  }
  const raw = fs.readFileSync(abs, 'utf8');
  const text = normalise(raw);
  const targets = new Set<string>();

  for (const g of reg.gates) {
    if (g.local_command !== undefined && !g.runs.includes('local')) {
      ctx.fail(SRC, `${g.id} declares local_command but does not run locally — add "local" to runs`);
    }
    if (!g.runs.includes('local')) continue;
    if (g.local_command !== undefined) {
      targets.add(g.local_target ?? DEFAULT_TARGET);
      if (g.wired !== undefined && !runsCommand(normalise(g.local_command), normalise(g.wired))) {
        ctx.fail(SRC, `${g.id}'s local_command does not contain the command CI runs: ${g.wired}`);
      }
      continue;
    }
    if (g.wired === undefined) continue;
    if (!runsCommand(text, normalise(g.wired))) {
      ctx.fail(MAKEFILE, `runs nothing matching ${g.id}'s command: ${g.wired}`);
    }
  }

  for (const t of [...targets].sort()) {
    if (!new RegExp(`^${t}:`, 'm').test(raw)) {
      ctx.fail(MAKEFILE, `has no \`${t}\` target, but gates in ${SRC} name it as their local_target`);
      continue;
    }
    const wanted = t === DEFAULT_TARGET ? DRIVER : `${DRIVER} --target ${t}`;
    const recipe = recipeLines(raw)
      .filter((r) => r.target === t)
      .map((r) => normalise(r.text))
      .join(' ; ');
    if (!runsCommand(recipe, wanted)) {
      ctx.fail(MAKEFILE, `\`${t}\` does not run the collecting driver — expected: ${wanted}`);
    }
  }

  const wired = reg.gates.filter((g) => g.wired !== undefined).map((g) => normalise(g.wired as string));
  for (const { target, line, text: cmd } of recipeLines(raw)) {
    if (!GATE_TARGETS.includes(target)) continue;
    if (!/tools\/src\/(gates|gen)\//.test(cmd)) continue;
    if (wired.some((w) => runsCommand(normalise(cmd), w))) continue;
    ctx.fail(MAKEFILE, `\`${target}\` runs a gate no registry entry claims: ${cmd.trim()} — add it to ${SRC}`, line);
  }
}

export function recipeLines(text: string): { target: string; line: number; text: string }[] {
  const out: { target: string; line: number; text: string }[] = [];
  let target = '';
  text.split('\n').forEach((raw, i) => {
    if (raw.startsWith('\t')) {
      if (target !== '') out.push({ target, line: i + 1, text: raw.slice(1) });
      return;
    }
    const rule = /^([A-Za-z0-9_.-]+):(?!=)/.exec(raw);
    target = rule ? (rule[1] as string) : '';
  });
  return out;
}

function checkPrograms(ctx: GateContext, reg: Registry): void {
  const claimed = new Set<string>();
  for (const g of reg.gates) {
    const programs = programsOf(g);
    const viaMake = gateTarget(ctx.root, g.command);
    if (viaMake !== null) programs.push(viaMake);
    for (const p of new Set(programs)) {
      claimed.add(p);
      if (!fs.existsSync(path.join(ctx.root, p))) ctx.fail(SRC, `${g.id} runs ${p}, which does not exist`);
    }
  }
  const unclaimed = (rel: string): void => {
    if (!claimed.has(rel)) ctx.fail(rel, `is a check gate no registry entry runs — add it to ${SRC} and wire it, or delete it`);
  };
  for (const [dir, prefix] of PROGRAM_DIRS) {
    const abs = path.join(ctx.root, dir);
    if (!fs.existsSync(abs)) continue;
    for (const file of fs.readdirSync(abs).sort()) {
      if (!file.startsWith(prefix) || !file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
      unclaimed(`${dir}/${file}`);
    }
  }
}

function checkRunbooks(ctx: GateContext, reg: Registry): void {
  const cache = new Map<string, Set<string> | null>();
  const anchorsOf = (file: string): Set<string> | null => {
    if (!cache.has(file)) {
      const abs = path.join(ctx.root, file);
      cache.set(file, fs.existsSync(abs) ? headingAnchors(fs.readFileSync(abs, 'utf8')) : null);
    }
    return cache.get(file) ?? null;
  };

  for (const g of reg.gates) {
    const file = fileOf(g.runbook);
    const anchors = anchorsOf(file);
    if (anchors === null) {
      ctx.fail(SRC, `${g.id} points at ${file}, which does not exist`);
      continue;
    }
    const anchor = anchorOf(g.runbook);
    if (anchor !== null && !anchors.has(anchor)) {
      ctx.fail(file, `has no heading "#${anchor}" — ${g.id} links there`);
    }
  }

  const triage = anchorsOf(TRIAGE);
  for (const s of reg.symptoms) {
    if (triage === null) {
      ctx.fail(SRC, `symptoms link into ${TRIAGE}, which does not exist`);
      break;
    }
    if (!triage.has(s.anchor)) {
      ctx.fail(TRIAGE, `has no heading "#${s.anchor}" — the "${s.name}" symptom row links there`);
    }
  }
}

function checkCounts(ctx: GateContext, reg: Registry): void {
  const [open, close] = markers(COUNT_BLOCK);
  const wanted = `\n\n${renderGateCount(reg).join('\n')}\n\n`;
  for (const file of COUNT_FILES) {
    const abs = path.join(ctx.root, file);
    if (!fs.existsSync(abs)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    const start = text.indexOf(open);
    const end = text.indexOf(close, start + 1);
    if (start === -1 || end === -1) continue;
    if (text.slice(start + open.length, end) === wanted) continue;
    ctx.fail(file, `its gate count block is stale — the registry holds ${reg.gates.length} gates; run: ${FIX}`);
  }
}

function checkShape(ctx: GateContext, reg: Registry): void {
  const seen = new Set<string>();
  for (const g of reg.gates) {
    if (seen.has(g.id)) ctx.fail(SRC, `duplicate gate id: ${g.id}`);
    seen.add(g.id);
    if (g.runs.length === 0) ctx.fail(SRC, `${g.id} runs nowhere`);
    for (const r of g.runs) {
      if (reg.runs_values[r] === undefined) {
        ctx.fail(SRC, `${g.id} declares runs: ${r}, which runs_values does not define`);
      }
    }
    for (const key of ['positional', 'fixable'] as const) {
      if (typeof g[key] !== 'boolean') ctx.fail(SRC, `${g.id}'s ${key} is not true or false`);
    }
    if (g.wired === undefined && g.wired_note === undefined && hasCode(reg, g)) {
      ctx.fail(SRC, `${g.id} has no wired command and no wired_note saying why nothing compares the two sides`);
    }
  }
  if (workflowOf(reg, CHANGE_PLACE) === undefined) {
    ctx.fail(SRC, `runs_values names no workflow file for "${CHANGE_PLACE}", the run place every change starts`);
  }
}

const hasCode = (reg: Registry, g: Gate): boolean =>
  g.runs.some((r) => r === 'local' || workflowOf(reg, r) !== undefined);

export const spec: GateSpec = {
  name: 'gates-sync',
  usage: 'usage: check-gates-sync   (takes no arguments: the registry and every place it is quoted must agree)',
  run(ctx: GateContext): string {
    const reg = readRegistry(ctx);
    if (reg === null) return '';

    checkShape(ctx, reg);
    let workflows = 0;
    for (const [where, place] of Object.entries(reg.runs_values)) {
      if (place.workflow !== undefined) workflows += checkWorkflow(ctx, reg, where, place.workflow);
    }
    const change = workflowOf(reg, CHANGE_PLACE);
    if (change !== undefined) {
      checkJobs(ctx, reg, change);
      checkConditionalJobs(ctx, reg, change);
    }
    checkMakefile(ctx, reg);
    checkPrograms(ctx, reg);
    checkRunbooks(ctx, reg);
    checkCounts(ctx, reg);

    return (
      `[gates-sync] ${reg.gates.length} gates agree with the Makefile, ${workflows} ` +
      `${workflows === 1 ? 'workflow' : 'workflows'}, their programs and ${TRIAGE}`
    );
  },
};

main(spec, import.meta.url);
