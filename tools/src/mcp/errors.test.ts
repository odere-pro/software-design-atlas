/**
 * The failure classification (tools/src/mcp/errors.ts): every row of its
 * table, from a thrown value, from a refusal's text and from a kb.mjs exit
 * code, with the status and exit code each kind fixes.
 */

import { describe, expect, it } from 'vitest';

import { KbError, KbUsageError } from '../kb/corpus.js';
import { LOCK_HELD, ReindexRefusal } from '../rag/reindex.js';

import { ERR, failureOf, failureOfExit, INTERNAL_ERROR, LateCall, messageOf, MisfitCall, refusalOf, RpcError, STATUS } from './errors.js';

const HELD = `${LOCK_HELD}tmp/x.lock (pid 1); try again when it finishes`;

describe('failureOf', () => {
  it('reads an RpcError by its code, its own message kept', () => {
    const rows: [number, string, number][] = [
      [ERR.invalidParams, 'malformed', 400],
      [ERR.methodNotFound, 'missing', 404],
      [ERR.invalidRequest, 'invalid', 400],
      [ERR.parse, 'invalid', 400],
      [ERR.internal, 'rpc', 500],
      [-1, 'rpc', 500],
    ];
    for (const [code, kind, http] of rows) {
      expect(failureOf(new RpcError(code, 'why'))).toEqual({ kind, rpc: { code, message: 'why' }, http, exit: 2 });
    }
  });

  it('reads a MisfitCall as the malformed call it is, for a surface with no result to give it', () => {
    expect(failureOf(new MisfitCall('why'))).toEqual({ kind: 'malformed', rpc: { code: -32602, message: 'why' }, http: 400, exit: 2 });
  });

  it('reads a LateCall as 503 with its own message', () => {
    expect(failureOf(new LateCall('atlas_reindex', 20))).toEqual({
      kind: 'late',
      rpc: { code: -32603, message: 'atlas_reindex did not finish within 0.02 s; it runs on and holds the store\'s lock until it ends' },
      http: 503,
      exit: 1,
    });
  });

  it('reads a KbError by its class, the held lock by ReindexRefusal and LOCK_HELD, none with a JSON-RPC error', () => {
    expect(failureOf(new KbUsageError('bad flag'))).toEqual({ kind: 'malformed', rpc: null, http: 400, exit: 2 });
    expect(failureOf(new ReindexRefusal(HELD))).toEqual({ kind: 'locked', rpc: null, http: 409, exit: 1 });
    expect(failureOf(new ReindexRefusal('unknown id: x'))).toEqual({ kind: 'refused', rpc: null, http: 422, exit: 1 });
    expect(failureOf(new KbError(HELD))).toEqual({ kind: 'refused', rpc: null, http: 422, exit: 1 });
  });

  it('reads anything else as a crash that says internal error and never its own message', () => {
    for (const e of [new Error('disk on fire'), 'a string', undefined]) {
      expect(failureOf(e)).toEqual({ kind: 'internal', rpc: { code: -32603, message: INTERNAL_ERROR }, http: 500, exit: 2 });
    }
  });
});

describe('refusalOf and failureOfExit', () => {
  it('reads a refusal\'s text as locked or refused', () => {
    expect(refusalOf(HELD)).toEqual({ kind: 'locked', rpc: null, http: 409, exit: 1 });
    expect(refusalOf('unknown id: x')).toEqual({ kind: 'refused', rpc: null, http: 422, exit: 1 });
  });

  it('reads exit 2 as -32602 with the text, and any other as the refusal the text says', () => {
    expect(failureOfExit(2, 'unknown flag')).toEqual({ kind: 'malformed', rpc: { code: -32602, message: 'unknown flag' }, http: 400, exit: 2 });
    expect(failureOfExit(1, 'unknown id: x').kind).toBe('refused');
    expect(failureOfExit(1, HELD).kind).toBe('locked');
  });
});

describe('the helpers', () => {
  it('gives each kind a status, and the message of anything thrown', () => {
    expect(STATUS).toEqual({ malformed: 400, missing: 404, invalid: 400, rpc: 500, refused: 422, locked: 409, late: 503, internal: 500 });
    expect(messageOf(new Error('boom'))).toBe('boom');
    expect(messageOf('plain')).toBe('plain');
  });
});
