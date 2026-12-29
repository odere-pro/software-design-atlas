import { KbError, KbUsageError } from '../kb/corpus.js';
import { isLockHeld, LOCK_HELD, ReindexRefusal } from '../rag/lock.js';

export const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
} as const;

export const INTERNAL_ERROR = 'internal error';

export class RpcError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export class MisfitCall extends RpcError {
  constructor(message: string) {
    super(ERR.invalidParams, message);
  }
}

export class LateCall extends Error {
  constructor(name: string, ms: number) {
    super(`${name} did not finish within ${String(ms / 1000)} s; it runs on and holds the store's lock until it ends`);
  }
}

export type FailureKind = 'malformed' | 'missing' | 'invalid' | 'rpc' | 'refused' | 'locked' | 'late' | 'internal';

export interface RpcBody {
  readonly code: number;
  readonly message: string;
}

export interface Failure {
  readonly kind: FailureKind;
  readonly rpc: RpcBody | null;
  readonly http: number;
  readonly exit: 1 | 2;
}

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

const CALL_FAILED: ReadonlySet<FailureKind> = new Set(['refused', 'locked', 'late']);

const KIND_OF_CODE: ReadonlyMap<number, FailureKind> = new Map([
  [ERR.invalidParams, 'malformed'],
  [ERR.methodNotFound, 'missing'],
  [ERR.invalidRequest, 'invalid'],
  [ERR.parse, 'invalid'],
]);

const failure = (kind: FailureKind, rpc: RpcBody | null): Failure => ({ kind, rpc, http: STATUS[kind], exit: CALL_FAILED.has(kind) ? 1 : 2 });

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function failureOf(e: unknown): Failure {
  if (e instanceof RpcError) return failure(KIND_OF_CODE.get(e.code) ?? 'rpc', { code: e.code, message: e.message });
  if (e instanceof LateCall) return failure('late', { code: ERR.internal, message: e.message });
  if (e instanceof KbUsageError) return failure('malformed', null);
  if (e instanceof ReindexRefusal && e.message.startsWith(LOCK_HELD)) return failure('locked', null);
  if (e instanceof KbError) return failure('refused', null);
  return failure('internal', { code: ERR.internal, message: INTERNAL_ERROR });
}

export const refusalOf = (message: string): Failure => failure(isLockHeld(message) ? 'locked' : 'refused', null);

export function failureOfExit(code: number, message: string): Failure {
  return code === 2 ? failure('malformed', { code: ERR.invalidParams, message }) : refusalOf(message);
}
