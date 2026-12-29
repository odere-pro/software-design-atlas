import { createHash } from 'node:crypto';

import { UsageError } from '../lib/gate.js';

export type EmbedKind = 'document' | 'query';

export interface Embedder {
  readonly name: string;
  readonly url?: string;
  embed(texts: readonly string[], kind?: EmbedKind, signal?: AbortSignal): Promise<number[][]>;
  digest?(): Promise<string | null>;
}

export async function digestOf(e: Embedder): Promise<string | null> {
  try {
    return (await e.digest?.()) ?? null;
  } catch {
    return null;
  }
}

export const otherDigest = (recorded: string | null, live: string | null): boolean => recorded !== null && live !== null && recorded !== live;

export const HASH_DIMS = 256;

const WORD = /[\p{L}\p{N}]+/gu;

function slotOf(word: string): number {
  return createHash('sha256').update(word, 'utf8').digest().readUInt32BE(0) % HASH_DIMS;
}

export function hashVector(text: string): number[] {
  const v = new Array<number>(HASH_DIMS).fill(0);
  const slots = new Map<string, number>();
  for (const [word] of text.toLowerCase().matchAll(WORD)) {
    let slot = slots.get(word);
    if (slot === undefined) {
      slot = slotOf(word);
      slots.set(word, slot);
    }
    v[slot] = (v[slot] as number) + 1;
  }
  const norm = Math.hypot(...v);
  return norm === 0 ? v : v.map((x) => x / norm);
}

export const hashEmbedder: Embedder = {
  name: 'hash',
  embed: (texts) => Promise.resolve(texts.map(hashVector)),
};

export const EMBEDDERS = ['hash', 'ollama:<model>', 'openai-compatible:<model>'] as const;

export const DEFAULT_MODEL = 'qwen3-embedding:8b';

export const DEFAULT_EMBED = `ollama:${DEFAULT_MODEL}`;

export type Env = Readonly<Record<string, string | undefined>>;

export const OLLAMA_BATCH = 32;

export const OLLAMA_NUM_CTX = 8192;

export const QUERY_KEEP_ALIVE = '30m';

const DURATION = /^-?(\d+(\.\d+)?(ms|s|m|h))+$/;

export function keepAliveOf(env: Env): string | number | null {
  const raw = env['ATLAS_EMBED_KEEP_ALIVE']?.trim() ?? '';
  if (raw === 'server') return null;
  if (/^-?\d+$/.test(raw)) return Number(raw);
  return DURATION.test(raw) ? raw : QUERY_KEEP_ALIVE;
}

const OLLAMA_PORT = '11434';

const OLLAMA_DEFAULT = `http://localhost:${OLLAMA_PORT}`;

export function ollamaBase(env: Env): string {
  const raw = env['OLLAMA_HOST']?.trim() ?? '';
  if (raw === '') return OLLAMA_DEFAULT;
  if (raw.includes('://')) return raw.replace(/\/+$/, '');
  const url = new URL(`http://${raw}`);
  if (url.port === '' && !/:\d+(\/|$)/.test(raw)) url.port = OLLAMA_PORT;
  return url.href.replace(/\/+$/, '');
}

const COMPATIBLE_DEFAULT = `${OLLAMA_DEFAULT}/v1`;

export function compatibleBase(env: Env): string {
  const raw = env['ATLAS_EMBED_URL']?.trim() ?? '';
  return raw === '' ? COMPATIBLE_DEFAULT : raw.replace(/\/$/, '');
}

export const REQUEST_TIMEOUT_MS = 30_000;

export const LEAST_TIMEOUT_MS = 1_000;

export function timeoutMsOf(env: NodeJS.ProcessEnv): number {
  const raw = env['ATLAS_EMBED_TIMEOUT_MS']?.trim() ?? '';
  return /^\d+$/.test(raw) && Number(raw) >= LEAST_TIMEOUT_MS ? Number(raw) : REQUEST_TIMEOUT_MS;
}

export const RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000];

export interface Transport {
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<void>;
  readonly timeoutMs: number;
}

const DEFAULT_TRANSPORT: Transport = {
  fetch: (input, init) => fetch(input, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs: timeoutMsOf(process.env),
};

let transport: Transport = DEFAULT_TRANSPORT;

export function setTransport(t: Partial<Transport>): () => void {
  transport = { ...DEFAULT_TRANSPORT, ...t };
  return () => {
    transport = DEFAULT_TRANSPORT;
  };
}

const ERROR_BODY_CHARS = 200;

export type EmbedFailure = 'unreachable' | 'http' | 'shape';

export class EmbedError extends Error {
  readonly kind: EmbedFailure;
  readonly status?: number;

  constructor(kind: EmbedFailure, message: string, status?: number) {
    super(message);
    this.name = 'EmbedError';
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

const retryable = (status: number): boolean => status === 429 || status >= 500;

const isVector = (x: unknown): x is number[] => Array.isArray(x) && x.length > 0 && x.every((n) => typeof n === 'number');

export async function postJson(name: string, url: string, body: unknown, signal: AbortSignal | undefined, headers: Record<string, string> = {}, delays: readonly number[] = RETRY_DELAYS_MS): Promise<{ status: number; json: unknown }> {
  const t = transport;
  const tries = delays.length + 1;
  let res: Response | null = null;
  let text = '';
  let failure: EmbedError | null = null;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (attempt > 0) await t.sleep(delays[attempt - 1] as number);
    signal?.throwIfAborted();
    const after = attempt === 0 ? '' : ` after ${String(attempt + 1)} tries`;
    try {
      res = await t.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.any([AbortSignal.timeout(t.timeoutMs), ...(signal === undefined ? [] : [signal])]),
      });
      text = await res.text();
    } catch (e) {
      signal?.throwIfAborted();
      const timedOut = e instanceof Error && e.name === 'TimeoutError';
      failure = new EmbedError('unreachable', `${name}: ${url} did not answer${timedOut ? ` within ${String(t.timeoutMs)} ms` : `: ${e instanceof Error ? e.message : String(e)}`}${after}`);
      res = null;
      continue;
    }
    if (res.ok) break;
    failure = new EmbedError('http', `${name}: HTTP ${String(res.status)} from ${url}${after}: ${text.slice(0, ERROR_BODY_CHARS)}`, res.status);
    if (!retryable(res.status)) break;
  }
  if (res === null || !res.ok) throw failure as EmbedError;
  try {
    return { status: res.status, json: JSON.parse(text) as unknown };
  } catch {
    throw new EmbedError('shape', `${name}: HTTP ${String(res.status)} from ${url} is not JSON`, res.status);
  }
}

export async function ollamaDigest(model: string, env: Env): Promise<string | null> {
  const t = transport;
  const wanted = model.includes(':') ? model : `${model}:latest`;
  try {
    const res = await t.fetch(`${ollamaBase(env)}/api/tags`, { signal: AbortSignal.timeout(t.timeoutMs) });
    if (!res.ok) return null;
    const models = ((await res.json()) as { models?: unknown } | null)?.models;
    if (!Array.isArray(models)) return null;
    const hit = (models as { name?: unknown; model?: unknown; digest?: unknown }[]).find((m) => m.name === wanted || m.model === wanted);
    return typeof hit?.digest === 'string' && hit.digest !== '' ? hit.digest : null;
  } catch {
    return null;
  }
}

async function inBatches(texts: readonly string[], size: number, embedOne: (input: readonly string[]) => Promise<number[][]>): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += size) {
    out.push(...(await embedOne(texts.slice(i, i + size))));
  }
  return out;
}

export function ollamaEmbedder(model: string, env: Env): Embedder {
  const name = `ollama:${model}`;
  const url = `${ollamaBase(env)}/api/embed`;
  const keepAlive = keepAliveOf(env);
  return {
    name,
    url,
    digest: () => ollamaDigest(model, env),
    embed: (texts, kind = 'document', signal) =>
      inBatches(texts, OLLAMA_BATCH, async (input) => {
        const held = kind === 'query' && keepAlive !== null ? { keep_alive: keepAlive } : {};
        const { status, json } = await postJson(name, url, { model, input, options: { num_ctx: OLLAMA_NUM_CTX }, ...held }, signal);
        const embeddings = (json as { embeddings?: unknown } | null)?.embeddings;
        if (!Array.isArray(embeddings) || embeddings.length !== input.length || !embeddings.every(isVector)) {
          throw new EmbedError('shape', `${name}: HTTP ${String(status)} from ${url} holds no embeddings array of ${String(input.length)} vectors`, status);
        }
        return embeddings;
      }),
  };
}

function indexedVectors(json: unknown, n: number): number[][] | null {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data) || data.length !== n) return null;
  const sorted = [...(data as { index?: unknown; embedding?: unknown }[])].sort((a, b) => Number(a.index) - Number(b.index));
  return sorted.every((d, i) => d.index === i && isVector(d.embedding)) ? sorted.map((d) => d.embedding as number[]) : null;
}

export function compatibleEmbedder(model: string, env: Env): Embedder {
  const name = `openai-compatible:${model}`;
  const url = `${compatibleBase(env)}/embeddings`;
  const key = env['ATLAS_EMBED_KEY']?.trim() ?? '';
  const headers: Record<string, string> = key === '' ? {} : { authorization: `Bearer ${key}` };
  return {
    name,
    url,
    embed: (texts, _kind, signal) =>
      inBatches(texts, OLLAMA_BATCH, async (input) => {
        const { status, json } = await postJson(name, url, { model, input }, signal, headers);
        const vectors = indexedVectors(json, input.length);
        if (vectors === null) {
          throw new EmbedError('shape', `${name}: HTTP ${String(status)} from ${url} holds no data array of ${String(input.length)} indexed embeddings`, status);
        }
        return vectors;
      }),
  };
}

const SCHEMES: ReadonlyMap<string, (model: string, env: Env) => Embedder> = new Map([
  ['ollama', ollamaEmbedder],
  ['openai-compatible', compatibleEmbedder],
]);

export function embedderOf(name: string, env: Env = process.env): Embedder {
  if (name === 'hash') return hashEmbedder;
  const colon = name.indexOf(':');
  const make = SCHEMES.get(name.slice(0, Math.max(colon, 0)));
  if (make === undefined) throw new UsageError(`--embed ${name} names no embedder; known: ${EMBEDDERS.join(', ')}`);
  const model = name.slice(colon + 1);
  if (model.trim() === '') throw new UsageError(`--embed ${name} names no model, as in ${name}<model>`);
  return make(model, env);
}

export function normOf(v: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < v.length; i += 1) {
    const x = v[i] as number;
    sum += x * x;
  }
  return Math.sqrt(sum);
}

function dotOf(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) throw new Error(`vectors differ in width: ${String(a.length)} and ${String(b.length)}`);
  const n = a.length;
  const whole = n - (n % 4);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  for (let i = 0; i < whole; i += 4) {
    s0 += (a[i] as number) * (b[i] as number);
    s1 += (a[i + 1] as number) * (b[i + 1] as number);
    s2 += (a[i + 2] as number) * (b[i + 2] as number);
    s3 += (a[i + 3] as number) * (b[i + 3] as number);
  }
  for (let i = whole; i < n; i += 1) s0 += (a[i] as number) * (b[i] as number);
  return s0 + s1 + s2 + s3;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const dot = dotOf(a, b);
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] as number;
    const y = b[i] as number;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

export function cosineWithNorms(a: ArrayLike<number>, aNorm: number, b: ArrayLike<number>, bNorm: number): number {
  const dot = dotOf(a, b);
  return aNorm === 0 || bNorm === 0 ? 0 : dot / (aNorm * bNorm);
}
