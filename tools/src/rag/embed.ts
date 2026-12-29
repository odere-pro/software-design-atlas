/**
 * The embedders the RAG sync and eval turn text into vectors with. An
 * embedder has a name, which a store records beside its vectors so a sync can
 * tell that every vector it holds came from another model, and one call that
 * embeds a batch of texts in order, as documents or as queries.
 *
 *   hash                       a 256-dimension bag of words, each word placed
 *                              by its sha256, the vector scaled to unit
 *                              length. Deterministic, offline and free, so a
 *                              test and a first sync need no server; it
 *                              measures word overlap, not meaning.
 *   ollama:<model>             a local Ollama server's native /api/embed, at
 *                              OLLAMA_HOST or http://localhost:11434, 32 texts
 *                              a request. The default of the `--embed` flag
 *                              of the serving programs, DEFAULT_EMBED.
 *   openai-compatible:<model>  any server that answers the OpenAI-shaped
 *                              POST /embeddings (llama.cpp's llama-server, LM
 *                              Studio, Ollama's /v1, vLLM), at ATLAS_EMBED_URL
 *                              or http://localhost:11434/v1, 32 texts a
 *                              request, with a bearer ATLAS_EMBED_KEY only when
 *                              one is set.
 *
 *   embedderOf       the `--embed` value as an embedder; an unknown scheme or
 *                    an empty model is a UsageError.
 *   cosine           the similarity two vectors are ranked by, at any width;
 *                    cosineWithNorms is the same for a caller holding the norms.
 *   EmbedError       what every failure throws, with a kind a caller can test.
 *   setTransport     swaps the fetch, the sleep and the timeout every request
 *                    uses; for tests, which must not wait out a real backoff.
 *
 * The native Ollama path stays beside the compatible one because /api/embed
 * takes `options.num_ctx`, the context window, and the OpenAI-shaped endpoint
 * has no field for it: through /v1 Ollama embeds at its default window and
 * silently truncates a long document. A llama.cpp or LM Studio server sets its
 * window when it starts, so the compatible path needs none.
 *
 * A name is the whole `--embed` value, model included, so a store filled by
 * one model refuses another. The value never carries a URL: a model tag holds
 * colons, and the scheme ends at the first one, so the server's address comes
 * from the environment. No runtime dependency: every call is Node's own
 * `fetch`.
 *
 * Every request gives up after REQUEST_TIMEOUT_MS, or after ATLAS_EMBED_TIMEOUT_MS
 * when that names a whole number of milliseconds of at least 1,000 (a slow
 * model on a small machine needs longer per batch). A request that does not
 * answer, times out, or answers HTTP 429 or 5xx is tried again after each of
 * RETRY_DELAYS_MS in turn, so a passing rate limit or restart costs seconds
 * and not a whole sync; any other 4xx is a request the server will refuse
 * however often it is sent, and fails at once. A call that still fails, or
 * answers a body of the wrong shape, throws an Error naming the embedder and
 * the HTTP status, which the sync reports as a failed batch and the MCP
 * server as a fallback to the keyword lane.
 */

import { createHash } from 'node:crypto';

import { UsageError } from '../lib/gate.js';

/** What a text is embedded as: a stored document, or a question asked of the store. */
export type EmbedKind = 'document' | 'query';

/** Turns texts into vectors, one per text, in order. */
export interface Embedder {
  /** What a store records, so vectors from two models are never compared. */
  readonly name: string;
  /** Where its requests go; absent for an embedder that runs in-process. */
  readonly url?: string;
  /**
   * `kind` defaults to `document`; an embedder with one space for both ignores
   * it. An aborted `signal` rejects with its reason, the request in flight
   * dropped; an embedder that runs in-process has none and ignores it.
   */
  embed(texts: readonly string[], kind?: EmbedKind, signal?: AbortSignal): Promise<number[][]>;
  /**
   * The digest of the model's weights as its server reports it, null when it
   * reports none or does not answer; absent on an embedder whose server has
   * no such report.
   */
  digest?(): Promise<string | null>;
}

/** An embedder's model digest: its `digest()`, or null when it has none or the call fails. */
export async function digestOf(e: Embedder): Promise<string | null> {
  try {
    return (await e.digest?.()) ?? null;
  } catch {
    return null;
  }
}

/**
 * Whether a store's recorded digest and the live model's name two different
 * models: only when both are known and differ, since a server that reports
 * no digest, or a store filled before digests were kept, proves nothing.
 */
export const otherDigest = (recorded: string | null, live: string | null): boolean => recorded !== null && live !== null && recorded !== live;

/** The width of a `hash` vector. */
export const HASH_DIMS = 256;

/** A word: a run of letters and digits in any script. */
const WORD = /[\p{L}\p{N}]+/gu;

/** The slot a word counts in: the first four bytes of its sha256, modulo the width. */
function slotOf(word: string): number {
  return createHash('sha256').update(word, 'utf8').digest().readUInt32BE(0) % HASH_DIMS;
}

/** One text as a unit-length bag of its lower-cased words; a text with no word is all zeros. */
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

/** The `hash` embedder. */
export const hashEmbedder: Embedder = {
  name: 'hash',
  embed: (texts) => Promise.resolve(texts.map(hashVector)),
};

/** The forms `--embed` takes. */
export const EMBEDDERS = ['hash', 'ollama:<model>', 'openai-compatible:<model>'] as const;

/** The model the default embedder runs, as `ollama pull` names it. */
export const DEFAULT_MODEL = 'qwen3-embedding:8b';

/**
 * The `--embed` value the serving programs and their make targets fall back
 * to: an Ollama server running DEFAULT_MODEL, the repository's embedder (the
 * Makefile's RAG_EMBED), judged by the floors keyed
 * `hybrid@ollama:qwen3-embedding:8b`. Its 8b model wants a GPU box, at
 * OLLAMA_HOST. The nightly syncs and publishes with a smaller one, the
 * Makefile's NIGHTLY_EMBED, so `make rag-fetch` names that one instead. The
 * sync, eval and bench programs default to `hash`, which needs no server;
 * they take this value only when `--embed` names it.
 */
export const DEFAULT_EMBED = `ollama:${DEFAULT_MODEL}`;

/** The environment an embedder reads its host and key from. */
export type Env = Readonly<Record<string, string | undefined>>;

/** The most texts one Ollama or OpenAI-compatible request carries. */
export const OLLAMA_BATCH = 32;

/**
 * The context window asked of Ollama, in tokens. Ollama's default window can
 * be smaller than the Atlas's largest document, about 3,700 tokens, and it
 * truncates past the window without an error, so the tail of a long document
 * would never reach its vector. Ollama lowers a window larger than the model
 * was trained on to the trained size, so asking for more is safe for any model.
 */
export const OLLAMA_NUM_CTX = 8192;

/**
 * How long an Ollama server is asked to keep the model loaded after a
 * question, when ATLAS_EMBED_KEEP_ALIVE does not say. Ollama's own default is
 * five minutes, and loading an 8b model again costs seconds, so a person who
 * asks a question every ten minutes would wait for the load each time.
 */
export const QUERY_KEEP_ALIVE = '30m';

/** A length of time as Ollama reads one: `90s`, `1h30m`, `-1m`. */
const DURATION = /^-?(\d+(\.\d+)?(ms|s|m|h))+$/;

/**
 * The `keep_alive` a question's request carries, from ATLAS_EMBED_KEEP_ALIVE:
 * a duration, or a whole number of seconds, where a negative one keeps the
 * model loaded for good and 0 unloads it at once. `server` is null, no
 * `keep_alive` at all, which leaves the server's OLLAMA_KEEP_ALIVE in force.
 * Unset, or a value that is none of these, is QUERY_KEEP_ALIVE.
 */
export function keepAliveOf(env: Env): string | number | null {
  const raw = env['ATLAS_EMBED_KEEP_ALIVE']?.trim() ?? '';
  if (raw === 'server') return null;
  if (/^-?\d+$/.test(raw)) return Number(raw);
  return DURATION.test(raw) ? raw : QUERY_KEEP_ALIVE;
}

/** Ollama's listening port, which a host without one is read as. */
const OLLAMA_PORT = '11434';

const OLLAMA_DEFAULT = `http://localhost:${OLLAMA_PORT}`;

/**
 * The Ollama server's base URL from OLLAMA_HOST, read the way Ollama reads it:
 * a value without a scheme is http, and without a port is port 11434.
 */
export function ollamaBase(env: Env): string {
  const raw = env['OLLAMA_HOST']?.trim() ?? '';
  if (raw === '') return OLLAMA_DEFAULT;
  if (raw.includes('://')) return raw.replace(/\/+$/, '');
  const url = new URL(`http://${raw}`);
  if (url.port === '' && !/:\d+(\/|$)/.test(raw)) url.port = OLLAMA_PORT;
  return url.href.replace(/\/+$/, '');
}

const COMPATIBLE_DEFAULT = `${OLLAMA_DEFAULT}/v1`;

/**
 * The OpenAI-compatible server's base URL from ATLAS_EMBED_URL, trimmed and
 * without one trailing `/`; Ollama's own /v1 when it is unset or blank.
 */
export function compatibleBase(env: Env): string {
  const raw = env['ATLAS_EMBED_URL']?.trim() ?? '';
  return raw === '' ? COMPATIBLE_DEFAULT : raw.replace(/\/$/, '');
}

/** How long one request may take before it is abandoned, in milliseconds, when ATLAS_EMBED_TIMEOUT_MS does not say. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** The least ATLAS_EMBED_TIMEOUT_MS may name: a shorter wait than a second abandons every batch. */
export const LEAST_TIMEOUT_MS = 1_000;

/** The request timeout in force: ATLAS_EMBED_TIMEOUT_MS when it is a whole number of at least LEAST_TIMEOUT_MS, else REQUEST_TIMEOUT_MS. */
export function timeoutMsOf(env: NodeJS.ProcessEnv): number {
  const raw = env['ATLAS_EMBED_TIMEOUT_MS']?.trim() ?? '';
  return /^\d+$/.test(raw) && Number(raw) >= LEAST_TIMEOUT_MS ? Number(raw) : REQUEST_TIMEOUT_MS;
}

/**
 * The wait before each retry, in milliseconds: three retries after the first
 * try, four requests at most, about seven seconds of waiting in all.
 */
export const RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000];

/** What every embedding request goes through: the fetch, the sleep between tries, and the timeout. */
export interface Transport {
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<void>;
  readonly timeoutMs: number;
}

/** The global `fetch` as it is at call time, so a stubbed global reaches it. */
const DEFAULT_TRANSPORT: Transport = {
  fetch: (input, init) => fetch(input, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs: timeoutMsOf(process.env),
};

let transport: Transport = DEFAULT_TRANSPORT;

/**
 * Replace parts of the transport every request uses and return a function
 * that puts the default back. Tests only: a production caller has no reason
 * to wait less or to fetch elsewhere.
 */
export function setTransport(t: Partial<Transport>): () => void {
  transport = { ...DEFAULT_TRANSPORT, ...t };
  return () => {
    transport = DEFAULT_TRANSPORT;
  };
}

/** How much of a failed answer's body an error message quotes: enough for a server's reason, short of a page. */
const ERROR_BODY_CHARS = 200;

/** What went wrong: no answer, an HTTP refusal, or an answer of the wrong shape. */
export type EmbedFailure = 'unreachable' | 'http' | 'shape';

/**
 * The failure of an embedding call. `kind` says which of the three it was;
 * `status` is the HTTP status when the server answered, absent when it did
 * not. The message names the embedder, the URL and the status, as lane
 * parsing and the sync's report read it.
 */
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

/** Whether an HTTP status is worth sending the request again for: a rate limit or a server fault. */
const retryable = (status: number): boolean => status === 429 || status >= 500;

/** A vector: a non-empty array of numbers. */
const isVector = (x: unknown): x is number[] => Array.isArray(x) && x.length > 0 && x.every((n) => typeof n === 'number');

/**
 * POST `body` as JSON to `url` and return the parsed answer, retried as the
 * file header says. A network failure or timeout, a non-2xx answer or a body
 * that is not JSON throws an EmbedError naming `name` and, where there was an
 * answer, its status; a retried failure says how many tries it took. An
 * aborted `signal` throws its reason, and no try follows. `delays` are the
 * waits before each further try; with none, the call is tried once.
 */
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
    } catch (e) {
      signal?.throwIfAborted();
      const timedOut = e instanceof Error && e.name === 'TimeoutError';
      failure = new EmbedError('unreachable', `${name}: ${url} did not answer${timedOut ? ` within ${String(t.timeoutMs)} ms` : `: ${e instanceof Error ? e.message : String(e)}`}${after}`);
      res = null;
      continue;
    }
    text = await res.text();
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

/**
 * The digest Ollama's /api/tags gives `model`, a name without a tag being
 * `:latest` as Ollama reads it; null when the list does not name the model or
 * the server does not answer within the timeout. One GET, never retried: the
 * digest guards a comparison and is not worth a sync's wait. /api/show, the
 * one-model endpoint, carries no digest; the model list does.
 */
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

/**
 * Embed `texts` in requests of `size`, each through `embedOne`, and join the
 * answers in input order.
 */
async function inBatches(texts: readonly string[], size: number, embedOne: (input: readonly string[]) => Promise<number[][]>): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += size) {
    out.push(...(await embedOne(texts.slice(i, i + size))));
  }
  return out;
}

/**
 * The `ollama:<model>` embedder: /api/embed, OLLAMA_BATCH texts a request, and
 * the model's digest from /api/tags. A question's request also says how long
 * to keep the model loaded (keepAliveOf); a document's does not, so a sync
 * leaves the server's memory as the server is set.
 */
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

/** An OpenAI-shaped answer's `data`, in input order, or null when it is not that shape for `n` texts. */
function indexedVectors(json: unknown, n: number): number[][] | null {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data) || data.length !== n) return null;
  const sorted = [...(data as { index?: unknown; embedding?: unknown }[])].sort((a, b) => Number(a.index) - Number(b.index));
  return sorted.every((d, i) => d.index === i && isVector(d.embedding)) ? sorted.map((d) => d.embedding as number[]) : null;
}

/**
 * The `openai-compatible:<model>` embedder: POST `<base>/embeddings` with
 * `{ model, input }`, OLLAMA_BATCH texts a request, each answer's `data`
 * sorted back into input order by `index`. A query and a document are
 * embedded alike, since the OpenAI shape has no field to tell them apart.
 */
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

/** Each scheme's constructor; a Map, so a scheme such as `constructor` finds nothing. */
const SCHEMES: ReadonlyMap<string, (model: string, env: Env) => Embedder> = new Map([
  ['ollama', ollamaEmbedder],
  ['openai-compatible', compatibleEmbedder],
]);

/**
 * The embedder an `--embed` value names: `hash`, or `<scheme>:<model>` with
 * the model passed to the server as written. The server's address and key
 * come from `env`.
 */
export function embedderOf(name: string, env: Env = process.env): Embedder {
  if (name === 'hash') return hashEmbedder;
  const colon = name.indexOf(':');
  const make = SCHEMES.get(name.slice(0, Math.max(colon, 0)));
  if (make === undefined) throw new UsageError(`--embed ${name} names no embedder; known: ${EMBEDDERS.join(', ')}`);
  const model = name.slice(colon + 1);
  if (model.trim() === '') throw new UsageError(`--embed ${name} names no model, as in ${name}<model>`);
  return make(model, env);
}

/** The Euclidean length of a vector. */
export function normOf(v: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < v.length; i += 1) {
    const x = v[i] as number;
    sum += x * x;
  }
  return Math.sqrt(sum);
}

/**
 * The dot product of two vectors, refusing a pair of different widths. Four
 * sums run side by side, so no addition waits for the one before it: about
 * twice as fast as one running sum over a store of wide vectors.
 */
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

/**
 * The cosine of the angle between two vectors of one width, whatever the
 * width; 0 when either is all zeros. Vectors of different widths throw.
 */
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

/**
 * The cosine of two vectors whose norms the caller holds, as `normOf` gives
 * them, so ranking one query against many stored vectors measures each
 * vector once. 0 when either norm is 0; different widths throw.
 */
export function cosineWithNorms(a: ArrayLike<number>, aNorm: number, b: ArrayLike<number>, bNorm: number): number {
  const dot = dotOf(a, b);
  return aNorm === 0 || bNorm === 0 ? 0 : dot / (aNorm * bNorm);
}
