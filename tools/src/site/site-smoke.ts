import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { CONTRACTS, contractSchemas, SCHEMA_BASES, SCHEMA_DIR, schemaUrl } from '../contract/contract.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { formatFinding, type SchemaSet } from '../lib/json-schema.js';

export const REQUEST_TIMEOUT_MS = 10_000;

export const WINDOW_SECONDS = 660;

export const BACKOFF_SECONDS: readonly number[] = [5, 10, 20, 30];

export const FINDINGS_SHOWN = 5;

export const MISSING_ROUTE = '__kb_missing__.json';

const PUBLISHED = [SCHEMA_BASES.index, SCHEMA_BASES.record] as const;

const USAGE = 'usage: site-smoke --url <published root> [--index-sha <sha256 of the built index.json>]';

export interface Net {
  readonly fetch: (url: string, headers?: Record<string, string>) => Promise<Response>;
  readonly sleep: (ms: number) => Promise<void>;
}

export function httpGet(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  return fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
}

export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const REAL: Net = { fetch: httpGet, sleep: pause };

export function pauses(windowSeconds: number): number[] {
  const out: number[] = [];
  let spent = 0;
  let next = BACKOFF_SECONDS[0] as number;
  while (spent + next <= windowSeconds) {
    out.push(next);
    spent += next;
    next = BACKOFF_SECONDS[Math.min(out.length, BACKOFF_SECONDS.length - 1)] as number;
  }
  return out;
}

interface Answer {
  readonly status: number;
  readonly type: string;
  readonly body: Buffer;
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const mediaType = (type: string): string => (type.split(';')[0] as string).trim().toLowerCase();

const schemaFile = (base: string): string => `${SCHEMA_DIR}/${base}.json`;

function reason(e: unknown): string {
  const { message, cause } = e as Error;
  const why = (cause as Error | undefined)?.message;
  return why === undefined ? message : `${message} (${why})`;
}

async function attempt(net: Net, url: string, headers?: Record<string, string>): Promise<Answer | string> {
  try {
    const response = await net.fetch(url, headers);
    return {
      status: response.status,
      type: response.headers.get('content-type') ?? '',
      body: Buffer.from(await response.arrayBuffer()),
    };
  } catch (e) {
    return reason(e);
  }
}

async function ask(
  net: Net,
  url: string,
  waits: readonly number[],
  isFresh: (answer: Answer) => boolean,
): Promise<Answer | string> {
  let last = await attempt(net, url);
  for (const wait of waits) {
    if (typeof last !== 'string' && last.status < 500 && isFresh(last)) break;
    await net.sleep(wait * 1000);
    last = await attempt(net, url);
  }
  return last;
}

function servedInstead(answer: Answer, fingerprint: string): string | null {
  if (answer.status !== 200) return null;
  const served = sha256(answer.body);
  return served === fingerprint ? null : served;
}

function rootOf(value: string | undefined): URL {
  if (value === undefined) {
    throw new UsageError('--url is required: the published root of the site, such as https://odere-pro.github.io/software-design-atlas/');
  }
  let root: URL;
  try {
    root = new URL(value);
  } catch {
    throw new UsageError(`--url ${JSON.stringify(value)} is not an address`);
  }
  if (root.protocol !== 'https:' && root.protocol !== 'http:') {
    throw new UsageError(`--url ${JSON.stringify(value)} is not an http or https address`);
  }
  if (!root.pathname.endsWith('/')) root.pathname += '/';
  root.search = '';
  root.hash = '';
  return root;
}

function ragShaOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new UsageError(`RAG_SHA ${JSON.stringify(value)} is not a sha256: 64 lower-case hex digits`);
  }
  return value;
}

function fingerprintOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new UsageError(`--index-sha ${JSON.stringify(value)} is not a sha256: 64 lower-case hex digits`);
  }
  return value;
}

function answeredWith(ctx: GateContext, name: string, got: Answer | string, status: number): Answer | null {
  if (typeof got === 'string') {
    ctx.failLine(`${name} could not be fetched: ${got}`);
    return null;
  }
  if (got.status !== status) {
    ctx.failLine(`${name} answered HTTP ${String(got.status)}, not ${String(status)}`);
    return null;
  }
  return got;
}

function documentOf(ctx: GateContext, name: string, got: Answer | string): unknown {
  const answer = answeredWith(ctx, name, got, 200);
  if (answer === null) return undefined;
  if (mediaType(answer.type) !== 'application/json') {
    ctx.failLine(`${name} is served as "${answer.type}", not application/json`);
    return undefined;
  }
  try {
    return JSON.parse(answer.body.toString('utf8')) as unknown;
  } catch (e) {
    ctx.failLine(`${name} is not valid JSON: ${(e as Error).message}`);
    return undefined;
  }
}

function holds(ctx: GateContext, schemas: SchemaSet, base: string, name: string, document: unknown): boolean {
  const findings = schemas.validate(schemaUrl(base), document);
  for (const finding of findings.slice(0, FINDINGS_SHOWN)) {
    ctx.failLine(`${name} breaks ${base}: ${formatFinding(finding)}`);
  }
  const more = findings.length - FINDINGS_SHOWN;
  if (more > 0) ctx.failLine(`${name} breaks ${base} in ${String(more)} more place(s)`);
  return findings.length === 0;
}

function pagesOf(index: unknown): readonly Record<string, unknown>[] {
  const pages = (index as { pages?: unknown }).pages;
  return Array.isArray(pages) ? (pages as Record<string, unknown>[]) : [];
}

interface Probe {
  readonly ctx: GateContext;
  readonly schemas: SchemaSet;
  readonly named: (route: string) => string;
  readonly request: (route: string, headers?: Record<string, string>) => Promise<Answer | string>;
  readonly ragSha: string | undefined;
}

async function checkSchemas(probe: Probe, copies: ReadonlyMap<string, Buffer>): Promise<void> {
  for (const base of PUBLISHED) {
    const route = `schema/${base}.json`;
    const deployed = answeredWith(probe.ctx, probe.named(route), await probe.request(route), 200);
    const mine = copies.get(base) as Buffer;
    if (deployed !== null && !deployed.body.equals(mine)) {
      probe.ctx.fail(
        schemaFile(base),
        `differs from the deployed copy at ${probe.named(route)}: the site serves ${String(deployed.body.length)} bytes ` +
          `(sha256 ${sha256(deployed.body)}), this file ${String(mine.length)} (sha256 ${sha256(mine)}) — ` +
          'the deploy is an older build, or this file was edited after the build',
      );
    }
  }
}

async function checkLlms(probe: Probe): Promise<void> {
  const name = probe.named('llms.txt');
  const answer = answeredWith(probe.ctx, name, await probe.request('llms.txt'), 200);
  if (answer === null) return;
  const type = mediaType(answer.type);
  if (!type.startsWith('text/') || type === 'text/html') {
    probe.ctx.failLine(`${name} is served as "${answer.type}", not as plain text`);
  }
  if (answer.body.toString('utf8').trim() === '') probe.ctx.failLine(`${name} is empty`);
}

async function checkRecord(probe: Probe, pages: readonly Record<string, unknown>[]): Promise<void> {
  const index = probe.named('index.json');
  const entry = pages.find((page) => page['kind'] === 'pattern');
  if (entry === undefined) {
    probe.ctx.failLine(`${index} lists no page of kind "pattern", so no record was checked`);
    return;
  }
  const record = entry['record'];
  if (typeof record !== 'string') {
    probe.ctx.failLine(`${index}: its first page of kind "pattern" names no record`);
    return;
  }
  const route = record.replace(/^\/+/, '');
  const name = probe.named(route);
  const id = typeof entry['id'] === 'string' ? entry['id'] : path.posix.basename(route, '.json');
  const document = documentOf(probe.ctx, name, await probe.request(route));
  if (document === undefined || !holds(probe.ctx, probe.schemas, SCHEMA_BASES.record, name, document)) return;
  const served = (document as { id?: unknown }).id;
  if (served !== id) {
    probe.ctx.failLine(`${name} has id ${JSON.stringify(served)}, but ${index} lists the page as ${JSON.stringify(id)}`);
  }
}

const ROW_RANGE = 'bytes=0-4095';

async function checkRag(probe: Probe): Promise<void> {
  const header = probe.named('rag/rag.json');
  const document = documentOf(probe.ctx, header, await probe.request('rag/rag.json'));
  if (document !== undefined && holds(probe.ctx, probe.schemas, SCHEMA_BASES.rag, header, document)) {
    const served = (document as { fingerprint?: unknown }).fingerprint;
    if (probe.ragSha !== undefined && served !== probe.ragSha) {
      probe.ctx.failLine(
        `${header} has fingerprint ${JSON.stringify(served)}, not the ${probe.ragSha} the build wrote — ` +
          'the deployed corpus is not the one the build produced',
      );
    }
  }

  const rows = probe.named('rag/docs.jsonl');
  const got = await probe.request('rag/docs.jsonl', { Range: ROW_RANGE });
  if (typeof got === 'string') {
    probe.ctx.failLine(`${rows} could not be fetched: ${got}`);
    return;
  }
  if (got.status !== 200 && got.status !== 206) {
    probe.ctx.failLine(`${rows} answered HTTP ${String(got.status)}, not 200 or 206`);
    return;
  }
  const text = got.body.toString('utf8');
  const end = text.indexOf('\n');
  if (end < 0 && got.status === 206) {
    probe.ctx.failLine(`${rows} holds no complete first line in its first 4096 bytes`);
    return;
  }
  const line = end < 0 ? text : text.slice(0, end);
  let row: unknown;
  try {
    row = JSON.parse(line) as unknown;
  } catch (e) {
    probe.ctx.failLine(`${rows}: its first line is not valid JSON: ${(e as Error).message}`);
    return;
  }
  if (typeof row !== 'object' || row === null || Array.isArray(row)) {
    probe.ctx.failLine(`${rows}: its first line is not a JSON object`);
  }
}

async function checkMissing(probe: Probe): Promise<void> {
  const name = probe.named(MISSING_ROUTE);
  const got = await probe.request(MISSING_ROUTE);
  if (typeof got === 'string') {
    probe.ctx.failLine(`${name} could not be fetched: ${got}`);
  } else if (got.status !== 404) {
    probe.ctx.failLine(`${name} answered HTTP ${String(got.status)}, not 404 — a path the site lacks must not fall back to a page`);
  }
}

export function smokeSpec(net: Net): GateSpec {
  return {
    name: 'site-smoke',
    usage: USAGE,
    options: ['--url', '--index-sha'],
    async run(ctx: GateContext): Promise<string> {
      const root = rootOf(ctx.options.get('--url'));
      const fingerprint = fingerprintOf(ctx.options.get('--index-sha'));
      const ragSha = ragShaOf(process.env['RAG_SHA']);

      const copies = new Map<string, Buffer>();
      for (const base of PUBLISHED) {
        const file = path.join(ctx.root, schemaFile(base));
        if (fs.existsSync(file)) copies.set(base, fs.readFileSync(file));
        else ctx.fail(schemaFile(base), 'is missing — the deployed schema is compared with this copy');
      }
      if (!fs.existsSync(path.join(ctx.root, schemaFile(SCHEMA_BASES.rag)))) {
        ctx.fail(schemaFile(SCHEMA_BASES.rag), 'is missing — the deployed corpus header is validated against it');
      }
      if (ctx.findings > 0) return '';

      const probe: Probe = {
        ctx,
        schemas: contractSchemas(ctx.root, { closed: false }),
        named: (route) => `${root.href}${route}`,
        request: (route, headers) => attempt(net, `${root.href}${route}`, headers),
        ragSha,
      };

      const query = fingerprint === undefined ? '' : `?build=${fingerprint}`;
      const waits = fingerprint === undefined ? [] : pauses(WINDOW_SECONDS);
      const fresh = (answer: Answer): boolean => fingerprint === undefined || servedInstead(answer, fingerprint) === null;
      const name = probe.named('index.json');
      const got = await ask(net, `${name}${query}`, waits, fresh);
      if (fingerprint !== undefined && typeof got !== 'string') {
        const served = servedInstead(got, fingerprint);
        if (served !== null) {
          ctx.failLine(
            `${name} still serves sha256 ${served}, not the sha256 ${fingerprint} the build wrote, after ` +
              `${String(waits.length + 1)} tries over ${String(waits.reduce((a, b) => a + b, 0))} s — ` +
              'the host serves another build: this deploy has not reached it, or a later one replaced it',
          );
          return '';
        }
      }
      const index = documentOf(ctx, name, got);
      const sound = index !== undefined && holds(ctx, probe.schemas, SCHEMA_BASES.index, name, index);
      const pages = sound ? pagesOf(index) : [];

      await checkSchemas(probe, copies);
      await checkLlms(probe);
      if (sound) await checkRecord(probe, pages);
      await checkRag(probe);
      await checkMissing(probe);

      return (
        `[${ctx.name}] ${root.href} answers: index (${CONTRACTS.index}, ${String(pages.length)} pages), ` +
        'llms.txt, 1 record, rag header and first row, schemas match, 404 holds'
      );
    },
  };
}

export const spec: GateSpec = smokeSpec(REAL);

main(spec, import.meta.url);
