import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { embedderOf } from './embed.js';
import { lockStore, ReindexRefusal } from './lock.js';
import { HEADER_FILE, RAG_DIR } from './rag.js';
import { checkRecorded, DEFAULT_EMBED, embedArgOf, FINGERPRINT_CHARS, FINGERPRINT_RE, messageOf, sha256Hex, storeArgOf } from './setup.js';
import { sqliteStore, storeFileOf } from './store.js';
import { PUBLIC_ROOT, REPO_URL } from '../site/site-output.js';

export { FINGERPRINT_CHARS };

export const RELEASE_BASE = `${REPO_URL}/releases/latest/download`;

export const FETCH_TIMEOUT_MS = 60_000;

export const MAX_STORE_BYTES = 256 * 1024 * 1024;

export function assetName(embedder: string, fingerprint: string): string {
  const slug = embedder.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `rag-${slug}-${fingerprint.slice(0, FINGERPRINT_CHARS)}.sqlite`;
}

const withSlash = (base: string): string => (base.endsWith('/') ? base : `${base}/`);

type Got = { readonly status: number; readonly body: Uint8Array } | { readonly error: string };

async function get(fetchImpl: typeof fetch, url: string, timeoutMs: number): Promise<Got> {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_STORE_BYTES) {
      await res.body?.cancel();
      return { error: `the body declares ${String(declared)} bytes, over the ${String(MAX_STORE_BYTES)}-byte cap` };
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (res.body !== null) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_STORE_BYTES) {
          await reader.cancel();
          return { error: `the body passed the ${String(MAX_STORE_BYTES)}-byte cap` };
        }
        chunks.push(value);
      }
    }
    return { status: res.status, body: new Uint8Array(Buffer.concat(chunks)) };
  } catch (e) {
    return { error: messageOf(e) };
  }
}

export function checksumOf(text: string, name: string): string | null {
  const m = /^([0-9a-fA-F]{64})(?:[ \t]+\*?(\S+))?\s*$/.exec(text.trim());
  if (m === null || (m[2] !== undefined && m[2] !== name)) return null;
  return m[1]!.toLowerCase();
}

async function fingerprintOf(fetchImpl: typeof fetch, site: string, timeoutMs: number): Promise<{ fingerprint: string } | { problem: string }> {
  const url = new URL(`${RAG_DIR}/${HEADER_FILE}`, withSlash(site)).href;
  const got = await get(fetchImpl, url, timeoutMs);
  if ('error' in got) return { problem: `${url} did not answer: ${got.error}` };
  if (got.status !== 200) return { problem: `${url} answered HTTP ${String(got.status)}` };
  try {
    const fp = (JSON.parse(Buffer.from(got.body).toString('utf8')) as { fingerprint?: unknown } | null)?.fingerprint;
    if (typeof fp === 'string' && FINGERPRINT_RE.test(fp)) return { fingerprint: fp };
  } catch {
    return { problem: `${url} is not JSON` };
  }
  return { problem: `${url} names no hex fingerprint` };
}

function removeStore(file: string): void {
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
}

type Step<T> = { readonly ok: T } | { readonly problem: string };

async function download(fetchImpl: typeof fetch, release: string, name: string, fingerprint: string, timeoutMs: number): Promise<Step<{ url: string; body: Uint8Array }>> {
  const url = new URL(name, release).href;
  const got = await get(fetchImpl, url, timeoutMs);
  if ('error' in got) return { problem: `${name} did not download: ${got.error}` };
  if (got.status === 404) return { problem: `no published store for corpus ${fingerprint.slice(0, FINGERPRINT_CHARS)}; the keyword lane answers until the nightly run publishes one` };
  if (got.status !== 200) return { problem: `${name} answered HTTP ${String(got.status)}` };
  return { ok: { url, body: got.body } };
}

async function verify(fetchImpl: typeof fetch, url: string, name: string, body: Uint8Array, timeoutMs: number): Promise<string | null> {
  const sumGot = await get(fetchImpl, `${url}.sha256`, timeoutMs);
  if ('error' in sumGot || sumGot.status !== 200) {
    return `${name} has no checksum beside it (${'error' in sumGot ? sumGot.error : `HTTP ${String(sumGot.status)}`}); the download is refused`;
  }
  const expected = checksumOf(Buffer.from(sumGot.body).toString('utf8'), name);
  if (expected === null) return `${name}.sha256 is not a sha256 checksum for ${name}; the download is refused`;
  if (sha256Hex(body) !== expected) return `${name} does not hash to the sha256 beside it; the download is refused`;
  return null;
}

async function matchOf(temp: string, storeArg: string, name: string, embedder: string, fingerprint: string): Promise<string | null> {
  const store = sqliteStore(temp, storeArg);
  try {
    const fp = await store.fingerprint();
    const r = await checkRecorded(store, embedderOf(embedder));
    const recorded = r.ok || r.kind === 'digest' ? embedder : r.recorded;
    if (recorded !== embedder || fp !== fingerprint) {
      return `${name} records embedder ${recorded ?? 'none'} and fingerprint ${fp?.slice(0, FINGERPRINT_CHARS) ?? 'none'}, not ${embedder} and ${fingerprint.slice(0, FINGERPRINT_CHARS)}; the file is removed`;
    }
    if (!r.ok) return `${name} records ${embedder} at digest ${r.recorded as string}, and the local model is at ${r.live as string}: another build of the model; pull the one the store names, or make rag-sync; the file is removed`;
    return null;
  } catch (e) {
    return `${name} is not a RAG store: ${messageOf(e)}`;
  } finally {
    await store.close();
  }
}

async function install(file: string, root: string, storeArg: string, body: Uint8Array, name: string, embedder: string, fingerprint: string): Promise<string | null> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.download`;
  try {
    fs.writeFileSync(temp, body);
    const problem = await matchOf(temp, storeArg, name, embedder, fingerprint);
    if (problem !== null) return problem;
    let release: () => void;
    try {
      release = lockStore(file, root);
    } catch (e) {
      if (!(e instanceof ReindexRefusal)) throw e;
      return e.message;
    }
    try {
      removeStore(file);
      fs.renameSync(temp, file);
    } finally {
      release();
    }
    return null;
  } finally {
    removeStore(temp);
  }
}

export function specOf(fetchImpl: typeof fetch, timeoutMs: number = FETCH_TIMEOUT_MS): GateSpec {
  return {
    name: 'rag-fetch',
    usage: 'usage: rag-fetch --store sqlite:<path> [--embed ollama:<model>|openai-compatible:<model>] [--site <url>] [--release <url>]',
    options: ['--store', '--embed', '--site', '--release'],
    async run(ctx: GateContext): Promise<string> {
      const storeArg = storeArgOf(ctx.options, { sqlite: true });
      const file = storeFileOf(storeArg, ctx.root);
      const embedder = embedderOf(embedArgOf(ctx.options, { fallback: DEFAULT_EMBED })).name;
      const site = ctx.options.get('--site') ?? PUBLIC_ROOT;
      const release = withSlash(ctx.options.get('--release') ?? RELEASE_BASE);
      const fail = (problem: string): string => {
        ctx.failLine(problem);
        return '';
      };

      const header = await fingerprintOf(fetchImpl, site, timeoutMs);
      if ('problem' in header) return fail(header.problem);
      const { fingerprint } = header;
      const name = assetName(embedder, fingerprint);
      const got = await download(fetchImpl, release, name, fingerprint, timeoutMs);
      if ('problem' in got) return fail(got.problem);
      const refused = await verify(fetchImpl, got.ok.url, name, got.ok.body, timeoutMs);
      if (refused !== null) return fail(refused);
      const problem = await install(file, ctx.root, storeArg, got.ok.body, name, embedder, fingerprint);
      if (problem !== null) return fail(problem);
      return `[rag-fetch] ${name} -> ${path.relative(ctx.root, file)} (${embedder}, corpus ${fingerprint.slice(0, FINGERPRINT_CHARS)})`;
    },
  };
}

export const spec: GateSpec = specOf((input, init) => fetch(input, init));

main(spec, import.meta.url);
