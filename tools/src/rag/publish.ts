/**
 * The store publisher: puts a synced SQLite store and its checksum where the
 * nightly run uploads them, under the one name `make rag-fetch` looks for.
 * Unregistered: a tool make runs (`make rag-publish`), not a check gate,
 * though it keeps the gate contract (tools/src/lib/gate.ts).
 *
 *     node_modules/.bin/tsx tools/src/rag/publish.ts --store sqlite:tmp/rag.sqlite --out tmp/publish [--embed ollama:nomic-embed-text] [--rag site/dist/rag]
 *
 * The asset name comes from `assetName` in fetch.ts, the same function the
 * fetch calls, so the publisher and the consumer cannot disagree about it.
 * The store must record the embedder `--embed` names (default DEFAULT_EMBED)
 * and the fingerprint of `<rag dir>/rag.json`; a store that records another,
 * or a header with no fingerprint, is a finding (exit 1) and nothing is
 * written. Otherwise `<out>/<asset>` is a copy of the store and
 * `<out>/<asset>.sha256` holds its checksum in the `sha256sum` format
 * (`<hex>  <asset>`), and both paths are printed. Only a `sqlite:` store is
 * accepted. A missing flag, a `file:` store or an unknown embedder is misuse
 * (exit 2). It uploads nothing: the workflow does that with `gh`.
 */

import fs from 'node:fs';
import path from 'node:path';

import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { embedderOf } from './embed.js';
import { assetName } from './fetch.js';
import { HEADER_FILE, RAG_DIR } from './rag.js';
import { checkRecorded, DEFAULT_EMBED, embedArgOf, FINGERPRINT_CHARS, headerFingerprint, messageOf, sha256Hex, storeArgOf } from './setup.js';
import { openStore, storeFileOf } from './store.js';

/** The fingerprint `<rag dir>/rag.json` names, or null when the file is absent, not JSON or names none. */
function wantedOf(ragDir: string): string | null {
  try {
    return headerFingerprint(ragDir).fingerprint;
  } catch {
    // headerFingerprint throws a UsageError alone; here a bad header is a finding, not misuse.
    return null;
  }
}

/** The finding when the store at `file` does not record `embedder` and `wanted`, or is no store; null when it does. */
async function mismatchOf(storeArg: string, root: string, file: string, embedder: string, wanted: string): Promise<string | null> {
  const store = openStore(storeArg, root);
  try {
    const r = await checkRecorded(store, embedder);
    const fp = await store.fingerprint();
    if (r.ok && fp === wanted) return null;
    return `the store records embedder ${r.recorded ?? 'none'} and fingerprint ${fp?.slice(0, FINGERPRINT_CHARS) ?? 'none'}, not ${embedder} and ${wanted.slice(0, FINGERPRINT_CHARS)}; nothing is published`;
  } catch (e) {
    return `${path.relative(root, file)} is not a RAG store: ${messageOf(e)}`;
  } finally {
    await store.close();
  }
}

/** The rag-publish program, run through the gate contract. */
export const spec: GateSpec = {
  name: 'rag-publish',
  usage: 'usage: rag-publish --store sqlite:<path> --out <dir> [--embed ollama:<model>|openai-compatible:<model>] [--rag site/dist/rag]',
  options: ['--store', '--out', '--embed', '--rag'],
  async run(ctx: GateContext): Promise<string> {
    const storeArg = storeArgOf(ctx.options, { sqlite: true });
    const outArg = ctx.options.get('--out');
    if (outArg === undefined) throw new UsageError('--out is required, as in --out tmp/publish');
    const embedder = embedderOf(embedArgOf(ctx.options, { fallback: DEFAULT_EMBED })).name;
    const file = storeFileOf(storeArg, ctx.root);
    const ragDir = path.resolve(ctx.root, ctx.options.get('--rag') ?? path.join('site', 'dist', RAG_DIR));
    const outDir = path.resolve(ctx.root, outArg);

    const wanted = wantedOf(ragDir);
    if (wanted === null) {
      ctx.failLine(`${HEADER_FILE} in the corpus directory is missing or names no fingerprint; build the corpus with make rag`);
      return '';
    }
    if (!fs.existsSync(file)) {
      ctx.failLine(`no store at ${path.relative(ctx.root, file)}; sync one with make rag-sync`);
      return '';
    }
    const problem = await mismatchOf(storeArg, ctx.root, file, embedder, wanted);
    if (problem !== null) {
      ctx.failLine(problem);
      return '';
    }

    const name = assetName(embedder, wanted);
    fs.mkdirSync(outDir, { recursive: true });
    const asset = path.join(outDir, name);
    fs.copyFileSync(file, asset);
    fs.writeFileSync(`${asset}.sha256`, `${sha256Hex(fs.readFileSync(asset))}  ${name}\n`);
    return `[rag-publish] ${path.relative(ctx.root, asset)} and ${path.relative(ctx.root, asset)}.sha256 (${embedder}, corpus ${wanted.slice(0, FINGERPRINT_CHARS)})`;
  },
};

main(spec, import.meta.url);
