import type { Readable } from 'node:stream';

import type { Caller } from '../kb/ops.js';
import { isObject } from '../lib/data-json.js';

import { ERR, failureOf, INTERNAL_ERROR, messageOf } from './errors.js';
import { MAX_DEPTH, MAX_IN_FLIGHT } from './limits.js';

export { ERR, INTERNAL_ERROR, RpcError } from './errors.js';

export const MAX_LINE_BYTES = 1024 * 1024;

export function depthOf(text: string): number {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '[' || c === '{') max = Math.max(max, ++depth);
    else if (c === ']' || c === '}') depth -= 1;
  }
  return max;
}

export type Handler = (method: string, params: unknown, caller: Caller) => Promise<unknown>;

export type Log = (line: string) => void;

const stderrLog: Log = (line) => process.stderr.write(`${line}\n`);

type RequestId = string | number;
type Id = RequestId | null;

const reply = (id: Id, body: { result: unknown } | { error: { code: number; message: string } }): string =>
  JSON.stringify({ jsonrpc: '2.0', id, ...body });

const failure = (id: Id, code: number, message: string): string => reply(id, { error: { code, message } });

const isId = (v: unknown): v is RequestId => typeof v === 'string' || typeof v === 'number';

export type Message =
  | { readonly id: RequestId; readonly method: string; readonly params: unknown }
  | { readonly id: null; readonly method: string; readonly params: unknown }
  | { readonly out: string | null };

export function messageIn(line: string, log: Log): Message {
  if (line.trim() === '') return { out: null };
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return { out: failure(null, ERR.parse, 'parse error: the line is not JSON') };
  }
  if (depthOf(line) > MAX_DEPTH) {
    log(`a line nesting deeper than ${String(MAX_DEPTH)} was dropped`);
    return { out: failure(null, ERR.invalidRequest, `invalid request: the message nests deeper than ${String(MAX_DEPTH)}`) };
  }
  if (!isObject(msg)) return { out: failure(null, ERR.invalidRequest, 'invalid request: a message is one JSON object (batches are not taken)') };
  const { id, method, params } = msg;
  const hasId = Object.hasOwn(msg, 'id');
  if (method === undefined && hasId && (Object.hasOwn(msg, 'result') || Object.hasOwn(msg, 'error'))) return { out: null };
  if (msg['jsonrpc'] !== '2.0' || typeof method !== 'string') {
    return { out: failure(isId(id) ? id : null, ERR.invalidRequest, 'invalid request: a request has "jsonrpc": "2.0" and a string "method"') };
  }
  if (!hasId) return { id: null, method, params };
  if (!isId(id)) return { out: failure(null, ERR.invalidRequest, 'invalid request: "id" is a string or a number') };
  return { id, method, params };
}

async function answer(id: RequestId, method: string, params: unknown, handler: Handler, caller: Caller, log: Log): Promise<string> {
  try {
    return reply(id, { result: await handler(method, params, caller) });
  } catch (e) {
    const f = failureOf(e);
    if (f.rpc !== null && f.kind !== 'internal') return failure(id, f.rpc.code, f.rpc.message);
    log(`${method} failed: ${messageOf(e)}`);
    return failure(id, ERR.internal, INTERNAL_ERROR);
  }
}

const UNHEARD: Caller = { signal: new AbortController().signal, progress: null };

const notify = (method: string, params: unknown, handler: Handler): Promise<unknown> => handler(method, params, UNHEARD).catch(() => undefined);

export async function handleMessage(m: Message, handler: Handler, log: Log): Promise<string | null> {
  if ('out' in m) return m.out;
  if (m.id !== null) return answer(m.id, m.method, m.params, handler, UNHEARD, log);
  await notify(m.method, m.params, handler);
  return null;
}

export type ReadLine = { readonly text: string } | { readonly over: true };

export async function* readLines(input: AsyncIterable<Buffer | string> | Iterable<Buffer | string>, max: number = MAX_LINE_BYTES): AsyncGenerator<ReadLine> {
  let parts: Buffer[] = [];
  let size = 0;
  let over = false;
  const take = (): ReadLine => {
    const out: ReadLine = over ? { over: true } : { text: Buffer.concat(parts).toString('utf8').replace(/\r$/, '') };
    parts = [];
    size = 0;
    over = false;
    return out;
  };
  for await (const chunk of input) {
    let buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    for (;;) {
      const nl = buf.indexOf(0x0a);
      const piece = nl < 0 ? buf : buf.subarray(0, nl);
      if (!over && size + piece.length > max) {
        over = true;
        parts = [];
        size = 0;
      }
      if (!over) {
        parts.push(piece);
        size += piece.length;
      }
      if (nl < 0) break;
      yield take();
      buf = buf.subarray(nl + 1);
    }
  }
  if (over || size > 0) yield take();
}

const CALL = 'tools/call';

const CANCELLED = 'notifications/cancelled';

export const MAX_OPEN = 64;

function slotsOf(n: number): { take(): Promise<() => void> } {
  let free = n;
  const waiting: (() => void)[] = [];
  const give = (): void => {
    const next = waiting.shift();
    if (next === undefined) free += 1;
    else next();
  };
  return {
    take: async () => {
      if (free > 0) free -= 1;
      else await new Promise<void>((resolve) => void waiting.push(resolve));
      return give;
    },
  };
}

function progressTo(params: unknown, signal: AbortSignal, write: (line: string) => void): Caller['progress'] {
  const meta = isObject(params) ? params['_meta'] : undefined;
  const token = isObject(meta) ? meta['progressToken'] : undefined;
  if (!isId(token)) return null;
  return (done, total) => {
    if (!signal.aborted) write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: done, total } }));
  };
}

export async function serveLines(input: Readable, write: (line: string) => void, handler: Handler, log: Log = stderrLog, max: number = MAX_LINE_BYTES): Promise<void> {
  const open = new Map<RequestId, AbortController>();
  const running = new Set<Promise<void>>();
  const slots = slotsOf(MAX_IN_FLIGHT);
  const failures: unknown[] = [];
  const stop = (e: unknown): void => {
    failures.push(e);
    input.destroy(e as Error);
  };

  const serveOne = async (id: RequestId, method: string, params: unknown): Promise<void> => {
    const cancel = new AbortController();
    const { signal } = cancel;
    open.set(id, cancel);
    const give = method === CALL ? await slots.take() : null;
    try {
      if (signal.aborted) return;
      const out = await answer(id, method, params, handler, { signal, progress: progressTo(params, signal, write) }, log);
      if (!signal.aborted) write(out);
    } finally {
      give?.();
      if (open.get(id) === cancel) open.delete(id);
    }
  };

  for await (const line of readLines(input, max)) {
    if ('over' in line) {
      log(`a line over ${String(max)} bytes was dropped`);
      write(failure(null, ERR.invalidRequest, `invalid request: line over ${String(max)} bytes`));
      continue;
    }
    const m = messageIn(line.text, log);
    if ('out' in m) {
      if (m.out !== null) write(m.out);
    } else if (m.id !== null) {
      const one: Promise<void> = serveOne(m.id, m.method, m.params)
        .catch(stop)
        .finally(() => running.delete(one));
      running.add(one);
      if (running.size >= MAX_OPEN) await Promise.race(running);
    } else {
      if (m.method === CANCELLED && isObject(m.params)) open.get(m.params['requestId'] as RequestId)?.abort();
      await notify(m.method, m.params, handler);
    }
  }
  await Promise.all(running);
  if (failures.length > 0) throw failures[0];
}
