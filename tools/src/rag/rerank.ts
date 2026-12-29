/**
 * The reranker: a local language model that reads a question beside the first
 * few pages the hybrid lane ranked, and names the one that answers it best.
 *
 * The lanes score each page alone, so the right page is usually among the
 * first few and not always first. A model that sees the pages side by side
 * tells the exact answer from its neighbours. It is asked for one letter, and
 * the probability it gave that letter says how sure it is: under BAR the
 * ranking stays as it was. Only the picked page moves, to rank 1, and the
 * others keep their order, so a question that several pages answer keeps them
 * all.
 *
 * It is off until ATLAS_RAG_RERANK names a model, as `ollama:<model>`: a call
 * takes a fraction of a second and the model many gigabytes of memory.
 *
 *   rerankerFromEnv   the reranker ATLAS_RAG_RERANK names, or null for none.
 *   rerankerOf        the same for a `--rerank` value; a name it cannot read
 *                     is a UsageError.
 *   rerank            a ranking with the reranker's pick first.
 *   cardOf            a page as the reranker reads it.
 *
 * A call is tried once: a find waits for it, and the ranking it would improve
 * is already in hand. A failure throws an EmbedError, as an embedder's does
 * (embed.ts), and the caller keeps the order it had.
 *
 * The depth, the bar and the prompt were chosen on the golden set's `tune`
 * half and the search oracle; plans/retrieval-quality.md has the figures.
 */

import type { Corpus } from '../kb/corpus.js';
import { recordOf } from '../kb/record.js';
import { UsageError } from '../lib/gate.js';
import { EmbedError, keepAliveOf, ollamaBase, postJson, type Env } from './embed.js';

/**
 * How many pages the reranker reads. Five to seven held every floor of the
 * oracle, and eight lost a core case: the more pages, the more often a
 * neighbour wins.
 */
export const RERANK_DEPTH = 6;

/** The least probability of the picked letter that moves a page. */
export const BAR = 0.9;

/** The model the figures were measured on; the setting's documentation names it. */
export const MEASURED_RERANKER = 'ollama:gemma4:e4b-mlx';

/** How much of a page's opening the reranker reads. */
const LEAD_CHARS = 350;

/** The context window a call asks for; the prompt is about 1,200 tokens. */
const NUM_CTX = 8192;

/** How many of the most likely tokens a call asks for, the most Ollama gives. */
const TOP_TOKENS = 20;

const LETTERS = 'ABCDEFGHIJ';
const SCHEME = 'ollama:';

const SYSTEM =
  'You pick the page of a software design knowledge base that best answers a search query. A page about the exact technique, problem or system the query describes beats a page that is only related. Reply with the letter of the best page and nothing else.';

/** The page a reranker picked, by its place in the list it was given, and how sure it is, from 0 to 1. */
export interface Pick {
  readonly at: number;
  readonly p: number;
}

/** A model that picks the best of a few pages for a question. */
export interface Reranker {
  /** The whole setting, scheme and model. */
  readonly name: string;
  /** The best of `cards` for `q`, or null when the model named none of them. */
  pick(q: string, cards: readonly string[], signal?: AbortSignal): Promise<Pick | null>;
}

/** What the model is asked: the question, a lettered card per page, and the question again, since the cards are longer than it. */
export function promptOf(q: string, cards: readonly string[]): string {
  return `Query: ${q}\n\nPages:\n${cards.map((c, i) => `${LETTERS[i] as string}. ${c}`).join('\n')}\n\nQuery again: ${q}\nLetter of the best page:`;
}

/**
 * The most likely of the first `n` letters among a call's likeliest tokens. A
 * letter can come as two tokens, with and without a space before it; the
 * likelier one counts. Null when no letter is among them.
 */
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

/** A model on an Ollama server, asked through /api/chat for one token and the likeliest others. */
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

/** The reranker a `--rerank` value names, `ollama:<model>`; anything else is a UsageError. */
export function rerankerOf(name: string, env: Env = process.env): Reranker {
  const model = name.startsWith(SCHEME) ? name.slice(SCHEME.length).trim() : '';
  if (model === '') throw new UsageError(`the reranker "${name}" is not ollama:<model>, as in ${MEASURED_RERANKER}`);
  return ollamaReranker(model, env);
}

/** The reranker ATLAS_RAG_RERANK names, or null when it is unset, empty or `off`. */
export function rerankerFromEnv(env: Env): Reranker | null {
  const name = env['ATLAS_RAG_RERANK']?.trim() ?? '';
  return name === '' || name === 'off' ? null : rerankerOf(name, env);
}

/** The facts of a page its card is worded from, as a catalog row holds them. */
export interface CardPage {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly essence: string;
  readonly solves?: readonly string[];
}

/**
 * A page as the reranker reads it: its name, kind and description, the start
 * of its opening paragraphs, and the problems it lists as solved. The opening
 * says what the page is, and a question describes a symptom: without the
 * problems, the model takes the page that names the symptom over the one that
 * answers it.
 */
export function cardOf(corpus: Corpus, page: CardPage): string {
  const lead = recordOf(corpus, page.id)
    .intro.map((n) => ('text' in n && typeof n.text === 'string' ? n.text : ''))
    .join(' ');
  const solves = page.solves ?? [];
  return `${page.name} (${page.kind}): ${page.essence}. ${lead.slice(0, LEAD_CHARS)}${solves.length === 0 ? '' : `\n   Problems it answers: ${solves.join('; ')}`}`;
}

/** A ranking after the reranker read it, and the page it moved to rank 1, or null when it moved none. */
export interface Reranked<T> {
  readonly pages: readonly T[];
  readonly moved: string | null;
}

/**
 * `pages` with the reranker's pick of the first RERANK_DEPTH at rank 1, when
 * it is at least BAR sure of a page that is not there already. `card` words a
 * page for the model. Fewer than two pages leave nothing to choose, and no
 * call is made.
 */
export async function rerank<T extends { readonly id: string }>(reranker: Reranker, q: string, pages: readonly T[], card: (page: T) => string, signal?: AbortSignal): Promise<Reranked<T>> {
  const read = pages.slice(0, RERANK_DEPTH);
  if (read.length < 2) return { pages, moved: null };
  const pick = await reranker.pick(q, read.map(card), signal);
  if (pick === null || pick.p < BAR || pick.at === 0) return { pages, moved: null };
  const best = read[pick.at] as T;
  return { pages: [best, ...pages.filter((p) => p.id !== best.id)], moved: best.id };
}
