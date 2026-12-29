import fs from 'node:fs';
import path from 'node:path';

import { CLI_OUTPUT_SCHEMAS, CONTRACTS, SCHEMA_DIR, schemaDir } from '../contract/contract.js';
import { run } from '../kb/cli.js';
import { Corpus, KbError, type Page } from '../kb/corpus.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { formatFinding, readSchemaDir, schemaSet, type JsonSchema, type SchemaSet } from '../lib/json-schema.js';
import { serialize } from '../lib/kb-record.js';
import { keyOrderProblemsOf } from '../lib/schema-order.js';

import { SRC as ORACLE } from './check-search-oracle.js';

export const SHOWN = 5;

export interface Ran {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

export type Answer = { readonly value: unknown } | { readonly problem: string };

interface Held {
  readonly schemas: SchemaSet;
  readonly files: readonly JsonSchema[];
}

interface Probed {
  readonly lines: readonly string[];
  readonly value: unknown;
}

const firstLine = (text: string): string => text.split('\n')[0] as string;

const oneLine = (message: string): string => message.replace(/\s+/g, ' ');

const without = (message: string, dir: string): string => message.split(`${dir}${path.sep}`).join('');

const baseOf = (id: string): string => path.posix.basename(id.split('#')[0] as string, '.json');

export function answerOf(command: string, ran: Ran, exits: readonly number[]): Answer {
  if (!exits.includes(ran.code)) {
    const said = firstLine(ran.err);
    return { problem: `${command}: exits ${String(ran.code)}, not ${exits.join(' or ')}${said === '' ? '' : ` — stderr says "${said}"`}` };
  }
  if (ran.err !== '') return { problem: `${command}: writes to stderr: "${firstLine(ran.err)}"` };
  let value: unknown;
  try {
    value = JSON.parse(ran.out);
  } catch (e) {
    return { problem: `${command}: does not print JSON — ${oneLine((e as Error).message)}` };
  }
  if (`${ran.out}\n` !== serialize(value)) return { problem: `${command}: is not two-space JSON with one newline at the end` };
  return { value };
}

function reach(root: unknown, pointer: string): unknown {
  return pointer
    .split('/')
    .slice(1)
    .reduce<unknown>((node, step) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[step.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined), root);
}

export function refOf(record: unknown): string | null {
  const { id, anchors } = (record ?? {}) as { id?: unknown; anchors?: unknown };
  if (typeof id !== 'string' || typeof anchors !== 'object' || anchors === null) return null;
  for (const [element, pointer] of Object.entries(anchors)) {
    const fp = (reach(record, String(pointer)) as { fp?: unknown } | undefined)?.fp;
    if (typeof fp === 'string') return `${id}#${element}@${fp}`;
  }
  return null;
}

function breaches(held: Held, label: string, command: string, value: unknown): string[] {
  const id = CLI_OUTPUT_SCHEMAS[command] as string;
  return [
    ...held.schemas.validate(id, value).map((f) => `${label} ${formatFinding(f)}`),
    ...keyOrderProblemsOf(held.files, id, value).map((p) => `${label} ${p} (key order)`),
  ];
}

async function ask(corpus: Corpus, argv: readonly string[]): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, corpus);
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function probe(held: Held, corpus: Corpus, label: string, argv: readonly string[], exits: readonly number[] = [0]): Promise<Probed> {
  const answer = answerOf(label, await ask(corpus, argv), exits);
  if ('problem' in answer) return { lines: [answer.problem], value: undefined };
  return { lines: breaches(held, label, argv[0] as string, answer.value), value: answer.value };
}

function report(ctx: GateContext, file: string | null, lines: readonly string[]): void {
  const say = (what: string): void => (file === null ? ctx.failLine(what) : ctx.fail(file, what));
  for (const line of lines.slice(0, SHOWN)) say(line);
  if (lines.length > SHOWN) say(`… and ${String(lines.length - SHOWN)} more`);
}

function heldOf(ctx: GateContext): Held | null {
  const dir = schemaDir(ctx.root);
  let files: JsonSchema[];
  let schemas: SchemaSet;
  try {
    files = fs.existsSync(dir) ? readSchemaDir(dir) : [];
    schemas = schemaSet(files, { closed: true });
  } catch (e) {
    ctx.fail(SCHEMA_DIR, oneLine(without((e as Error).message, dir)));
    return null;
  }
  const named = new Set<string>();
  for (const id of Object.values(CLI_OUTPUT_SCHEMAS)) {
    const base = baseOf(id);
    const file = `${SCHEMA_DIR}/${base}.json`;
    if (!schemas.ids.includes(id.split('#')[0] as string)) {
      if (!named.has(file)) ctx.fail(file, 'is missing — the commands of kb.mjs are held to it');
      named.add(file);
      continue;
    }
    try {
      schemas.validate(id, null);
    } catch (e) {
      if (!named.has(file)) ctx.fail(file, `does not compile — ${oneLine((e as Error).message)}`);
      named.add(file);
    }
  }
  return ctx.findings === 0 ? { schemas, files } : null;
}

function queriesOf(ctx: GateContext): string[] | null {
  const file = path.join(ctx.root, ORACLE);
  if (!fs.existsSync(file)) {
    ctx.fail(ORACLE, 'is missing — it lists the queries `find` and `brief` are held to their schemas with');
    return null;
  }
  let cases: unknown;
  try {
    cases = (JSON.parse(fs.readFileSync(file, 'utf8')) as { cases?: unknown } | null)?.cases;
  } catch {
    ctx.fail(ORACLE, 'is not valid JSON');
    return null;
  }
  const queries = (Array.isArray(cases) ? cases : []).flatMap((c: { q?: unknown } | null) => (typeof c?.q === 'string' ? [c.q] : []));
  if (queries.length === 0) {
    ctx.fail(ORACLE, 'lists no query: no case has a string "q"');
    return null;
  }
  return queries;
}

function pagesOf(ctx: GateContext, corpus: Corpus): readonly Page[] | null {
  try {
    return corpus.listing;
  } catch (e) {
    if (!(e instanceof KbError)) throw e;
    ctx.failLine(`the pages cannot be listed: ${oneLine(without(e.message, ctx.root))}`);
    return null;
  }
}

const PER_PAGE = ['get', 'related', 'backlinks', 'refs'] as const;

const WHOLE_TREE: readonly (readonly [readonly string[], readonly number[]])[] = [
  [['ls', '--json'], [0]],
  [['validate', '--json'], [0, 1]],
  [['graph'], [0]],
];

async function pageLines(held: Held, corpus: Corpus, page: Page): Promise<string[]> {
  const record = await probe(held, corpus, 'record', ['record', page.slug]);
  const lines = [...record.lines];
  for (const command of PER_PAGE) lines.push(...(await probe(held, corpus, command, [command, page.slug, '--json'])).lines);
  const ref = refOf(record.value);
  if (ref !== null) lines.push(...(await probe(held, corpus, `resolve ${ref}`, ['resolve', ref, '--json'])).lines);
  return lines;
}

export const spec: GateSpec = {
  name: 'kb-record-schema',
  usage: 'usage: check-kb-records   (no arguments)',
  async run(ctx: GateContext): Promise<string> {
    const held = heldOf(ctx);
    if (held === null) return '';
    const queries = queriesOf(ctx);
    if (queries === null) return '';
    const corpus = new Corpus(ctx.root);
    const pages = pagesOf(ctx, corpus);
    if (pages === null) return '';

    for (const page of pages) report(ctx, page.source, await pageLines(held, corpus, page));
    for (const [argv, exits] of WHOLE_TREE) {
      const command = argv[0] as string;
      report(ctx, null, (await probe(held, corpus, command, argv, exits)).lines);
    }
    for (const q of queries) {
      for (const command of ['find', 'brief']) {
        report(ctx, ORACLE, (await probe(held, corpus, `${command} ${JSON.stringify(q)}`, [command, q, '--json'])).lines);
      }
    }
    if (ctx.findings > 0) return '';
    return `[kb-record-schema] ${String(pages.length)} pages: record, get, related, backlinks, refs and resolve hold ${CONTRACTS.record} and ${CONTRACTS.cli}; ls, validate, graph and ${String(queries.length)} queries too`;
  },
};

main(spec, import.meta.url);
