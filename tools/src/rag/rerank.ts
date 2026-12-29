import type { Corpus } from '../kb/corpus.js';
import { recordOf } from '../kb/record.js';
import { UsageError } from '../lib/gate.js';
import { EmbedError, keepAliveOf, ollamaBase, postJson, type Env } from './embed.js';

export const RERANK_DEPTH = 6;

export const BAR = 0.9;

export const MEASURED_RERANKER = 'ollama:gemma4:e4b-mlx';

const LEAD_CHARS = 350;

const NUM_CTX = 8192;

const TOP_TOKENS = 20;

const LETTERS = 'ABCDEFGHIJ';
const SCHEME = 'ollama:';

const SYSTEM =
  'You pick the page of a software design knowledge base that best answers a search query. A page about the exact technique, problem or system the query describes beats a page that is only related. Reply with the letter of the best page and nothing else.';

export interface Pick {
  readonly at: number;
  readonly p: number;
}

export interface Reranker {
  readonly name: string;
  pick(q: string, cards: readonly string[], signal?: AbortSignal): Promise<Pick | null>;
}

export function promptOf(q: string, cards: readonly string[]): string {
  return `Query: ${q}\n\nPages:\n${cards.map((c, i) => `${LETTERS[i] as string}. ${c}`).join('\n')}\n\nQuery again: ${q}\nLetter of the best page:`;
}

export function pickOf(tokens: readonly { token: string; logprob: number }[], n: number): Pick | null {
  let best: Pick | null = null;
  for (const { token, logprob } of tokens) {
    const letter = token.trim();
    const at = letter.length === 1 ? LETTERS.indexOf(letter) : -1;
    const p = Math.exp(logprob);
    if (at >= 0 && at < n && (best === null || p > best.p)) best = { at, p };
  }
  return best;
}

const isToken = (x: unknown): x is { token: string; logprob: number } => {
  const t = x as { token?: unknown; logprob?: unknown } | null;
  return typeof t?.token === 'string' && typeof t.logprob === 'number';
};

function ollamaReranker(model: string, env: Env): Reranker {
  const name = `${SCHEME}${model}`;
  const url = `${ollamaBase(env)}/api/chat`;
  const keepAlive = keepAliveOf(env);
  return {
    name,
    async pick(q, cards, signal) {
      const body = {
        model,
        stream: false,
        think: false,
        logprobs: true,
        top_logprobs: TOP_TOKENS,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: promptOf(q, cards) },
        ],
        options: { temperature: 0, num_predict: 1, num_ctx: NUM_CTX },
        ...(keepAlive === null ? {} : { keep_alive: keepAlive }),
      };
      const { status, json } = await postJson(name, url, body, signal, {}, []);
      const tokens = (json as { logprobs?: { top_logprobs?: unknown }[] } | null)?.logprobs?.[0]?.top_logprobs;
      if (!Array.isArray(tokens) || !tokens.every(isToken)) throw new EmbedError('shape', `${name}: HTTP ${String(status)} from ${url} holds no token probabilities`, status);
      return pickOf(tokens, cards.length);
    },
  };
}

export function rerankerOf(name: string, env: Env = process.env): Reranker {
  const model = name.startsWith(SCHEME) ? name.slice(SCHEME.length).trim() : '';
  if (model === '') throw new UsageError(`the reranker "${name}" is not ollama:<model>, as in ${MEASURED_RERANKER}`);
  return ollamaReranker(model, env);
}

export function rerankerFromEnv(env: Env): Reranker | null {
  const name = env['ATLAS_RAG_RERANK']?.trim() ?? '';
  return name === '' || name === 'off' ? null : rerankerOf(name, env);
}

export interface CardPage {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly essence: string;
  readonly solves?: readonly string[];
}

export function cardOf(corpus: Corpus, page: CardPage): string {
  const lead = recordOf(corpus, page.id)
    .intro.map((n) => ('text' in n && typeof n.text === 'string' ? n.text : ''))
    .join(' ');
  const solves = page.solves ?? [];
  return `${page.name} (${page.kind}): ${page.essence}. ${lead.slice(0, LEAD_CHARS)}${solves.length === 0 ? '' : `\n   Problems it answers: ${solves.join('; ')}`}`;
}

export interface Reranked<T> {
  readonly pages: readonly T[];
  readonly moved: string | null;
}

export async function rerank<T extends { readonly id: string }>(reranker: Reranker, q: string, pages: readonly T[], card: (page: T) => string, signal?: AbortSignal): Promise<Reranked<T>> {
  const read = pages.slice(0, RERANK_DEPTH);
  if (read.length < 2) return { pages, moved: null };
  const pick = await reranker.pick(q, read.map(card), signal);
  if (pick === null || pick.p < BAR || pick.at === 0) return { pages, moved: null };
  const best = read[pick.at] as T;
  return { pages: [best, ...pages.filter((p) => p.id !== best.id)], moved: best.id };
}
