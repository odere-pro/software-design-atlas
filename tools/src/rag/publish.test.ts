/**
 * The store publisher in a sandbox: a store synced with the `hash` embedder
 * is copied to the asset name `assetName` gives, beside a checksum in
 * sha256sum format that the copy hashes to (exit 0). A store recording
 * another embedder or fingerprint, a store that is not one, a missing store
 * and a header with no fingerprint are findings that write nothing (exit 1);
 * a missing flag, a `file:` store and an unknown embedder are misuse (exit 2).
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { assetName, checksumOf } from './fetch.js';
import { spec } from './publish.js';
import { HEADER_FILE } from './rag.js';
import { sqliteStore } from './store.js';

const FP = 'abcdef0123456789'.repeat(4);
const RAG = 'site/dist/rag';
const ARGS = ['--store', 'sqlite:tmp/rag.sqlite', '--embed', 'hash', '--out', 'tmp/publish'];
const NAME = assetName('hash', FP);

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  sb.write(`${RAG}/${HEADER_FILE}`, JSON.stringify({ fingerprint: FP }));
});
afterEach(() => sb.cleanup());

/** A store at tmp/rag.sqlite that records `embedder` (none when null) and `fingerprint`. */
async function makeStore(embedder: string | null, fingerprint: string | null): Promise<void> {
  const file = sb.write('tmp/rag.sqlite', '');
  fs.rmSync(file);
  const store = sqliteStore(file);
  if (embedder === null) await store.state();
  else await store.reset(embedder);
  await store.setFingerprint(fingerprint);
  await store.close();
}

describe('rag-publish', () => {
  it('copies the store under the asset name beside a checksum it hashes to', async () => {
    await makeStore('hash', FP);
    const r = await sb.run(spec, ARGS);
    expectPass(r);
    expect(r.out).toContain(`tmp/publish/${NAME}`);
    const bytes = fs.readFileSync(`${sb.dir}/tmp/publish/${NAME}`);
    expect(bytes.equals(fs.readFileSync(`${sb.dir}/tmp/rag.sqlite`))).toBe(true);
    const sum = sb.read(`tmp/publish/${NAME}.sha256`);
    expect(sum).toBe(`${createHash('sha256').update(bytes).digest('hex')}  ${NAME}\n`);
    expect(checksumOf(sum, NAME)).not.toBeNull();
  });

  it('refuses a store recording another embedder or fingerprint, and writes nothing', async () => {
    await makeStore('other', FP);
    expectFail(await sb.run(spec, ARGS), 'records embedder other');
    await makeStore('hash', '0'.repeat(64));
    expectFail(await sb.run(spec, ARGS), 'nothing is published');
    await makeStore('hash', null);
    expectFail(await sb.run(spec, ARGS), 'fingerprint none');
    await makeStore(null, FP);
    expectFail(await sb.run(spec, ARGS), 'records embedder none');
    expect(sb.exists('tmp/publish')).toBe(false);
  });

  it('refuses a missing store, a file that is not a store and a header with no fingerprint', async () => {
    expectFail(await sb.run(spec, ARGS), 'no store at tmp/rag.sqlite');
    sb.write('tmp/rag.sqlite', 'this is not a database file at all, just text');
    expectFail(await sb.run(spec, ARGS), 'is not a RAG store');
    sb.write(`${RAG}/${HEADER_FILE}`, '{}');
    expectFail(await sb.run(spec, ARGS), 'names no fingerprint');
    expect(sb.exists('tmp/publish')).toBe(false);
  });

  it('is misuse without --store or --out, with a file: store or with an unknown embedder', async () => {
    expectMisuse(await sb.run(spec, ['--out', 'tmp/publish']));
    expectMisuse(await sb.run(spec, ['--store', 'sqlite:tmp/rag.sqlite']));
    expectMisuse(await sb.run(spec, ['--store', 'file:tmp/rag.json', '--out', 'tmp/publish']));
    expectMisuse(await sb.run(spec, ['--store', 'sqlite:tmp/rag.sqlite', '--out', 'x', '--embed', 'nope:x']));
  });
});
