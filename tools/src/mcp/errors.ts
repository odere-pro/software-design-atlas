/**
 * One classification of a failure, read by every surface that answers one:
 * the JSON-RPC error the stdio server sends (protocol.ts, server.ts), the
 * HTTP status (http.ts), and the kb.mjs exit code. A failure is one of a
 * few kinds, and each kind fixes the status and the exit code; the surfaces
 * keep their own wording and their own decision of which kinds a caller is
 * told and which are a crash.
 *
 *   kind       from                                   JSON-RPC   HTTP  exit
 *   malformed  RpcError -32602, KbUsageError, exit 2   -32602     400   2
 *              a MisfitCall, one of the above          a result   400   2
 *   missing    RpcError -32601                        -32601     404   2
 *   invalid    RpcError -32600 or -32700              its own    400   2
 *   rpc        an RpcError with any other code        its own    500   2
 *   refused    a KbError, a refusal's text            a result   422   1
 *   locked     a ReindexRefusal for a held lock       a result   409   1
 *   late       a LateCall                             -32603     503   1
 *   internal   anything else                          -32603     500   2
 *
 * A refusal is no JSON-RPC error: MCP answers it as a ToolResult with
 * `isError: true`, and HTTP sends that ToolResult with its status. Nor, on
 * MCP, are arguments that do not fit a tool the server has: a client shows
 * its model a result and may keep a JSON-RPC error to itself, and the model
 * is the one that can mend the call. A tool the server does not have stays an
 * error, as the protocol asks. A held
 * lock is told from another refusal by the ReindexRefusal class and the
 * LOCK_HELD words it starts with, where the error itself is at hand, and by
 * `isLockHeld` on the text where only the ToolResult is.
 *
 * It holds the JSON-RPC codes and RpcError, which protocol.ts re-exports
 * under the same names, so that this module imports nothing of protocol.ts.
 * It writes nothing and logs nothing: a crash's own message is the caller's
 * to send to stderr.
 *
 * usage: const f = failureOf(e); if (f.kind === 'internal') log(messageOf(e));
 */

import { KbError, KbUsageError } from '../kb/corpus.js';
import { isLockHeld, LOCK_HELD, ReindexRefusal } from '../rag/lock.js';

/** The JSON-RPC 2.0 error codes the server answers with. */
export const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
} as const;

/** The message a `-32603` answers with, whatever the handler threw. */
export const INTERNAL_ERROR = 'internal error';

/** A failure the handler reports as a JSON-RPC error with its own code. */
export class RpcError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** A call of a known tool whose arguments do not fit: `-32602` to a surface that has no result for it, which MCP has. */
export class MisfitCall extends RpcError {
  constructor(message: string) {
    super(ERR.invalidParams, message);
  }
}

/** A call that did not settle within its time, `ms` milliseconds, and runs on holding the store's lock. */
export class LateCall extends Error {
  constructor(name: string, ms: number) {
    super(`${name} did not finish within ${String(ms / 1000)} s; it runs on and holds the store's lock until it ends`);
  }
}

/** What went wrong, as the table in the header names it. */
export type FailureKind = 'malformed' | 'missing' | 'invalid' | 'rpc' | 'refused' | 'locked' | 'late' | 'internal';

/** The `error` object of a JSON-RPC answer, and of an HTTP failure's body. */
export interface RpcBody {
  readonly code: number;
  readonly message: string;
}

/** One failure as every surface reads it. */
export interface Failure {
  readonly kind: FailureKind;
  /**
   * The JSON-RPC error a throw of it is answered with; null for a KbError
   * and a refusal's text, which a client gets as a ToolResult, so a KbError
   * thrown past the CLI is a crash to a JSON-RPC surface.
   */
  readonly rpc: RpcBody | null;
  /** The HTTP status it is answered with. */
  readonly http: number;
  /** The kb.mjs exit code: 1 for a well-made call that failed, 2 for a malformed one or a crash. */
  readonly exit: 1 | 2;
}

/** Each kind's HTTP status. */
export const STATUS: Readonly<Record<FailureKind, number>> = {
  malformed: 400,
  missing: 404,
  invalid: 400,
  rpc: 500,
  refused: 422,
  locked: 409,
  late: 503,
  internal: 500,
};

/** The kinds a well-made call ends in, kb.mjs exit 1; every other kind is exit 2. */
const CALL_FAILED: ReadonlySet<FailureKind> = new Set(['refused', 'locked', 'late']);

/** The kind of an RpcError by its code; a code not listed is `rpc`. */
const KIND_OF_CODE: ReadonlyMap<number, FailureKind> = new Map([
  [ERR.invalidParams, 'malformed'],
  [ERR.methodNotFound, 'missing'],
  [ERR.invalidRequest, 'invalid'],
  [ERR.parse, 'invalid'],
]);

const failure = (kind: FailureKind, rpc: RpcBody | null): Failure => ({ kind, rpc, http: STATUS[kind], exit: CALL_FAILED.has(kind) ? 1 : 2 });

/** The message of anything thrown: an Error's own message, else its text. */
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The failure a thrown value is: an RpcError by its code, a LateCall late, a
 * KbUsageError malformed, a ReindexRefusal that starts with LOCK_HELD locked,
 * any other KbError refused, and anything else a crash, `internal`, whose
 * JSON-RPC error says `internal error` and never its own message.
 */
export function failureOf(e: unknown): Failure {
  if (e instanceof RpcError) return failure(KIND_OF_CODE.get(e.code) ?? 'rpc', { code: e.code, message: e.message });
  if (e instanceof LateCall) return failure('late', { code: ERR.internal, message: e.message });
  if (e instanceof KbUsageError) return failure('malformed', null);
  if (e instanceof ReindexRefusal && e.message.startsWith(LOCK_HELD)) return failure('locked', null);
  if (e instanceof KbError) return failure('refused', null);
  return failure('internal', { code: ERR.internal, message: INTERNAL_ERROR });
}

/** The failure a refusal's text is, where only the text is at hand: locked when it is the held lock's, else refused. */
export const refusalOf = (message: string): Failure => failure(isLockHeld(message) ? 'locked' : 'refused', null);

/**
 * The failure a kb.mjs run that did not exit 0 is, from its exit code and
 * the text it printed: exit 2 is malformed, `-32602` with that text; any
 * other is the refusal the text says.
 */
export function failureOfExit(code: number, message: string): Failure {
  return code === 2 ? failure('malformed', { code: ERR.invalidParams, message }) : refusalOf(message);
}
