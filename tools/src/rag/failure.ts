/**
 * The hybrid lane's fallback vocabulary: the fixed reasons a failure reaches a
 * client with, the text `fallback` says them in, the error that carries one,
 * and the reading of an embedder's error message into one.
 *
 * A failure's `fallback` is one of the FAILED reasons and never the error's
 * own message, which can carry an absolute path or up to 200 characters of an
 * embedding provider's answer: `fallback` reaches an MCP client, and the
 * message reaches a log alone. It reads nothing and writes nothing.
 *
 * usage: throw new LaneFailure(FAILED.storeEmpty, detail); failedText(e.reason)
 */

/** The fallback reason when no store is named. */
export const NO_STORE = 'the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set';

/** Why the hybrid lane failed, as `fallback` says it: a fixed set, so no error's own words reach a client. */
export const FAILED = {
  storeSetting: 'the store is named in a form this program cannot open',
  storeUnreadable: 'the store is unreadable',
  storeEmpty: 'the store holds no vectors; fill it with make rag-sync',
  otherEmbedder: 'the store records another embedder than the one asked for',
  unknownEmbedder: 'the store records an embedder this program does not know',
  noAnswer: 'the embedder did not answer',
  refused: 'the embedder refused the question',
  embedderFailed: 'the embedder failed',
  badAnswer: 'the embedder answered in a shape this program cannot read',
  other: 'an unexpected error, named on stderr',
} as const;

/** One of the FAILED reasons. */
export type FailedReason = (typeof FAILED)[keyof typeof FAILED];

/** The fallback text of a failure, from its reason. */
export const failedText = (reason: FailedReason): string => `the hybrid lane failed: ${reason}`;

/** A failure of the hybrid lane: the reason a client is told, and the detail only the log gets. */
export class LaneFailure extends Error {
  readonly reason: FailedReason;

  constructor(reason: FailedReason, detail: string) {
    super(detail);
    this.reason = reason;
  }
}

/**
 * The reason for an embedder's failure, read from the message embed.ts
 * throws: no answer within its timeout or at all; a body it cannot read; an
 * HTTP status, which is a refusal unless it is a rate limit or a server
 * fault, the two embed.ts retries.
 */
export function embedFailure(message: string): FailedReason {
  if (/ did not answer\b/.test(message)) return FAILED.noAnswer;
  if (/ is not JSON$| holds no /.test(message)) return FAILED.badAnswer;
  const status = / HTTP (\d{3}) from /.exec(message)?.[1];
  if (status === undefined) return FAILED.embedderFailed;
  const code = Number(status);
  return code === 429 || code >= 500 ? FAILED.embedderFailed : FAILED.refused;
}
