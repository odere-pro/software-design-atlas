/**
 * The published-store fetch: downloads the SQLite store the nightly run
 * publishes (.github/workflows/rag-nightly.yml) for the corpus the site
 * serves, so a consumer embeds only its queries. Unregistered: a tool make
 * runs (`make rag-fetch`), not a check gate, though it keeps the gate
 * contract (tools/src/lib/gate.ts).
 *
 *     node_modules/.bin/tsx tools/src/rag/fetch.ts --store sqlite:tmp/rag.sqlite [--embed ollama:nomic-embed-text] [--site <url>] [--release <url>]
 *
 * It reads `<site>/rag/rag.json`, takes its `fingerprint` and names the
 * asset `rag-<embedder slug>-<first 12 hex of the fingerprint>.sqlite`: the
 * embedder's name lower-cased with every run of other characters as one `-`.
 * The fingerprint is the join key, so the asset it names was synced from
 * exactly the corpus the site serves. `--site` defaults to the published
 * site, `--release` to the repository's latest-release download base, and
 * `--embed` to DEFAULT_EMBED in embed.ts.
 *
 * The network is not trusted. Every request times out after
 * FETCH_TIMEOUT_MS. A body over MAX_STORE_BYTES is refused, by its
 * `content-length` before a byte is read and by the running total while it
 * streams, so a header that lies does not help. The asset's sha256 is read
 * from `<asset url>.sha256` (the `sha256sum` format, `<hex>  <file name>`, or
 * a bare hex, as `make rag-publish` writes it) and the body must hash to it;
 * a missing or different checksum is a finding. Only a verified body is
 * written, so nothing unverified is ever opened as a database.
 *
 * The verified body goes to a temporary file beside the store, `<store>.download`,
 * which is opened as a store and must record the embedder asked for and the
 * fingerprint read, and when it records its model's digest, the local model
 * must be at that digest too. Only then is it renamed over the store, under
 * the store's lock (lock.ts), so a failed, interrupted or mismatched download
 * leaves the store it found and a running reindex or rag-sync never loses a
 * write; a lock another holds is a finding and the store is left as it was.
 * The temporary file is removed whatever the outcome, since a store that
 * does not match would answer from another corpus or another model, and the
 * mismatch is a finding.
 *
 * An asset that does not exist (404) is a finding that says the keyword lane
 * answers until the nightly run publishes one. A rag.json that is
 * unreachable, not JSON or without a fingerprint is a finding too. Only a
 * `sqlite:` store is accepted: the published asset is a SQLite database.
 */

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

/** Where the repository's latest release serves its assets. */
export const RELEASE_BASE = `${REPO_URL}/releases/latest/download`;

/** How long one request may take, in milliseconds, before it is abandoned. */
export const FETCH_TIMEOUT_MS = 60_000;

/** The largest body a request may deliver, in bytes (256 MiB); a larger one is refused. */
export const MAX_STORE_BYTES = 256 * 1024 * 1024;

/** The asset name for an embedder and a corpus fingerprint. */
export function assetName(embedder: string, fingerprint: string): string {
  const slug = embedder.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `rag-${slug}-${fingerprint.slice(0, FINGERPRINT_CHARS)}.sqlite`;
}

/** `base` with exactly one trailing slash, so a relative name joins under it. */
const withSlash = (base: string): string => (base.endsWith('/') ? base : `${base}/`);

/** A response's body as bytes, or the failure that stopped the request, so one try/catch serves both calls. */
type Got = { readonly status: number; readonly body: Uint8Array } | { readonly error: string };

/**
 * One request, bounded in time and size. The header and the stream are both
 * held to `MAX_STORE_BYTES`; a refusal is an `error` naming the limit, never
 * a path.
 */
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

/** The sha256 a checksum file gives for `name`: `<hex>  <name>` or a bare hex; null for anything else, including another file's name. */
export function checksumOf(text: string, name: string): string | null {
  const m = /^([0-9a-fA-F]{64})(?:[ \t]+\*?(\S+))?\s*$/.exec(text.trim());
  if (m === null || (m[2] !== undefined && m[2] !== name)) return null;
  return m[1]!.toLowerCase();
}

/** The corpus fingerprint `<site>/rag/rag.json` names, or the finding that says why it names none. */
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

/** Remove a store file and the write-ahead files SQLite keeps beside it; a file that is absent is no error. */
function removeStore(file: string): void {
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
}

/** What a step answers: its value, or the finding that stops the run. */
type Step<T> = { readonly ok: T } | { readonly problem: string };

/** Download the asset `name` from `release`: its bytes on HTTP 200, the finding otherwise (a 404 names the keyword lane). */
async function download(fetchImpl: typeof fetch, release: string, name: string, fingerprint: string, timeoutMs: number): Promise<Step<{ url: string; body: Uint8Array }>> {
  const url = new URL(name, release).href;
  const got = await get(fetchImpl, url, timeoutMs);
  if ('error' in got) return { problem: `${name} did not download: ${got.error}` };
  if (got.status === 404) return { problem: `no published store for corpus ${fingerprint.slice(0, FINGERPRINT_CHARS)}; the keyword lane answers until the nightly run publishes one` };
  if (got.status !== 200) return { problem: `${name} answered HTTP ${String(got.status)}` };
  return { ok: { url, body: got.body } };
}

/** The finding when `body` does not hash to the sha256 at `<url>.sha256`, null when it does. */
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

/**
 * The finding when the store file `temp` does not record `embedder` and
 * `fingerprint`, or records a digest the local model is not at; null when it
 * matches. `storeArg` names it in a store error, as the live store would be.
 */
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

/**
 * Write the verified body beside the store as `<file>.download`, check it as
 * a store, and only when it matches rename it over the store under the
 * store's lock, named relative to `root`; a lock another holds is the
 * refusal's message and the store is left as it was. The temporary file and
 * its SQLite side files are removed whatever the outcome.
 */
async function install(file: string, root: string, storeArg: string, body: Uint8Array, name: string, embedder: string, fingerprint: string): Promise<string | null> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.download`;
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

/** The fetch program over a `fetch` and a request timeout, so a test answers without a network. */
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

/** The rag-fetch program, over the global `fetch` as it is at call time. */
export const spec: GateSpec = specOf((input, init) => fetch(input, init));

main(spec, import.meta.url);
