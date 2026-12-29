/**
 * JSON-RPC 2.0 as MCP carries it over stdio: one JSON message per line, each
 * line a request, a notification or a response, and nothing else on the
 * stream. tools/src/mcp/server.ts answers the methods; this module only turns
 * a line into a call and the call's outcome into a line.
 *
 * What the caller may assume:
 *
 *   - a request (an object with `jsonrpc: "2.0"`, a string `method` and a
 *     string or number `id`) gets exactly one response line, a `result` or an
 *     `error`, unless the client cancels it, and then none;
 *   - a notification (no `id`) gets none, whatever its handler does;
 *   - a line that is not JSON is `-32700`, a message that is not a request
 *     `-32600`, both with a null id when none can be read;
 *   - an `RpcError` the handler throws is answered with its own code, and any
 *     other throw is `-32603` with the fixed message `internal error`: the
 *     error's own message can name a path or carry a provider's answer, so it
 *     goes to the log line alone (errors.ts classifies the throw);
 *   - a line longer than MAX_LINE_BYTES is `-32600` with a null id, and the
 *     stream is read on from the next newline: the line is never held whole,
 *     so a client cannot grow the server's memory without bound;
 *   - a line whose arrays and objects nest deeper than MAX_DEPTH (limits.ts,
 *     the cap HTTP holds a body to) is `-32600` with a null id too, and one
 *     log line, request or notification alike, as an over-long line is.
 *
 * Over a stream (`serveLines`) requests run side by side, can be cancelled
 * and can report progress; one message alone (`handleMessage`), which is what
 * HTTP carries, does none of the three.
 *
 * A line ends at `\n`, and a `\r` before it is dropped, so CRLF input reads
 * as LF input does.
 *
 * It does not take batches (an array of messages), which MCP does not send,
 * and it ignores a response line, since the server sends no request of its
 * own to be answered.
 */

import type { Readable } from 'node:stream';

import type { Caller } from '../kb/ops.js';
import { isObject } from '../lib/data-json.js';

import { ERR, failureOf, INTERNAL_ERROR, messageOf } from './errors.js';
import { MAX_DEPTH, MAX_IN_FLIGHT } from './limits.js';

export { ERR, INTERNAL_ERROR, RpcError } from './errors.js';

/** The longest line read as a message, in bytes, its newline aside: 1 MiB, far over any tool call. */
export const MAX_LINE_BYTES = 1024 * 1024;

/** How deep `text`'s arrays and objects nest, read without parsing it; a bracket inside a string does not count. */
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

/**
 * Answers one method: the result to send, or a throw. `params` is whatever
 * the message carried; `caller` says whether the client cancelled the request
 * and takes its progress.
 */
export type Handler = (method: string, params: unknown, caller: Caller) => Promise<unknown>;

/** Takes one diagnostic line, for stderr: never the protocol's stream. */
export type Log = (line: string) => void;

const stderrLog: Log = (line) => process.stderr.write(`${line}\n`);

type RequestId = string | number;
type Id = RequestId | null;

const reply = (id: Id, body: { result: unknown } | { error: { code: number; message: string } }): string =>
  JSON.stringify({ jsonrpc: '2.0', id, ...body });

const failure = (id: Id, code: number, message: string): string => reply(id, { error: { code, message } });

/** Whether a value can be a request's id, or a progress token. */
const isId = (v: unknown): v is RequestId => typeof v === 'string' || typeof v === 'number';

/** One line as a message: a request, a notification, or neither, with the line to answer at once, null for none. */
export type Message =
  | { readonly id: RequestId; readonly method: string; readonly params: unknown }
  | { readonly id: null; readonly method: string; readonly params: unknown }
  | { readonly out: string | null };

/** `line`, or the body of a request that holds one message, as the file header reads it. One that nests deeper than MAX_DEPTH is refused whatever it is, with one line to `log`. */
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

/**
 * The handler's answer to one request: its result, or the error its throw is.
 * An RpcError, or any throw errors.ts gives a JSON-RPC error short of a
 * crash, is answered as it is; anything else reaches `log` as one line and the
 * client as `internal error`.
 */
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

/** The caller of a message nothing can cancel and nobody hears the progress of. */
const UNHEARD: Caller = { signal: new AbortController().signal, progress: null };

/** A notification to the handler. It is never answered, not even with an error. */
const notify = (method: string, params: unknown, handler: Handler): Promise<unknown> => handler(method, params, UNHEARD).catch(() => undefined);

/**
 * One message in, the response line out, or null when it asks for none: a
 * notification, a response, a blank line. The message stands alone: nothing
 * cancels it, and it reports no progress.
 */
export async function handleMessage(m: Message, handler: Handler, log: Log): Promise<string | null> {
  if ('out' in m) return m.out;
  if (m.id !== null) return answer(m.id, m.method, m.params, handler, UNHEARD, log);
  await notify(m.method, m.params, handler);
  return null;
}

/** One line read off the stream: its text, or the mark of a line over the cap, whose bytes were dropped. */
export type ReadLine = { readonly text: string } | { readonly over: true };

/**
 * The lines of `input`, each split at `\n` with a `\r` before it dropped, the
 * last one yielded even with no newline after it. A line longer than `max`
 * bytes is yielded as `{ over: true }` once its newline arrives, and its
 * bytes are dropped as they come, so no more than `max` bytes of a line are
 * ever held.
 */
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

/** The request whose calls wait for a slot; any other is answered as it comes. */
const CALL = 'tools/call';

/** The notification that ends a request, by its id. */
const CANCELLED = 'notifications/cancelled';

/** How many requests may be unanswered before no further line is read: far over what a client has open, and a bound on what the server holds. */
export const MAX_OPEN = 64;

/** `n` slots: `take` resolves once one is free, to the function that gives it back. */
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

/** How a call reports: as `notifications/progress` under the token its `_meta` carries, or null without one. */
function progressTo(params: unknown, signal: AbortSignal, write: (line: string) => void): Caller['progress'] {
  const meta = isObject(params) ? params['_meta'] : undefined;
  const token = isObject(meta) ? meta['progressToken'] : undefined;
  if (!isId(token)) return null;
  return (done, total) => {
    if (!signal.aborted) write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: done, total } }));
  };
}

/**
 * Read lines from `input` until it ends, answering through `write`; resolves
 * once the last answer is written, and rejects when `write` throws. Lines are
 * read in order and a notification is handled before the next line is, but a
 * request does not hold up the ones behind it: up to MAX_IN_FLIGHT tool calls
 * run at once, a further one waits for a slot, and any other request, a ping
 * say, is answered while they run.
 * So answers leave as they are ready, each under its request's id.
 *
 * `notifications/cancelled` aborts the request it names: its handler's
 * `caller.signal` fires, a call still waiting for a slot never starts, and no
 * response is sent. A cancel for an id that is not open is ignored, as it may
 * have crossed the answer on the way.
 *
 * A line over `max` bytes is answered `-32600` with a null id, since its id
 * was never read, and `log` takes one line saying so.
 */
export async function serveLines(input: Readable, write: (line: string) => void, handler: Handler, log: Log = stderrLog, max: number = MAX_LINE_BYTES): Promise<void> {
  const open = new Map<RequestId, AbortController>();
  const running = new Set<Promise<void>>();
  const slots = slotsOf(MAX_IN_FLIGHT);
  // A write that throws, the one way a request fails here, ends the input, whose
  // loop then throws it on; past the input's end the last line below does.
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
      // A client that used one id twice has the later request under it.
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
