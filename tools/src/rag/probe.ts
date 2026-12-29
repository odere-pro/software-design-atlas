import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { compatibleBase, embedderOf, type Env } from './embed.js';
import { DEFAULT_EMBED, embedArgOf, messageOf, OFFLINE_EMBED } from './setup.js';

export const PROBE_QUERY = 'one slow dependency blocks my threads';

export const PROBE_DOCUMENT = 'A circuit breaker stops calls to a failing dependency until it recovers.';

export function remedyOf(spec: string, env: Env): string {
  if (spec === OFFLINE_EMBED) return `${OFFLINE_EMBED} runs in-process with no server to start; the error is in this program, not in your setup`;
  const colon = spec.indexOf(':');
  const scheme = spec.slice(0, Math.max(colon, 0));
  const model = spec.slice(colon + 1);
  if (scheme === 'ollama') return `start Ollama and run ollama pull ${model}`;
  return `start a server at ATLAS_EMBED_URL (${compatibleBase(env)}) that serves ${model}`;
}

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
