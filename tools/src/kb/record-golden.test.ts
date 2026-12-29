import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { contractSchemas, schemaUrl } from '../contract/contract.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { formatFinding } from '../lib/json-schema.js';
import { serialize } from '../lib/kb-record.js';
import { makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';

import { Corpus } from './corpus.js';
import { recordOf } from './record.js';

const UPDATE = (process.env['KB_GOLDEN'] ?? '') === 'update';

const GOLDEN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'golden');

const IDS = ['breaker', 'retry', 'queue', 'storm', 'loop', 'steady', 'quick', 'boundary', 'shortener', 'queues', 'validators', 'brokers'];

const goldenFile = (dir: string, id: string): string => path.join(dir, `record.${id}.json`);

function holdToGolden(dir: string, id: string, text: string, update: boolean): void {
  const file = goldenFile(dir, id);
  if (update) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, text);
    return;
  }
  if (!fs.existsSync(file)) throw new Error(`no golden for ${id}: ${file} is missing; write it with KB_GOLDEN=update`);
  expect(text.split('\n')).toEqual(fs.readFileSync(file, 'utf8').split('\n'));
}

let sb: Sandbox;
let corpus: Corpus;
beforeAll(() => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  corpus = new Corpus(sb.dir);
});
afterAll(() => sb.cleanup());

describe('the golden records', () => {
  it('cover every page of the fixture tree, and the folder holds no other', () => {
    expect(corpus.listing.map((p) => p.slug).sort()).toEqual([...IDS].sort());
    if (!UPDATE) {
      expect(fs.readdirSync(GOLDEN_DIR).filter((f) => f.startsWith('record.')).sort()).toEqual(IDS.map((id) => `record.${id}.json`).sort());
    }
  });

  it.each(IDS)('serialises %s byte for byte as its golden', (id) => {
    holdToGolden(GOLDEN_DIR, id, serialize(recordOf(corpus, id)), UPDATE);
  });

  it('fails on a missing golden', () => {
    const empty = makeSandbox();
    try {
      expect(() => holdToGolden(empty.dir, 'breaker', serialize(recordOf(corpus, 'breaker')), false)).toThrow(/no golden for breaker: .*record\.breaker\.json is missing/);
      holdToGolden(empty.dir, 'breaker', serialize(recordOf(corpus, 'breaker')), true);
      expect(() => holdToGolden(empty.dir, 'breaker', serialize(recordOf(corpus, 'breaker')), false)).not.toThrow();
    } finally {
      empty.cleanup();
    }
  });

  it('fails on a golden that differs by one character, naming the line', () => {
    const odd = makeSandbox();
    try {
      const text = serialize(recordOf(corpus, 'retry'));
      holdToGolden(odd.dir, 'retry', text.replace('"id": "retry"', '"id": "retri"'), true);
      expect(() => holdToGolden(odd.dir, 'retry', text, false)).toThrow();
    } finally {
      odd.cleanup();
    }
  });

  it('write each golden as serialize does: two-space JSON, keys in order, one newline at the end', () => {
    for (const id of IDS) {
      const text = fs.readFileSync(goldenFile(GOLDEN_DIR, id), 'utf8');
      expect(serialize(JSON.parse(text) as unknown) === text, id).toBe(true);
      expect(text.endsWith('}\n') && !text.endsWith('\n\n'), id).toBe(true);
    }
  });

  it('every golden validates against kb-record-1 (closed)', () => {
    const schemas = contractSchemas(REPO_ROOT, { closed: true });
    for (const id of IDS) {
      const record = JSON.parse(fs.readFileSync(goldenFile(GOLDEN_DIR, id), 'utf8')) as unknown;
      expect(schemas.validate(schemaUrl('kb-record-1'), record).map(formatFinding), id).toEqual([]);
    }
  });
});
