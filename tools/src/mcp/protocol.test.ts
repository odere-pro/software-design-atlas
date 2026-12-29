/**
 * The JSON-RPC 2.0 line protocol (tools/src/mcp/protocol.ts), in-process:
 * every kind of line in, the one line or the silence that comes out.
 */

import { PassThrough } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import { KbError } from '../kb/corpus.js';
import type { Caller } from '../kb/ops.js';

import { MAX_DEPTH, MAX_IN_FLIGHT } from './limits.js';
import { depthOf, ERR, handleMessage, INTERNAL_ERROR, MAX_LINE_BYTES, MAX_OPEN, messageIn, readLines, RpcError, serveLines, type Handler } from './protocol.js';

/** Echoes the method and params; `fail` throws an RpcError, `crash` an Error, `raw` a string, `refuse` a KbError. */
const echo: Handler = async (method, params) => {
  if (method === 'fail') throw new RpcError(ERR.methodNotFound, 'no such method');
  if (method === 'crash') throw new Error('boom');
  if (method === 'raw') throw 'plain';
  if (method === 'refuse') throw new KbError('/home/x: no such page');
  return { method, params };
};

/** A request whose params nest `depth` levels inside the message's own object. */
const nested = (depth: number, id: unknown = 9): string => line({ jsonrpc: '2.0', id, method: 'ping', params: JSON.parse(`${'['.repeat(depth)}${']'.repeat(depth)}`) as unknown });

const line = (msg: unknown): string => JSON.stringify(msg);
/** The answer to the message one line holds, null for none. */
const handleLine = (l: string, handler: Handler, log: (l: string) => void = () => undefined): Promise<string | null> => handleMessage(messageIn(l, log), handler, log);
const parsed = async (l: string): Promise<unknown> => JSON.parse((await handleLine(l, echo, () => undefined)) as string);

describe('one message', () => {
  it('answers a request with its result under its own id', async () => {
    expect(await parsed(line({ jsonrpc: '2.0', id: 7, method: 'ping', params: { a: 1 } }))).toEqual({
      jsonrpc: '2.0',
      id: 7,
      result: { method: 'ping', params: { a: 1 } },
    });
    expect(await parsed(line({ jsonrpc: '2.0', id: 'x', method: 'ping' }))).toMatchObject({ id: 'x', result: { method: 'ping' } });
  });

  it('answers an RpcError with its code, and any other throw with -32603 and a fixed message, the real one to the log', async () => {
    expect(await parsed(line({ jsonrpc: '2.0', id: 1, method: 'fail' }))).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'no such method' } });
    const logged: string[] = [];
    const answer = async (l: string): Promise<unknown> => JSON.parse((await handleLine(l, echo, (x) => logged.push(x))) as string);
    expect(await answer(line({ jsonrpc: '2.0', id: 2, method: 'crash' }))).toEqual({ jsonrpc: '2.0', id: 2, error: { code: -32603, message: INTERNAL_ERROR } });
    expect(await answer(line({ jsonrpc: '2.0', id: 3, method: 'raw' }))).toEqual({ jsonrpc: '2.0', id: 3, error: { code: -32603, message: 'internal error' } });
    expect(await answer(line({ jsonrpc: '2.0', id: 4, method: 'refuse' }))).toEqual({ jsonrpc: '2.0', id: 4, error: { code: -32603, message: INTERNAL_ERROR } });
    expect(logged).toEqual(['crash failed: boom', 'raw failed: plain', 'refuse failed: /home/x: no such page']);
  });

  it('never answers a notification, a response or a blank line, even when the handler throws', async () => {
    const seen: string[] = [];
    const spy: Handler = async (method) => {
      seen.push(method);
      throw new Error('ignored');
    };
    expect(await handleLine(line({ jsonrpc: '2.0', method: 'notifications/initialized' }), spy)).toBeNull();
    expect(seen).toEqual(['notifications/initialized']);
    expect(await handleLine(line({ jsonrpc: '2.0', id: 4, result: {} }), spy)).toBeNull();
    expect(await handleLine(line({ jsonrpc: '2.0', id: 4, error: { code: 1, message: 'x' } }), spy)).toBeNull();
    expect(await handleLine('   ', spy)).toBeNull();
    expect(seen).toHaveLength(1);
  });

  it('answers a line nesting deeper than MAX_DEPTH with -32600 and a null id, request or notification, and logs it', async () => {
    const logged: string[] = [];
    const answer = async (l: string): Promise<unknown> => JSON.parse((await handleLine(l, echo, (x) => logged.push(x))) as string);
    const deep = { jsonrpc: '2.0', id: null, error: { code: -32600, message: `invalid request: the message nests deeper than ${String(MAX_DEPTH)}` } };
    expect(await answer(nested(MAX_DEPTH))).toEqual(deep);
    expect(await answer(line({ jsonrpc: '2.0', method: 'n', params: JSON.parse(nested(MAX_DEPTH)) as unknown }))).toEqual(deep);
    expect(await answer(`${'['.repeat(MAX_DEPTH + 1)}${']'.repeat(MAX_DEPTH + 1)}`)).toEqual(deep);
    expect(logged).toEqual(Array.from({ length: 3 }, () => `a line nesting deeper than ${String(MAX_DEPTH)} was dropped`));
    expect(await answer(nested(MAX_DEPTH - 1))).toMatchObject({ id: 9, result: { method: 'ping' } });
    expect(await answer(`["${'['.repeat(MAX_DEPTH + 1)}"]`)).toMatchObject({ id: null, error: { code: -32600, message: 'invalid request: a message is one JSON object (batches are not taken)' } });
    expect(logged).toHaveLength(3);
  });

  it('measures nesting without parsing, a bracket in a string not counted', () => {
    expect(depthOf('')).toBe(0);
    expect(depthOf('{"a":[1,{"b":[]}]}')).toBe(4);
    expect(depthOf('{"a":"[[[{{{"}')).toBe(1);
    expect(depthOf('{"a":"\\"[[["}')).toBe(1);
  });

  it('answers a line that is not JSON with -32700 and a null id', async () => {
    expect(await parsed('{"jsonrpc":')).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error: the line is not JSON' } });
  });

  it('answers a message that is not a request with -32600, echoing the id when it can', async () => {
    for (const bad of ['[]', '3', 'null', '[{"jsonrpc":"2.0","id":1,"method":"ping"}]']) {
      expect(await parsed(bad), bad).toMatchObject({ id: null, error: { code: -32600 } });
    }
    expect(await parsed(line({ id: 5, method: 'ping' }))).toMatchObject({ id: 5, error: { code: -32600 } });
    expect(await parsed(line({ jsonrpc: '2.0', id: 'q', method: 3 }))).toMatchObject({ id: 'q', error: { code: -32600 } });
    expect(await parsed(line({ jsonrpc: '2.0', id: {}, method: 3 }))).toMatchObject({ id: null, error: { code: -32600 } });
    expect(await parsed(line({ jsonrpc: '2.0', id: null, method: 'ping' }))).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'invalid request: "id" is a string or a number' },
    });
  });
});

describe('serveLines', () => {
  it('answers line by line, in order, until the input ends', async () => {
    const input = new PassThrough();
    const out: string[] = [];
    const done = serveLines(input, (l) => out.push(l), echo, () => undefined);
    input.end(`${line({ jsonrpc: '2.0', id: 1, method: 'a' })}\r\n${line({ jsonrpc: '2.0', method: 'n' })}\n\nnot json\n${line({ jsonrpc: '2.0', id: 2, method: 'b' })}`);
    await done;
    expect(out.map((l) => JSON.parse(l) as { id: unknown })).toMatchObject([{ id: 1 }, { id: null, error: { code: -32700 } }, { id: 2 }]);
  });

  it('answers a line over MAX_LINE_BYTES with -32600, drops its bytes and reads on from the next newline', async () => {
    const input = new PassThrough();
    const out: string[] = [];
    const logged: string[] = [];
    const done = serveLines(input, (l) => out.push(l), echo, (l) => logged.push(l));
    const ok = line({ jsonrpc: '2.0', id: 1, method: 'a' });
    input.write(`${'x'.repeat(MAX_LINE_BYTES + 1)}\n`);
    input.write(`${ok}\n`);
    input.end(`${'y'.repeat(MAX_LINE_BYTES)}`);
    await done;
    expect(out.map((l) => JSON.parse(l) as unknown)).toEqual([
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid request: line over 1048576 bytes' } },
      { jsonrpc: '2.0', id: 1, result: { method: 'a' } },
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error: the line is not JSON' } },
    ]);
    expect(logged).toEqual(['a line over 1048576 bytes was dropped']);
  });

  it('answers a line nesting deeper than MAX_DEPTH with -32600 and reads on', async () => {
    const input = new PassThrough();
    const out: string[] = [];
    const done = serveLines(input, (l) => out.push(l), echo, () => undefined);
    input.end(`${nested(MAX_DEPTH, 1)}\n${line({ jsonrpc: '2.0', id: 2, method: 'a' })}\n`);
    await done;
    expect(out.map((l) => JSON.parse(l) as unknown)).toEqual([
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: `invalid request: the message nests deeper than ${String(MAX_DEPTH)}` } },
      { jsonrpc: '2.0', id: 2, result: { method: 'a' } },
    ]);
  });

  it('logs to stderr when no log is given', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const input = new PassThrough();
      const done = serveLines(input, () => undefined, echo, undefined, 4);
      input.end('12345\n');
      await done;
      expect(write).toHaveBeenCalledWith('a line over 4 bytes was dropped\n');
    } finally {
      write.mockRestore();
    }
  });
});

describe('serveLines with requests in flight', () => {
  /** A server whose tool calls wait until the test lets each go by its name, and the lines it wrote so far. */
  function held(): { send(msg: unknown): Promise<void>; end(): Promise<void>; let(name: string): Promise<void>; readonly out: unknown[]; readonly started: string[]; readonly callers: Map<string, Caller> } {
    const input = new PassThrough();
    const out: unknown[] = [];
    const started: string[] = [];
    const callers = new Map<string, Caller>();
    const gates = new Map<string, () => void>();
    const turn = (): Promise<void> => new Promise((resolve) => void setImmediate(resolve));
    const handler: Handler = async (method, params, caller) => {
      if (method !== 'tools/call') return { method };
      const { name } = params as { name: string };
      started.push(name);
      callers.set(name, caller);
      await new Promise<void>((resolve) => void gates.set(name, resolve));
      return { name };
    };
    const done = serveLines(input, (l) => out.push(JSON.parse(l)), handler, () => undefined);
    return {
      out,
      started,
      callers,
      send: async (msg) => {
        input.write(`${line({ jsonrpc: '2.0', ...(msg as object) })}\n`);
        await turn();
      },
      let: async (name) => {
        (gates.get(name) as () => void)();
        await turn();
      },
      end: () => {
        input.end();
        return done;
      },
    };
  }
  const call = (id: number, meta?: unknown): unknown => ({ id, method: 'tools/call', params: { name: `c${String(id)}`, ...(meta === undefined ? {} : { _meta: meta }) } });
  const answered = (id: number): unknown => ({ jsonrpc: '2.0', id, result: { name: `c${String(id)}` } });
  const cancel = (requestId: unknown): unknown => ({ method: 'notifications/cancelled', params: { requestId } });

  it('answers a ping while calls run, and each call as it ends, whatever the order they came in', async () => {
    const s = held();
    await s.send(call(1));
    await s.send(call(2));
    await s.send({ id: 3, method: 'ping' });
    expect(s.out).toEqual([{ jsonrpc: '2.0', id: 3, result: { method: 'ping' } }]);
    await s.let('c2');
    await s.let('c1');
    expect(s.out.slice(1)).toEqual([answered(2), answered(1)]);
    await s.end();
  });

  it('runs MAX_IN_FLIGHT calls at once, and starts the next, in the order they came, when one ends', async () => {
    const s = held();
    for (let id = 1; id <= MAX_IN_FLIGHT + 2; id += 1) await s.send(call(id));
    const first = Array.from({ length: MAX_IN_FLIGHT }, (_, i) => `c${String(i + 1)}`);
    expect(s.started).toEqual(first);
    await s.let('c2');
    expect(s.started).toEqual([...first, `c${String(MAX_IN_FLIGHT + 1)}`]);
    await s.let('c1');
    expect(s.started).toHaveLength(MAX_IN_FLIGHT + 2);
    for (const name of s.started.filter((n) => n !== 'c1' && n !== 'c2')) await s.let(name);
    // Every slot is free again: a further call starts at once.
    await s.send(call(99));
    expect(s.started.at(-1)).toBe('c99');
    await s.let('c99');
    await s.end();
    expect(s.out).toHaveLength(MAX_IN_FLIGHT + 3);
  });

  it('aborts a cancelled call and sends no response for it, and never starts one that still waits', async () => {
    const s = held();
    for (let id = 1; id <= MAX_IN_FLIGHT + 1; id += 1) await s.send(call(id));
    const last = MAX_IN_FLIGHT + 1;
    await s.send(cancel(1));
    await s.send(cancel(last));
    expect(s.callers.get('c1')?.signal.aborted).toBe(true);
    expect(s.callers.get('c2')?.signal.aborted).toBe(false);
    await s.let('c1');
    expect(s.started).not.toContain(`c${String(last)}`);
    for (let id = 2; id < last; id += 1) await s.let(`c${String(id)}`);
    await s.end();
    expect(s.out).toEqual([2, 3, 4].map(answered));
  });

  it('ignores a cancel for a request that is not open, one that names none, and one for a request already answered', async () => {
    const s = held();
    await s.send(call(1));
    await s.send(cancel(7));
    await s.send({ method: 'notifications/cancelled' });
    await s.let('c1');
    await s.send(cancel(1));
    expect(s.out).toEqual([answered(1)]);
    await s.end();
  });

  it('keeps the later of two open requests under one id open to a cancel', async () => {
    const s = held();
    await s.send({ id: 1, method: 'tools/call', params: { name: 'a' } });
    await s.send({ id: 1, method: 'tools/call', params: { name: 'b' } });
    await s.let('a');
    await s.send(cancel(1));
    expect(s.callers.get('b')?.signal.aborted).toBe(true);
    await s.let('b');
    await s.end();
    expect(s.out).toEqual([{ jsonrpc: '2.0', id: 1, result: { name: 'a' } }]);
  });

  it('reports progress under the token the call carries, none after a cancel, and has none to report to without a token', async () => {
    const s = held();
    await s.send(call(1, { progressToken: 'p' }));
    await s.send(call(2, { progressToken: {} }));
    await s.send(call(3));
    expect(s.callers.get('c2')?.progress).toBeNull();
    expect(s.callers.get('c3')?.progress).toBeNull();
    s.callers.get('c1')?.progress?.(64, 200);
    await s.send(cancel(1));
    s.callers.get('c1')?.progress?.(128, 200);
    expect(s.out).toEqual([{ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: 'p', progress: 64, total: 200 } }]);
    for (const name of ['c1', 'c2', 'c3']) await s.let(name);
    await s.end();
  });

  it('rejects with what a write threw, while the input is open and after it ended', async () => {
    for (const ended of [false, true]) {
      const input = new PassThrough();
      const done = serveLines(
        input,
        () => {
          throw new Error('stdout closed');
        },
        async (method) => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { method };
        },
        () => undefined,
      );
      input[ended ? 'end' : 'write'](`${line({ jsonrpc: '2.0', id: 1, method: 'a' })}\n`);
      await expect(done, String(ended)).rejects.toThrow('stdout closed');
    }
  });

  it('reads no further line while MAX_OPEN requests are unanswered', async () => {
    const s = held();
    for (let id = 1; id <= MAX_OPEN; id += 1) await s.send(call(id));
    await s.send({ id: 'late', method: 'ping' });
    expect(s.out).toEqual([]);
    await s.let('c1');
    expect(s.out).toEqual([answered(1), { jsonrpc: '2.0', id: 'late', result: { method: 'ping' } }]);
    for (let id = 2; id <= MAX_OPEN; id += 1) await s.let(`c${String(id)}`);
    await s.end();
    expect(s.out).toHaveLength(MAX_OPEN + 1);
  });
});

describe('readLines', () => {
  const read = async (chunks: readonly (string | Buffer)[], max?: number): Promise<unknown[]> => {
    const got: unknown[] = [];
    for await (const l of readLines(chunks, max)) got.push(l);
    return got;
  };

  it('joins a line split across chunks, a multi-byte character included, and drops the \\r of CRLF', async () => {
    const euro = Buffer.from('€');
    expect(await read(['{"a":', Buffer.from('1}\r'), '\nnext ', euro.subarray(0, 1), euro.subarray(1), '\n'])).toEqual([{ text: '{"a":1}' }, { text: 'next €' }]);
    expect(await read(['a\n\nb'])).toEqual([{ text: 'a' }, { text: '' }, { text: 'b' }]);
    expect(await read([])).toEqual([]);
  });

  it('counts bytes, not characters, and marks a line over the cap even when it spans chunks', async () => {
    expect(await read(['abcd\n'], 4)).toEqual([{ text: 'abcd' }]);
    expect(await read(['ab', 'c', 'de\nok\n'], 4)).toEqual([{ over: true }, { text: 'ok' }]);
    expect(await read(['€€\n'], 4)).toEqual([{ over: true }]);
    expect(await read(['abcde'], 4)).toEqual([{ over: true }]);
  });
});
