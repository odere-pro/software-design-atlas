import fs from 'node:fs';
import path from 'node:path';

import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { embedderOf } from './embed.js';
import { assetName } from './fetch.js';
import { HEADER_FILE, RAG_DIR } from './rag.js';
import { checkRecorded, DEFAULT_EMBED, embedArgOf, FINGERPRINT_CHARS, headerFingerprint, messageOf, sha256Hex, storeArgOf } from './setup.js';
import { openStore, storeFileOf } from './store.js';

function wantedOf(ragDir: string): string | null {
  try {
    return headerFingerprint(ragDir).fingerprint;
  } catch {
    return null;
  }
}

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
