/**
 * The embedder probe over a stubbed transport: an embedder that answers is
 * one summary line naming the width, the time and where the requests went
 * (exit 0); an embedder that fails, or answers no width or two widths, is a
 * finding whose remedy fits its scheme (exit 1); an unknown scheme, an empty
 * model or an unknown flag is misuse (exit 2); and `--help` prints the usage.
 * The transport's sleep does not wait, so a retried failure costs no backoff.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { capture, expectFail, expectMisuse, expectPass, REPO_ROOT } from '../lib/sandbox.js';
import { DEFAULT_EMBED, setTransport } from './embed.js';
import { PROBE_DOCUMENT, PROBE_QUERY, remedyOf, spec } from './probe.js';

/** Install a fetch that answers every request with `answer`, and record the bodies it was sent. */
function serve(answer: (body: { model: string; input: string[] }) => Response): { model: string; input: string[] }[] {
  const asked: { model: string; input: string[] }[] = [];
  restore = setTransport({
    sleep: () => Promise.resolve(),
    fetch: ((_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { model: string; input: string[] };
      asked.push(body);
      return Promise.resolve(answer(body));
    }) as unknown as typeof fetch,
  });
  return asked;
}

let restore: () => void = () => undefined;
beforeEach(() => {
  vi.stubEnv('OLLAMA_HOST', '');
  vi.stubEnv('ATLAS_EMBED_URL', '');
  vi.stubEnv('ATLAS_EMBED_KEY', '');
});
afterEach(() => {
  restore();
  vi.unstubAllEnvs();
});

const ollamaAnswer = (width: number) => (b: { input: string[] }) => new Response(JSON.stringify({ embeddings: b.input.map(() => new Array<number>(width).fill(0.5)) }));

describe('rag-probe', () => {
  it('embeds a query and a document through the default embedder and names the width and the url', async () => {
    const asked = serve(ollamaAnswer(768));
    const r = await capture(spec, [], REPO_ROOT);
    expectPass(r);
    expect(r.out).toMatch(new RegExp(`^\\[rag-probe\\] ${DEFAULT_EMBED}: 768 dims in \\d+ ms at http://localhost:11434/api/embed$`));
    expect(asked.map((b) => b.input)).toEqual([[PROBE_QUERY], [PROBE_DOCUMENT]]);
  });

  it('probes an openai-compatible server at ATLAS_EMBED_URL', async () => {
    vi.stubEnv('ATLAS_EMBED_URL', 'http://127.0.0.1:8080/v1/');
    serve((b) => new Response(JSON.stringify({ data: b.input.map((_, index) => ({ index, embedding: [0.1, 0.2, 0.3] })) })));
    const r = await capture(spec, ['--embed', 'openai-compatible:nomic-embed-text'], REPO_ROOT);
    expectPass(r);
    expect(r.out).toMatch(/^\[rag-probe\] openai-compatible:nomic-embed-text: 3 dims in \d+ ms at http:\/\/127\.0\.0\.1:8080\/v1\/embeddings$/);
  });

  it('runs hash in-process', async () => {
    const r = await capture(spec, ['--embed', 'hash'], REPO_ROOT);
    expectPass(r);
    expect(r.out).toMatch(/^\[rag-probe\] hash: 256 dims in \d+ ms at in-process$/);
  });

  it('is a finding naming ollama pull when the Ollama model is missing', async () => {
    serve(() => new Response(JSON.stringify({ error: 'model "bge-m3" not found, try pulling it first' }), { status: 404 }));
    const r = await capture(spec, ['--embed', 'ollama:bge-m3'], REPO_ROOT);
    expectFail(r, 'ollama:bge-m3 did not embed: ollama:bge-m3: HTTP 404');
    expectFail(r, 'start Ollama and run ollama pull bge-m3');
  });

  it('is a finding naming ATLAS_EMBED_URL when the compatible server does not answer', async () => {
    restore = setTransport({ sleep: () => Promise.resolve(), fetch: (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch });
    const r = await capture(spec, ['--embed', 'openai-compatible:m'], REPO_ROOT);
    expectFail(r, 'did not answer: fetch failed after 4 tries');
    expectFail(r, 'start a server at ATLAS_EMBED_URL (http://localhost:11434/v1) that serves m');
  });

  it('is a finding when the vectors have no width or two widths', async () => {
    serve(ollamaAnswer(0));
    expectFail(await capture(spec, [], REPO_ROOT), /embeddings array|0 dims/);
    restore();
    let n = 0;
    serve((b) => {
      n += 1;
      return ollamaAnswer(n === 1 ? 4 : 8)(b);
    });
    expectFail(await capture(spec, [], REPO_ROOT), 'a query of 4 dims and a document of 8');
  });

  it('is misuse on an unknown scheme, an empty model or an unknown flag', async () => {
    expectMisuse(await capture(spec, ['--embed', 'voyage:voyage-3.5'], REPO_ROOT));
    expectMisuse(await capture(spec, ['--embed', 'ollama:'], REPO_ROOT));
    expectMisuse(await capture(spec, ['--model', 'x'], REPO_ROOT));
    expectMisuse(await capture(spec, ['--embed'], REPO_ROOT));
  });

  it('prints its usage on --help', async () => {
    const r = await capture(spec, ['--help'], REPO_ROOT);
    expectPass(r);
    expect(r.out).toBe(spec.usage);
  });
});

describe('remedyOf', () => {
  it('fits the remedy to the scheme', () => {
    expect(remedyOf('ollama:nomic-embed-text', {})).toBe('start Ollama and run ollama pull nomic-embed-text');
    expect(remedyOf('openai-compatible:m', {})).toBe('start a server at ATLAS_EMBED_URL (http://localhost:11434/v1) that serves m');
    expect(remedyOf('openai-compatible:m', { ATLAS_EMBED_URL: 'http://gpu:8080/v1/' })).toBe('start a server at ATLAS_EMBED_URL (http://gpu:8080/v1) that serves m');
    expect(remedyOf('hash', {})).toBe('hash runs in-process with no server to start; the error is in this program, not in your setup');
  });
});
