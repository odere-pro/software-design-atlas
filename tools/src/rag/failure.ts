export const NO_STORE = 'the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set';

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

export type FailedReason = (typeof FAILED)[keyof typeof FAILED];

export const failedText = (reason: FailedReason): string => `the hybrid lane failed: ${reason}`;

export class LaneFailure extends Error {
  readonly reason: FailedReason;

  constructor(reason: FailedReason, detail: string) {
    super(detail);
    this.reason = reason;
  }
}

export function embedFailure(message: string): FailedReason {
  if (/ did not answer\b/.test(message)) return FAILED.noAnswer;
  if (/ is not JSON$| holds no /.test(message)) return FAILED.badAnswer;
  const status = / HTTP (\d{3}) from /.exec(message)?.[1];
  if (status === undefined) return FAILED.embedderFailed;
  const code = Number(status);
  return code === 429 || code >= 500 ? FAILED.embedderFailed : FAILED.refused;
}
