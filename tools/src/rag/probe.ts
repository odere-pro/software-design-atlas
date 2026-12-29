/**
 * The embedder probe: embeds one query and one document through the embedder
 * `--embed` names, so a stopped server or a model never pulled is one finding
 * in a second, not a sync that fails minutes in. Unregistered: a tool make
 * runs (`make rag-probe`, and first in `make rag-ready`), not a check gate,
 * though it keeps the gate contract (tools/src/lib/gate.ts).
 *
 *     node_modules/.bin/tsx tools/src/rag/probe.ts [--embed ollama:nomic-embed-text]
 *
 * `--embed` defaults to DEFAULT_EMBED in embed.ts and takes every form
 * embedderOf does. Summary, on exit 0:
 *
 *     [rag-probe] <spec>: <dims> dims in <ms> ms at <url or in-process>
 *
 * the vector width, the time both calls took together, and where the requests
 * went. An embedder that fails, or answers two vectors of no width or of two
 * widths, is a finding, exit 1, whose remedy names what to start: `ollama pull
 * <model>` for `ollama:`, a server at ATLAS_EMBED_URL for `openai-compatible:`,
 * and for `hash`, which runs in-process, that no server is involved.
 * An unknown scheme, an empty model or an unknown flag is misuse, exit 2. It
 * writes nothing.
 */

import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { compatibleBase, embedderOf, type Env } from './embed.js';
import { DEFAULT_EMBED, embedArgOf, messageOf, OFFLINE_EMBED } from './setup.js';

/** The text the probe embeds as a query. */
export const PROBE_QUERY = 'one slow dependency blocks my threads';

/** The text the probe embeds as a document. */
export const PROBE_DOCUMENT = 'A circuit breaker stops calls to a failing dependency until it recovers.';

/**
 * What to do when `spec`'s embedder does not answer, by its scheme, the spec
 * read as embedderOf reads it: `hash` alone, else the scheme before the first
 * colon and the model after it. `env` gives the compatible server's base URL.
 */
export function remedyOf(spec: string, env: Env): string {
  if (spec === OFFLINE_EMBED) return `${OFFLINE_EMBED} runs in-process with no server to start; the error is in this program, not in your setup`;
  const colon = spec.indexOf(':');
  const scheme = spec.slice(0, Math.max(colon, 0));
  const model = spec.slice(colon + 1);
  if (scheme === 'ollama') return `start Ollama and run ollama pull ${model}`;
  return `start a server at ATLAS_EMBED_URL (${compatibleBase(env)}) that serves ${model}`;
}

/** The rag-probe program, run through the gate contract. */
export const spec: GateSpec = {
  name: 'rag-probe',
  usage: 'usage: rag-probe [--embed hash|ollama:<model>|openai-compatible:<model>]',
  options: ['--embed'],
  async run(ctx: GateContext): Promise<string> {
    const name = embedArgOf(ctx.options, { fallback: DEFAULT_EMBED });
    const embedder = embedderOf(name);
    const started = performance.now();
    let dims: number[];
    try {
      const [query] = await embedder.embed([PROBE_QUERY], 'query');
      const [doc] = await embedder.embed([PROBE_DOCUMENT], 'document');
      dims = [query?.length ?? 0, doc?.length ?? 0];
    } catch (e) {
      ctx.failLine(`${name} did not embed: ${messageOf(e)}; ${remedyOf(name, process.env)}`);
      return '';
    }
    const ms = Math.round(performance.now() - started);
    const [q, d] = dims as [number, number];
    if (q === 0 || q !== d) {
      ctx.failLine(`${name} answered a query of ${String(q)} dims and a document of ${String(d)}; a store needs one width above 0`);
      return '';
    }
    return `[rag-probe] ${name}: ${String(q)} dims in ${String(ms)} ms at ${embedder.url ?? 'in-process'}`;
  },
};

main(spec, import.meta.url);
