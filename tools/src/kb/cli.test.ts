/**
 * kb.mjs v2 end to end over the fixture tree (`writeKbFixture` in
 * tools/src/lib/fixtures.ts): every read command, text and --json, the
 * argument rules and the failures, driven in-process through `run`. The real
 * tree is write-tree.test.ts's, for the writers, and relevance.test.ts's, for
 * `find`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { writeKbFixture, writeRecordFixture } from '../lib/fixtures.js';
import { fingerprint, serialize } from '../lib/kb-record.js';
import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { hashEmbedder } from '../rag/embed.js';
import { ragOf } from '../rag/rag.js';
import { fileStore } from '../rag/store.js';
import { sync } from '../rag/sync.js';

import { main, quietOnClose, run } from './cli.js';
import { Corpus } from './corpus.js';
import { today } from './data.js';
import { BRIEF_MATCHES, BRIEF_MAX, FIND_LIMIT, FIND_MAX, publishedOps } from './ops.js';
import { graphOf, recordOf } from './record.js';
import { CLI_COMMANDS, helpText, specText, usageLine } from './spec.js';

let sb: Sandbox;
let root: string;

beforeAll(() => {
  sb = makeSandbox();
  root = sb.dir;
  writeKbFixture(root);
});
afterAll(() => sb.cleanup());

interface Ran {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

async function kb(at: string | Corpus, ...argv: string[]): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, at);
  return { code, out: out.join('\n'), err: err.join('\n') };
}
/** The hits of a `find --json` envelope. */
const hits = (out: string): { id: string; why: string | null }[] => (JSON.parse(out) as { hits: { id: string; why: string | null }[] }).hits;

const json = async (...argv: string[]): Promise<Record<string, unknown>> => {
  const r = await kb(root, ...argv, '--json');
  expect(r.code, r.err).toBe(0);
  return JSON.parse(r.out) as Record<string, unknown>;
};

describe('the surface', () => {
  it('prints the usage with no command, and exits 0', async () => {
    const r = await kb(root);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Reading:');
    expect(r.out).toContain('kb.mjs get <id> [--block <a,b>]');
    expect(r.out).not.toContain('register');
  });

  it('names a command it does not know in one line on stderr, prints nothing on stdout, and exits 2', async () => {
    const expected = {
      code: 2,
      out: '',
      err: 'unknown command: frobnicate. The commands are find, get, brief, related, backlinks, refs, ls, validate, record, graph, resolve, doc, spec, set, wild, production, explain, examples, usecases, link, unlink, new, reindex; kb.mjs with no command prints the usage',
    };
    expect(await kb(root, 'frobnicate')).toEqual(expected);
    expect(await kb(root, 'frobnicate', '--json')).toEqual(expected);
    expect(await kb(root, '--json', 'frobnicate', 'breaker')).toEqual(expected);
  });

  it('prints a command\'s help on --help or -h, before its flags are checked, and exits 0 with nothing on stderr', async () => {
    for (const argv of [['find', '--help'], ['find', 'x', '--nope', '-h'], ['spec', '--help'], ['link', '-h']]) {
      const r = await kb(root, ...argv);
      expect(r, argv.join(' ')).toEqual({ code: 0, out: helpText(argv[0] as string), err: '' });
    }
  });

  it('prints the operation table with spec: as text, and as the published object with --json', async () => {
    expect(await kb(root, 'spec')).toEqual({ code: 0, out: specText(), err: '' });
    const r = await kb(root, 'spec', '--json');
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual({ operations: publishedOps() });
  });

  it('knows no command by what every object inherits', async () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(await kb(root, name), name).toMatchObject({ code: 2, out: '', err: expect.stringContaining(`unknown command: ${name}.`) });
    }
  });

  it('prints the usage, with its exit codes, on stdout with no command, and exits 0', async () => {
    for (const argv of [[], ['--json'], ['--diagrams']]) {
      const r = await kb(root, ...argv);
      expect(r.code).toBe(0);
      expect(r.err).toBe('');
      expect(r.out).toContain('Reading:');
      expect(r.out).toContain('Exit codes:\n  0  done');
    }
  });

  it('has a handler for every command its surface lists', async () => {
    for (const c of CLI_COMMANDS) {
      const r = await kb(root, c.name, '--no-such-flag');
      expect(r.err, c.name).toMatch(/^unknown flag --no-such-flag\./);
      expect(r.code, c.name).toBe(2);
    }
  });

  it('hands a write command to its writer, which refuses a page the converter stamped', async () => {
    const own = makeSandbox();
    try {
      writeKbFixture(own.dir);
      const page = 'docs/patterns/distributed/resilience/breaker.md';
      own.write(page, own.read(page).replace('a converter from', 'tools/src/migrate/html-to-md.ts from'));
      const before = own.snapshot();
      const r = await kb(own.dir, 'set', 'breaker', '--favourite', 'false');
      expect(r).toEqual({
        code: 1,
        out: '',
        err: `${page} is generated by tools/src/migrate/html-to-md.ts from site/x.html (its stamp says so): edit site/x.html, then run make gen`,
      });
      expect(own.snapshot()).toEqual(before);
    } finally {
      own.cleanup();
    }
  });

  it('dates a data file with today when the caller names no day', async () => {
    const own = makeSandbox();
    try {
      writeKbFixture(own.dir);
      const r = await kb(own.dir, 'link', 'queue', 'combines-with', 'retry');
      expect(r.code, r.err).toBe(0);
      expect((JSON.parse(own.read('docs/data/relations.json')) as { updated: string }).updated).toBe(today());
    } finally {
      own.cleanup();
    }
  });

  it('refuses register and level, which are retired, as misuse', async () => {
    const r = await kb(root, 'register', 'breaker', 'x', 'advanced');
    expect(r.code).toBe(2);
    expect(r.err).toContain('register is retired');
    expect(await kb(root, 'level', 'breaker', 'x', 'advanced')).toEqual({ code: 2, out: '', err: 'reading levels were retired: a page reads at one depth' });
  });

  it('refuses a --level flag, whatever its value or none, before anything else', async () => {
    for (const value of [['guru'], ['basic'], []]) {
      const r = await kb(root, 'get', 'breaker', '--level', ...value);
      expect(r).toEqual({ code: 2, out: '', err: '--level is gone: reading levels were retired, a page reads at one depth' });
    }
    expect((await kb(root, '--level', 'basic')).code).toBe(2);
  });

  it('names an unknown id, with the ids that contain it', async () => {
    const r = await kb(root, 'get', 'break');
    expect(r.code).toBe(1);
    expect(r.err).toBe('unknown id: break\ndid you mean: breaker');
    expect((await kb(root, 'get', 'zzz')).err).toBe('unknown id: zzz');
  });

  it('exits 2, as misuse, on a command that needs an id and is given none', async () => {
    for (const cmd of ['get', 'related', 'backlinks', 'refs', 'set', 'wild', 'production', 'explain']) {
      for (const extra of [[], ['--json']]) {
        // An operation is refused in the table's words, as the servers refuse the tool call; the rest by the corpus.
        const err = cmd === 'get' || cmd === 'related' ? 'missing argument "id"' : 'unknown id: (none given)';
        expect(await kb(root, cmd, ...extra), cmd).toEqual({ code: 2, out: '', err });
      }
    }
  });

  it('holds an operation\'s flags and words to the table\'s rules, as the servers hold a tool call: exit 2 in the table\'s words', async () => {
    expect(await kb(root, 'find', 'x', '--kind', 'Pattern')).toEqual({ code: 2, out: '', err: '"kind" is lower-case letters, digits and hyphens, not starting with a hyphen' });
    expect(await kb(root, 'get', 'Breaker')).toEqual({ code: 2, out: '', err: '"id" is lower-case letters, digits and hyphens, not starting with a hyphen' });
    expect(await kb(root, 'get', 'breaker', 'extra')).toEqual({ code: 2, out: '', err: '"id" is lower-case letters, digits and hyphens, not starting with a hyphen' });
    expect(await kb(root, 'brief', 'x', '--theme', 'x'.repeat(129))).toEqual({ code: 2, out: '', err: '"theme" is at most 128 characters long' });
    expect(await kb(root, 'find', 'x'.repeat(2001))).toEqual({ code: 2, out: '', err: '"q" is at most 2000 characters long' });
    expect(await kb(root, 'find', '')).toEqual({ code: 2, out: '', err: '"q" is not empty' });
    expect(await kb(root, 'ls', '--tag', '-x')).toEqual({ code: 2, out: '', err: '"tag" is lower-case letters, digits and hyphens, not starting with a hyphen' });
    // A repeated flag keeps its last value, and --fields is read as the HTTP server reads it: split at commas, each item trimmed, empty items dropped.
    expect(await kb(root, 'find', 'x', '--kind', 'Pattern', '--kind', 'pattern')).toMatchObject({ code: 0 });
    expect(Object.keys(hits((await kb(root, 'find', 'kafka', '--fields', 'name, tags', '--json')).out)[0] as object)).toEqual(['id', 'kind', 'essence', 'why', 'doc', 'name', 'tags']);
    expect(Object.keys(hits((await kb(root, 'find', 'kafka', '--fields', ',name,', '--json')).out)[0] as object)).toEqual(['id', 'kind', 'essence', 'why', 'doc', 'name']);
    expect(Object.keys(hits((await kb(root, 'find', 'kafka', '--fields', '', '--json')).out)[0] as object)).toEqual(['id', 'kind', 'essence', 'why', 'doc']);
  });

  it('exits 2 when a writer’s call is malformed: short of a positional or a required flag, or a flag value of the wrong form', async () => {
    const before = sb.snapshot();
    for (const argv of [['link'], ['link', 'breaker'], ['link', 'breaker', 'combines-with']]) {
      const r = await kb(root, ...argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.out).toBe('');
      expect(r.err).toMatch(/^usage: kb\.mjs link <from> <verb> <to> /);
    }
    expect(await kb(root, 'unlink', 'breaker')).toEqual({ code: 2, out: '', err: `usage: ${usageLine('unlink')}` });
    for (const argv of [['new', '--kind', 'hazard', '--name', 'X'], ['new', 'x', '--kind', 'hazard'], ['new', 'x', '--name', 'X']]) {
      const r = await kb(root, ...argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.err, argv.join(' ')).toMatch(/^usage: kb\.mjs new <id> --kind /);
    }
    expect(await kb(root, 'set', 'quick')).toEqual({ code: 2, out: '', err: 'nothing to set — pass --aliases / --tags / --solves / --asks / --favourite / --essence' });
    // Text that is no JSON, JSON of the wrong shape, a word that is not true or false and a place that is not a number are the wrong form.
    expect(await kb(root, 'set', 'quick', '--aliases', '[x')).toMatchObject({ code: 2, out: '', err: expect.stringMatching(/^--aliases is not valid JSON: /) });
    expect(await kb(root, 'set', 'quick', '--aliases', '"x"')).toEqual({ code: 2, out: '', err: '--aliases: must be a JSON array' });
    expect(await kb(root, 'set', 'quick', '--favourite', 'yes')).toEqual({ code: 2, out: '', err: '--favourite: must be true or false' });
    expect(await kb(root, 'new', 'x', '--kind', 'hazard', '--name', 'X', '--order', '0')).toEqual({ code: 2, out: '', err: '--order: a place in the area, 1 or more' });
    for (const argv of [['wild', 'breaker'], ['production', 'breaker'], ['explain', 'breaker', '--text', 'a'], ['explain', 'breaker', '--example', 'b']]) {
      expect(await kb(root, ...argv), argv.join(' ')).toMatchObject({ code: 2, out: '' });
    }
    expect(sb.snapshot()).toEqual(before);
  });

  it('keeps exit 1 for a well-formed writer call the knowledge base refuses', async () => {
    const before = sb.snapshot();
    // A verb that is no verb, a page related to itself, a tag outside the vocabulary and a kind there is none of.
    const verb = await kb(root, 'link', 'breaker', 'loves', 'queue');
    expect(verb).toMatchObject({ code: 1, out: '' });
    expect(verb.err).toMatch(/^usage: kb\.mjs link <from> <verb> <to> /);
    expect(await kb(root, 'unlink', 'breaker', 'breaker')).toEqual({ code: 1, out: '', err: 'a page cannot relate to itself' });
    expect(await kb(root, 'set', 'quick', '--tags', '["resilience","nope"]')).toMatchObject({ code: 1, out: '' });
    expect(await kb(root, 'new', 'x', '--kind', 'widget', '--name', 'X')).toMatchObject({ code: 1, out: '' });
    expect(sb.snapshot()).toEqual(before);
  });

  it('throws a crash in a writer rather than reporting it as a usage error', async () => {
    const broken = makeSandbox();
    try {
      writeKbFixture(broken.dir);
      broken.write('docs/data/content-model.json', '{"kinds": []}');
      await expect(kb(broken.dir, 'link')).rejects.toThrow(TypeError);
      await expect(kb(broken.dir, 'link', 'a', 'b', 'c')).rejects.toThrow(TypeError);
    } finally {
      broken.cleanup();
    }
  });

  it('rethrows what is not a lookup failure', async () => {
    const broken = makeSandbox();
    try {
      writeKbFixture(broken.dir);
      broken.write('docs/data/content-model.json', '{"kinds": []}');
      await expect(kb(broken.dir, 'ls')).rejects.toThrow(TypeError);
    } finally {
      broken.cleanup();
    }
  });

  it('reports a data file it cannot read as a failed lookup', async () => {
    const broken = makeSandbox();
    try {
      writeKbFixture(broken.dir);
      broken.write('docs/data/site-structure.json', '[]');
      expect((await kb(broken.dir, 'ls')).err).toBe('docs/data/site-structure.json is not a JSON object');
      broken.write('docs/data/site-structure.json', '{');
      expect((await kb(broken.dir, 'ls')).err).toMatch(/^cannot read docs\/data\/site-structure.json: /);
    } finally {
      broken.cleanup();
    }
  });
});

describe('get', () => {
  it('prints the whole page: the header, then every block', async () => {
    const r = await kb(root, 'get', 'breaker');
    expect(r.code).toBe(0);
    expect(r.out.split('\n').slice(0, 5)).toEqual([
      '# Breaker  [breaker]',
      'pattern · distributed · distributed-resilience',
      'essence: The breaker page',
      'path: patterns/distributed/resilience/breaker.html',
      'source: docs/patterns/distributed/resilience/breaker.md',
    ]);
    expect(r.out).toContain('\n## tradeoffs\n\nPROS\n- [tradeoffs-pro-1] Fails fast.\n- [tradeoffs-pro-2] Frees threads.\n\nCONS\n');
    expect(r.out).toContain('\n## relationships\n\nCombines with:\n- Retry [retry] — Retry transient errors\n\nPrevents:\n- Storm [storm] — Fails fast');
  });

  it('prints a band that is its own group once', async () => {
    expect((await kb(root, 'get', 'queue')).out.split('\n')[1]).toBe('pattern · messaging');
    expect((await kb(root, 'get', 'storm')).out.split('\n')[1]).toBe('hazard · hazard');
  });

  it('prints one block with no header', async () => {
    const r = await kb(root, 'get', 'breaker', '--block', 'variations');
    expect(r.out).toBe(
      '\n## variations\n\n- [variations-item-1] **Count-based**: Trip after N failures.\n\n- [variations-item-2] **Retry guarded**: Wraps a retry.\n- [variations-item-3] A plain variation with no name.',
    );
  });

  it('names the blocks a page has when asked for one it lacks', async () => {
    const r = await kb(root, 'get', 'quick', '--block', 'wild');
    expect(r.code).toBe(1);
    expect(r.err).toBe('no block "wild" on quick. has: description, explain, rationale, applying, overreach, relationships');
  });

  it('names no block after what every object inherits', async () => {
    for (const json of [[], ['--json']]) {
      const r = await kb(root, 'get', 'quick', '--block', 'constructor', ...json);
      expect(r).toEqual({ code: 1, out: '', err: 'no block "constructor" on quick. has: description, explain, rationale, applying, overreach, relationships' });
      // A name the table's block pattern does not take is a malformed call before it is a missing block.
      for (const name of ['toString', '__proto__', 'hasOwnProperty']) {
        expect(await kb(root, 'get', 'quick', '--block', name, ...json), name).toEqual({ code: 2, out: '', err: '"block" is block names of lower-case letters, digits and hyphens, joined by commas' });
      }
    }
  });

  it('keeps the mermaid source only with --diagrams', async () => {
    expect((await kb(root, 'get', 'breaker', '--block', 'structure')).out).toBe('\n## structure\n\n_How does the gate stop calls?_\n\n_The states._');
    const d = (await kb(root, 'get', 'breaker', '--block', 'structure', '--diagrams')).out;
    expect(d).toContain('```mermaid\nflowchart LR\n  A --> B\n');
  });

  it('prints every block whole: the explain paragraph and its example, the nested usage items, the empty relationships block', async () => {
    const blocks = (await json('get', 'breaker'))['blocks'] as Record<string, string>;
    expect(blocks['explain']).toMatch(/^Tune it against a slow dependency\. .*\n- \[explain-li-1\] Latency\. Every call pays for one extra hop\.\n- \[explain-li-2\] Upkeep\. .*\n\nEXAMPLE\n\nCheckout calls a fraud check/);
    expect(blocks['usage']).toContain('- [usage-when-1] You call a remote service.\n  - Nested detail one.\n  - Nested detail two.\n- [usage-when-2]');
    expect(Object.keys((await json('get', 'queue'))['blocks'] as object)).toContain('relationships');
  });

  it('prints the facts, the relations and the themes as JSON', async () => {
    const j = await json('get', 'breaker');
    expect(j).toMatchObject({
      id: 'breaker',
      name: 'Breaker',
      kind: 'pattern',
      band: 'distributed',
      group: 'distributed-resilience',
      essence: 'The breaker page',
      path: 'patterns/distributed/resilience/breaker.html',
      source: 'docs/patterns/distributed/resilience/breaker.md',
      relations: [
        { type: 'combines-with', verb: 'combines-with', to: 'retry', label: 'Combines with', note: 'Retry transient errors' },
        { type: 'prevents-hazard', verb: 'prevents-hazard', to: 'storm', label: 'Prevents', note: 'Fails fast' },
      ],
      themes: [{ id: 'steady', name: 'Steady', role: 'Stop hammering it', href: 'themes/steady.html' }],
    });
    expect(j).not.toHaveProperty('level');
    expect(j).not.toHaveProperty('levels');
  });

  it('adds the page’s metadata after its source, whole page or one block', async () => {
    const meta = {
      area: 'distributed-resilience',
      status: 'stable',
      owner: 'Test Owner',
      tags: ['resilience', 'latency'],
      aliases: ['CB', 'fuse'],
      solves: ['my threads hang on a dead dependency', 'one failing call, and the whole service falls'],
      favourite: true,
      route: '/patterns/distributed/resilience/breaker.html',
      markdown: '/patterns/distributed/resilience/breaker.md',
    };
    for (const argv of [['get', 'breaker'], ['get', 'breaker', '--block', 'usage']]) {
      const j = await json(...argv);
      expect(j, argv.join(' ')).toMatchObject(meta);
      const keys = Object.keys(j);
      expect(keys.slice(keys.indexOf('source'), keys.indexOf('blocks')), argv.join(' ')).toEqual(['source', ...Object.keys(meta)]);
    }
  });

  it('gives a page with none of its optional metadata empty arrays, false and empty strings', async () => {
    const bare = makeSandbox();
    try {
      writeKbFixture(bare.dir);
      bare.write('docs/principles/quick.md', bare.read('docs/principles/quick.md').replace(/^(owner|status|tags): .*\n/gm, ''));
      const j = JSON.parse((await kb(bare.dir, 'get', 'quick', '--json')).out) as Record<string, unknown>;
      expect(j).toMatchObject({ area: 'principles', status: '', owner: '', tags: [], aliases: [], solves: [], favourite: false, route: '/principles/quick.html', markdown: '/principles/quick.md' });
    } finally {
      bare.cleanup();
    }
  });

  it('dumps the writer-owned blocks in the writers’ own shape', async () => {
    const w = await json('get', 'breaker', '--block', 'wild');
    expect(w['items']).toEqual({
      wild: [
        { id: 'opossum', name: 'opossum', note: 'The Node breaker: <code>errorThresholdPercentage</code> &amp; more.' },
        { id: 'hystrix', name: 'Hystrix', note: 'The JVM one.', href: 'https://github.com/Netflix/Hystrix' },
        { id: 'bare', name: '', note: 'A bare example with no name.' },
      ],
    });
    const p = await json('get', 'breaker', '--block', 'production');
    expect(p['items']).toEqual({
      production: {
        knobs: [
          { label: 'Failure threshold', note: 'The count at which it opens (<code>failureRateThreshold</code>).' },
          { label: 'Window', note: 'Measured over time.' },
          { label: '', note: 'A knob with no label.' },
        ],
        signals: [{ label: 'State', note: 'Closed or open.' }],
        failures: [{ label: 'Flapping', note: 'Opens and closes.' }],
        checklist: [{ text: 'Every call has a timeout' }, { text: 'Operators can <strong>force</strong> it' }],
      },
    });
    const e = await json('get', 'breaker', '--block', 'explain');
    expect(e['items']).toEqual({
      explain: {
        text: expect.stringMatching(/^Tune it against a slow dependency\. /),
        costs: [
          { lead: 'Latency.', note: 'Every call pays for one extra hop.' },
          { lead: 'Upkeep.', note: 'Someone owns the counters and the thresholds.' },
        ],
        example: expect.stringMatching(/^Checkout calls a fraud check/),
      },
    });
    const x = await json('get', 'breaker', '--block', 'examples');
    expect((x['items'] as { examples: { good: unknown[]; bad: unknown[] } }).examples.good[0]).toEqual({
      lead: 'Trip on a rate',
      note: 'Open after half the calls in a 10 s window fail, so one slow call is noise.',
      sketch: { lang: 'typescript', code: 'const breaker = new Breaker({ errorRate: 0.5, windowMs: 10_000 });' },
    });
    const u = await json('get', 'breaker', '--block', 'usecases');
    expect((u['items'] as { usecases: unknown[] }).usecases[0]).toEqual({ lead: 'Payment gateway', note: 'Checkout fails fast while the card processor is down.' });
    // All five at once on the whole page; none on a block that is none of them.
    expect(Object.keys((await json('get', 'breaker'))['items'] as object)).toEqual(['wild', 'production', 'explain', 'examples', 'usecases']);
    expect(await json('get', 'breaker', '--block', 'usage')).not.toHaveProperty('items');
  });

  it('renders every construct of a design', async () => {
    const r = await kb(root, 'get', 'shortener');
    expect(r.out).toContain('- [requirements-nfr-1] Scale\n  - A million a day.\n  - Reads dominate.');
    expect(r.out).toContain('- [entities-li-1] Link — The mapping.\n\nLink table\n\n```sql\ncreate table link (code text primary key);\n```');
    expect(r.out).toContain('An API in front of a cache.\n| Component | Role |\n| API | Takes writes |\n| Cache | Serves reads |');
    expect(r.out).toContain('1 · CODES THAT NEVER COLLIDE → NFR: SCALE\n\nUse a counter.\n\nWhy hashing fails\n\nTwo links can share a hash.');
    expect(r.out).toContain('Serves reads');
  });

  it('prints a relationship row whose link names no page with no slug', async () => {
    const odd = makeSandbox();
    try {
      writeKbFixture(odd.dir);
      odd.write('docs/hazards/storm.md', odd.read('docs/hazards/storm.md').replace('(../patterns/distributed/resilience/breaker.md) — Fails fast', '(../patterns/gone.md) — Fails fast'));
      expect((await kb(odd.dir, 'get', 'storm', '--block', 'relationships')).out).toBe('\n## relationships\n\nMitigated by:\n- Breaker — Fails fast');
    } finally {
      odd.cleanup();
    }
  });

  it('renders a theme: tour steps, the decide table, sibling rows', async () => {
    const r = await kb(root, 'get', 'steady');
    expect(r.out).toContain('## tour\n\nBREAKER\n\nTrip open after enough failures.\n\nRETRY\n\nTry again, briefly.');
    expect(r.out).toContain('| Ride out a blip | Retry |');
    expect(r.out).toContain('## siblings\n\n- Loop — The other theme.\n- A sibling with no link.');
    // Kind is the folder: a theme filed in a designs tier is still a theme.
    expect((await json('get', 'loop'))['kind']).toBe('theme');
  });
});

describe('related', () => {
  it('groups the typed neighbours by label and names the themes', async () => {
    const r = await kb(root, 'related', 'breaker');
    expect(r.out).toBe(
      '# Breaker — 2 relations\n\nCombines with:\n  retry — Retry transient errors\nPrevents:\n  storm — Fails fast\n\nIn themes:\n  steady — Stop hammering it',
    );
    expect((await kb(root, 'related', 'storm')).out).toBe('# Storm — 1 relations\n\nMitigated by:\n  breaker — Fails fast');
  });

  it('prints an empty note without its dash, and the sides as JSON', async () => {
    const quiet = makeSandbox();
    try {
      writeKbFixture(quiet.dir);
      quiet.write('docs/data/relations.json', JSON.stringify({ relations: [{ a: 'quick', verb: 'combines-with', b: 'retry', note_a: '', note_b: '' }] }));
      expect((await kb(quiet.dir, 'related', 'quick')).out).toBe('# Quick — 1 relations\n\nCombines with:\n  retry');
    } finally {
      quiet.cleanup();
    }
    expect(JSON.parse((await kb(root, 'related', 'retry', '--json')).out)).toEqual([
      { type: 'combines-with', verb: 'combines-with', to: 'breaker', label: 'Combines with', note: 'Trip on sustained errors' },
    ]);
  });

  it('puts verb right after its alias type in every row, so a reader of either keeps working', async () => {
    const rows = JSON.parse((await kb(root, 'related', 'breaker', '--json')).out) as Record<string, string>[];
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) {
      expect(Object.keys(r)).toEqual(['type', 'verb', 'to', 'label', 'note']);
      expect(r['verb']).toBe(r['type']);
    }
  });
});

describe('ls and find listings', () => {
  it('lists every page of the seven kinds, by kind then reading order', async () => {
    const r = await kb(root, 'ls');
    const ids = r.out.split('\n').filter((l) => /^[a-z]/.test(l) && !l.includes('entries.')).map((l) => l.split(' ')[0]);
    expect(ids).toEqual(['breaker', 'retry', 'queue', 'storm', 'loop', 'steady', 'quick', 'shortener', 'queues', 'brokers']);
    expect(r.out).toContain('breaker                      The breaker page');
    expect(r.out.endsWith('\n10 entries.')).toBe(true);
  });

  it('refuses a filter no page could match, with the values there are, on every command that lists', async () => {
    const kinds = 'unknown kind: patterns\nthe kinds are: pattern, hazard, theme, principle, design, capability, comparison';
    for (const argv of [['ls'], ['find', 'queue'], ['find'], ['brief', 'queue']]) {
      expect(await kb(root, ...argv, '--kind', 'patterns'), argv.join(' ')).toEqual({ code: 1, out: '', err: kinds });
    }
    expect((await kb(root, 'ls', '--band', 'distribted')).err).toMatch(/^unknown band: distribted\nthe bands are: distributed, /);
    expect((await kb(root, 'ls', '--tag', 'resilient')).err).toMatch(/^unknown tag: resilient\nthe tags are: .*\bresilience\b/);
    // A kind with no page here is a kind all the same: the answer is that there is none.
    expect((await kb(root, 'ls', '--kind', 'hazard', '--band', 'distributed')).out).toMatch(/0 entries\.$/);
  });

  it('filters by band and kind, and prints the catalog rows as JSON', async () => {
    const rows = JSON.parse((await kb(root, 'ls', '--band', 'distributed', '--json')).out) as { id: string }[];
    expect(rows.map((r) => r.id)).toEqual(['breaker', 'retry']);
    expect(rows[0]).toEqual({
      id: 'breaker',
      name: 'Breaker',
      kind: 'pattern',
      band: 'distributed',
      essence: 'The breaker page',
      path: 'patterns/distributed/resilience/breaker.html',
      favourite: true,
      aliases: ['CB', 'fuse'],
      tags: ['resilience', 'latency'],
      solves: ['my threads hang on a dead dependency', 'one failing call, and the whole service falls'],
      hasExample: true,
      hasExplain: true,
    });
    expect(rows[1]).not.toHaveProperty('hasExample');
    // Reading order: the designs tier that files `loop` comes before the themes area.
    expect(JSON.parse((await kb(root, 'ls', '--kind', 'theme', '--json')).out).map((r: { id: string }) => r.id)).toEqual(['loop', 'steady']);
  });

  it('lists a page with no tags without a tags key, and never under a tag filter', async () => {
    const bare = makeSandbox();
    try {
      writeKbFixture(bare.dir);
      bare.write('docs/principles/quick.md', bare.read('docs/principles/quick.md').replace('tags: [resilience, latency]\n', ''));
      const rows = JSON.parse((await kb(bare.dir, 'ls', '--kind', 'principle', '--json')).out) as object[];
      expect(rows[0]).not.toHaveProperty('tags');
      expect((await kb(bare.dir, 'find', '--tag', 'latency')).out).not.toContain('quick');
    } finally {
      bare.cleanup();
    }
  });

  it('treats a find with filters and no query as a listing, and refuses one with neither as misuse', async () => {
    expect((await kb(root, 'find', '--tag', 'messaging')).out).toBe('queue                        The queue page\nqueues                       The queues page\n\n2 entries.');
    expect(JSON.parse((await kb(root, 'find', '--kind', 'hazard', '--json')).out)).toHaveLength(1);
    expect(JSON.parse((await kb(root, 'find', '--band', 'messaging', '--json')).out)).toHaveLength(1);
    expect(await kb(root, 'find')).toEqual({ code: 2, out: '', err: 'missing argument "q"' });
    // A query of no words is no query: with a filter it lists.
    expect((await kb(root, 'find', '', '--tag', 'messaging')).out).toBe((await kb(root, 'find', '--tag', 'messaging')).out);
  });
});

describe('find', () => {
  it('ranks by name and symptom, and shows the line that matched', async () => {
    const r = await kb(root, 'find', 'threads', 'hang', 'dependency');
    expect(r.code).toBe(0);
    expect(r.out.split('\n')[0]).toBe('breaker  (pattern/distributed)  — The breaker page');
    expect(r.out).toContain('    ↳ ');
    expect(r.out).toMatch(/\n\d+ match\(es\)\. Next: kb\.mjs get <id> \[--block usage\]$/);
  });

  it('answers an exact alias first, and caps the matches at --limit or --n', async () => {
    const j = hits((await kb(root, 'find', 'kafka', '--json')).out);
    expect(j[0]?.id).toBe('brokers');
    expect(hits((await kb(root, 'find', 'the', 'page', '--limit', '2', '--json')).out)).toHaveLength(2);
    expect(hits((await kb(root, 'find', 'the', 'page', '--n', '2', '--json')).out)).toHaveLength(2);
    // Given both, --limit wins.
    expect(hits((await kb(root, 'find', 'the', 'page', '--limit', '1', '--n', '3', '--json')).out)).toHaveLength(1);
  });

  it('caps find at 5 and brief at 3 when no limit is given, the operations\' defaults, and takes any whole number of 1 or more', async () => {
    const all = hits((await kb(root, 'find', 'the', 'page', '--n', '50', '--json')).out);
    expect(all.length).toBeGreaterThan(8);
    expect(hits((await kb(root, 'find', 'the', 'page', '--json')).out)).toHaveLength(FIND_LIMIT);
    expect((JSON.parse((await kb(root, 'brief', 'the', 'page', '--json')).out) as { matches: unknown[] }).matches).toHaveLength(BRIEF_MATCHES);
    expect(hits((await kb(root, 'find', 'the', 'page', '--n', '1', '--json')).out)).toHaveLength(1);
    expect(hits((await kb(root, 'find', 'the', 'page', '--n', '007', '--json')).out)).toHaveLength(7);
    expect((JSON.parse((await kb(root, 'brief', 'the', 'page', '--n', '10', '--json')).out) as { matches: unknown[] }).matches).toHaveLength(Math.min(10, all.length));
  });

  it('prints the atlas_find envelope with --json on the keyword lane, each hit with the facts --fields names', async () => {
    const e = JSON.parse((await kb(root, 'find', 'kafka', '--fields', 'name,tags', '--limit', '1', '--json')).out) as { hits: Record<string, unknown>[] };
    expect(e).toMatchObject({ lane: 'keyword', store: null, fallback: null, settings: null });
    expect(Object.keys(e.hits[0] as object)).toEqual(['id', 'kind', 'essence', 'why', 'doc', 'name', 'tags']);
    expect(await kb(root, 'find', 'kafka', '--fields', 'name,colour')).toEqual({ code: 2, out: '', err: '"fields" holds only name, band, path, tags, aliases, solves, passage, not "colour"' });
    expect(await kb(root, 'find', 'kafka', '--limit', '51')).toEqual({ code: 2, out: '', err: '"limit" is 50 or less' });
    expect(await kb(root, 'brief', 'kafka', '--limit', '11')).toEqual({ code: 2, out: '', err: '"limit" is 10 or less' });
  });

  it('refuses an --n that is not a whole number of 1 or more, as misuse, rather than reading it as no cap', async () => {
    // The table's words: --n is --limit, a whole number is written in digits, and the bounds are the operation's.
    const said: Readonly<Record<string, string>> = { '0': '"limit" is 1 or more', '-1': '"limit" is 1 or more', '99': '' };
    for (const n of ['0', 'abc', '-1', '2.5', '1e3', '', '+3', ' 3', '99']) {
      for (const cmd of ['find', 'brief']) {
        for (const extra of [[], ['--json']]) {
          const max = cmd === 'find' ? FIND_MAX : BRIEF_MAX;
          const err = said[n] === '' ? `"limit" is ${String(max)} or less` : (said[n] ?? '"limit" is an integer');
          expect(await kb(root, cmd, 'the', 'page', '--n', n, ...extra), `${cmd} --n "${n}"`).toEqual({ code: 2, out: '', err });
        }
      }
    }
    // A filter-only listing and a missing query read --n too: a typo there is still a typo.
    expect((await kb(root, 'find', '--tag', 'messaging', '--n', 'abc')).code).toBe(2);
    expect((await kb(root, 'brief', '--n', 'abc')).code).toBe(2);
  });

  it('refuses a flag it does not know, a flag with no value and a single-dash word, naming the fix', async () => {
    const r = await kb(root, 'find', '--jsno', 'circuit', 'breaker');
    expect(r).toEqual({ code: 2, out: '', err: 'unknown flag --jsno. This command takes --kind, --band, --limit, --lane, --fields, --tag, --n, --store, --embed, --json, --diagrams' });
    expect(await kb(root, 'find', 'the', 'page', '-n', '3')).toEqual({ code: 2, out: '', err: '-n is not a flag: flags start with two dashes, so write --n' });
    expect(await kb(root, 'find', 'the', 'page', '--tag')).toEqual({ code: 2, out: '', err: '--tag needs a value' });
    expect(await kb(root, 'find', 'the', '--tag', '--json')).toEqual({ code: 2, out: '', err: '--tag needs a value' });
    expect((await kb(root, 'get', 'breaker', '--block')).err).toBe('--block needs a value');
    expect((await kb(root, 'related', 'breaker', '--block', 'usage')).err).toBe('unknown flag --block. This command takes --json, --diagrams');
    expect((await kb(root, 'ls', '--theme', 'x')).err).toBe('unknown flag --theme. This command takes --kind, --band, --tag, --json, --diagrams');
  });

  it('refuses the same on a writer, before it reads a page, and leaves the tree as it was', async () => {
    const before = sb.snapshot();
    expect(await kb(root, 'set', 'breaker', '--favorite', 'true')).toEqual({
      code: 2,
      out: '',
      err: 'unknown flag --favorite. This command takes --aliases, --tags, --solves, --asks, --essence, --favourite, --reindex, --json, --diagrams',
    });
    expect((await kb(root, 'link', 'breaker', 'combines-with', 'queue', '--note')).err).toBe('--note needs a value');
    expect((await kb(root, 'explain', 'breaker', '--text', 'a', '-example', 'b')).err).toBe('-example is not a flag: flags start with two dashes, so write --example');
    expect(sb.snapshot()).toEqual(before);
  });

  it('says so when nothing matches', async () => {
    expect((await kb(root, 'find', 'zebra', 'unicorn')).out).toBe('no match for "zebra unicorn"');
  });

  it('searches every line of a page, and refuses a --level flag', async () => {
    const all = hits((await kb(root, 'find', 'seniors', '--json')).out);
    expect(all.map((n) => n.id)).toContain('breaker');
    expect((await kb(root, 'find', 'seniors', '--level', 'basic')).code).toBe(2);
  });

  it('cuts a long matched line at 150 characters', async () => {
    const long = makeSandbox();
    try {
      writeKbFixture(long.dir);
      const text = long.read('docs/principles/quick.md').replace('Faults stay near their cause.', `Faults stay near their cause ${'and zebras roam '.repeat(12)}.`);
      long.write('docs/principles/quick.md', text);
      const r = await kb(long.dir, 'find', 'zebras');
      expect(r.out).toMatch(/↳ Faults stay near .{120,}…\n/);
    } finally {
      long.cleanup();
    }
  });
});

describe('find on the hybrid lane', () => {
  let box: Sandbox;
  const STORE = 'file:tmp/rag.json';
  /** One call over the record fixture with `env` as the process environment. */
  const at = async (env: NodeJS.ProcessEnv, ...argv: string[]): Promise<Ran> => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, box.dir, { env });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };

  beforeAll(async () => {
    box = makeSandbox();
    writeRecordFixture(box.dir);
    const set = ragOf(new Corpus(box.dir));
    const docs = set.rows.map((row, i) => ({ row, body: set.docs[i]?.body as string }));
    await sync({ docs, store: fileStore(path.join(box.dir, 'tmp/rag.json')), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint: set.header.fingerprint });
  });
  afterAll(() => box.cleanup());

  it('takes the hybrid lane when ATLAS_RAG_STORE names a store, printing the matches and one line naming the lane', async () => {
    const r = await at({ ATLAS_RAG_STORE: STORE }, 'find', 'zzyzx', 'qwvx', 'plugh', '--n', '3');
    expect(r.code, r.err).toBe(0);
    expect(r.err).toBe('');
    const lines = r.out.split('\n');
    expect(lines.filter((l) => /^\S+ {2}\(/.test(l))).toHaveLength(3);
    expect(lines.at(-2)).toBe('3 match(es). Next: kb.mjs get <id> [--block usage]');
    expect(lines.at(-1)).toBe(`lane: hybrid — store ${STORE} (hash), fresh; confidence-gated, k=10, weight=0.95, threshold=1.025, slot=2; fused with the vector ranking`);
    // With no store and no --lane, the same call is the keyword lane, with no lane line.
    const keyword = await at({}, 'find', 'zzyzx', 'qwvx', 'plugh');
    expect(keyword.out).toBe('no match for "zzyzx qwvx plugh"');
  });

  it('prints the atlas_find envelope with --json, each hit compact with its document', async () => {
    const r = await at({ ATLAS_RAG_STORE: STORE }, 'find', 'threads', 'hang', 'dependency', '--json', '--n', '2');
    const e = JSON.parse(r.out) as { lane: string; store: { fresh: boolean }; fallback: null; settings: string; hits: Record<string, unknown>[] };
    expect(Object.keys(e)).toEqual(['lane', 'store', 'fallback', 'settings', 'hits']);
    expect(e).toMatchObject({ lane: 'hybrid', store: { path: STORE, embedder: 'hash', fresh: true, staleDocs: 0 }, fallback: null });
    // The keyword lane is sure of its one page here, so the gate keeps its ranking.
    expect(e.hits.map((h) => h['id'])).toEqual(['breaker']);
    expect(Object.keys(e.hits[0] as object)).toEqual(['id', 'kind', 'essence', 'why', 'doc']);
    expect(e.hits[0]).toMatchObject({ id: 'breaker', why: 'A dependency stops answering and your threads wait.', doc: { id: expect.stringMatching(/^breaker\//) as string } });
  });

  it('falls back to the keyword lane on --lane hybrid with no store, saying why in the last line or in fallback', async () => {
    const r = await at({}, 'find', 'threads', 'hang', 'dependency', '--lane', 'hybrid');
    const keyword = await at({}, 'find', 'threads', 'hang', 'dependency');
    expect(r.code).toBe(0);
    expect(r.out).toBe(`${keyword.out}\nlane: keyword — fallback: the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set`);
    const failed = await at({}, 'find', 'threads', '--lane', 'hybrid', '--store', 'file:tmp/nothing.json');
    expect(failed.out.split('\n').at(-1)).toBe('lane: keyword — fallback: the hybrid lane failed: the store holds no vectors; fill it with make rag-sync');
    expect(failed.err).toContain('kb.mjs: the hybrid lane failed: file:tmp/nothing.json holds no vectors; fill it with make rag-sync');
    const e = JSON.parse((await at({}, 'find', 'zebra', 'unicorn', '--lane', 'hybrid', '--json')).out) as Record<string, unknown>;
    expect(e).toEqual({ lane: 'keyword', store: null, fallback: 'the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set', settings: null, hits: [] });
    expect((await at({}, 'find', 'zebra', 'unicorn', '--lane', 'hybrid')).out).toBe('no match for "zebra unicorn"\nlane: keyword — fallback: the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set');
  });

  it('lets --store beat ATLAS_RAG_STORE, --embed beat ATLAS_RAG_EMBED, and --lane keyword beat a store', async () => {
    const r = await at({ ATLAS_RAG_STORE: 'file:tmp/nothing.json' }, 'find', 'threads', '--store', STORE, '--json');
    expect(JSON.parse(r.out)).toMatchObject({ lane: 'hybrid', store: { path: STORE } });
    const embed = await at({ ATLAS_RAG_EMBED: 'hash' }, 'find', 'threads', '--store', STORE, '--embed', 'ollama:x', '--json');
    expect(JSON.parse(embed.out)).toMatchObject({ lane: 'keyword', fallback: 'the hybrid lane failed: the store records another embedder than the one asked for' });
    expect(embed.err).toContain(`the hybrid lane failed: ${STORE} holds hash vectors, not ATLAS_RAG_EMBED's ollama:x`);
    expect(JSON.parse((await at({ ATLAS_RAG_EMBED: 'hash' }, 'find', 'threads', '--store', STORE, '--json')).out)).toMatchObject({ lane: 'hybrid' });
    const keyword = await at({ ATLAS_RAG_STORE: STORE }, 'find', 'threads', '--lane', 'keyword', '--json');
    expect(JSON.parse(keyword.out)).toMatchObject({ lane: 'keyword', store: null, fallback: null });
  });

  it('reports a stale store as stale with the count of documents it lacks', async () => {
    const page = path.join(box.dir, 'docs/patterns/distributed/resilience/breaker.md');
    const before = fs.readFileSync(page, 'utf8');
    try {
      fs.writeFileSync(page, before.replace('A dependency stops answering and your threads wait.', 'A dependency stops answering and every thread waits.'));
      const r = await at({ ATLAS_RAG_STORE: STORE }, 'find', 'threads', 'hang', 'dependency');
      expect(r.out.split('\n').at(-1)).toMatch(new RegExp(`^lane: hybrid — store ${STORE} \\(hash\\), stale [1-9]\\d*; `));
    } finally {
      fs.writeFileSync(page, before);
    }
  });

  it('refuses a --lane other than keyword or hybrid as misuse, with or without a query', async () => {
    for (const argv of [['find', 'threads', '--lane', 'vector'], ['find', '--kind', 'pattern', '--lane', 'x'], ['find', 'threads', '--lane', 'x', '--json']]) {
      expect(await at({}, ...argv), argv.join(' ')).toEqual({ code: 2, out: '', err: '"lane" is one of keyword, hybrid' });
    }
  });

  it('reads no environment when run is handed none, so a store in the process env leaves it on the keyword lane', async () => {
    const before = process.env['ATLAS_RAG_STORE'];
    process.env['ATLAS_RAG_STORE'] = STORE;
    try {
      const out: string[] = [];
      expect(await run(['find', 'threads', '--json'], { out: (l) => out.push(l), err: () => undefined }, box.dir)).toBe(0);
      expect(JSON.parse(out.join('\n'))).toMatchObject({ lane: 'keyword', fallback: null });
    } finally {
      if (before === undefined) delete process.env['ATLAS_RAG_STORE'];
      else process.env['ATLAS_RAG_STORE'] = before;
    }
  });
});

describe('brief', () => {
  it('bundles the matches, the governing theme’s decide table and the top hits’ neighbours', async () => {
    const r = await kb(root, 'brief', 'dead', 'dependency', 'threads');
    expect(r.code).toBe(0);
    expect(r.out.startsWith('# brief: dead dependency threads\n\n## matches\n\nbreaker  (pattern/distributed)')).toBe(true);
    expect(r.out).toContain('\n## theme: steady — decide\n\n| If you need… | Reach for |');
    expect(r.out).toContain('\n## related: breaker\n\nCombines with:\n  retry — Retry transient errors');
    expect(r.out.endsWith('\nNext: kb.mjs get <id> --block usage|tradeoffs')).toBe(true);
  });

  it('gives the neighbours of exactly the top three hits that are not themes', async () => {
    const sizes: number[] = [];
    for (const q of [['dead', 'dependency', 'threads'], ['steady'], ['the', 'page'], ['breaker', 'retry', 'queue', '--kind', 'pattern'], ['queue', '--n', '2']]) {
      const b = JSON.parse((await kb(root, 'brief', ...q, '--json')).out) as { matches: { id: string; kind: string }[]; related: Record<string, unknown[]> };
      const want = b.matches.slice(0, 3).filter((m) => m.kind !== 'theme').map((m) => m.id);
      expect(Object.keys(b.related), q.join(' ')).toEqual(want);
      sizes.push(want.length);
    }
    // Fewer than three when a theme is among the top three or the list is short; none when all are themes.
    expect(sizes).toEqual([1, 0, 2, 3, 2]);
  });

  it('takes a theme among the hits, or the one named, as JSON', async () => {
    const hit = JSON.parse((await kb(root, 'brief', 'steady', '--json')).out) as { theme: { id: string }; related: object };
    expect(hit.theme.id).toBe('steady');
    expect(Object.keys(hit.related)).not.toContain('steady');
    const named = JSON.parse((await kb(root, 'brief', 'queue', '--theme', 'loop', '--json')).out) as { query: string; theme: { id: string; decide: string } };
    expect(named.query).toBe('queue');
    expect(named.theme).toEqual({ id: 'loop', decide: '| If you need… | Reach for |\n| Hold work | Queue |' });
  });

  it('answers no theme when none governs, and says so for a theme with no decide table', async () => {
    const none = JSON.parse((await kb(root, 'brief', 'brokers', 'kafka', '--json')).out) as { theme: unknown };
    expect(none.theme).toBeNull();
    const bare = makeSandbox();
    try {
      writeKbFixture(bare.dir);
      bare.write('docs/themes/loop.md', bare.read('docs/themes/loop.md').replace(/## When to reach for what[^]*?(?=## Related)/, ''));
      const r = await kb(bare.dir, 'brief', 'queue', '--theme', 'loop');
      expect(r.out).toContain('## theme: loop — decide\n\n(no decide block on this theme)');
    } finally {
      bare.cleanup();
    }
  });

  it('votes for the theme most of the top hits belong to, and prints no theme section when none does', async () => {
    const vote = JSON.parse((await kb(root, 'brief', 'breaker', 'retry', 'queue', '--kind', 'pattern', '--json')).out) as { matches: { id: string }[]; theme: { id: string } };
    expect(vote.matches.map((m) => m.id).sort()).toEqual(['breaker', 'queue', 'retry']);
    expect(vote.theme.id).toBe('steady');
    const none = (await kb(root, 'brief', 'brokers', 'kafka')).out;
    expect(none).not.toContain('## theme:');
  });

  it('refuses a missing query as misuse and a theme id that is not a theme as a failed lookup; says so when nothing matches', async () => {
    const missing = { code: 2, out: '', err: 'missing argument "q"' };
    expect(await kb(root, 'brief')).toEqual(missing);
    // Unlike find, a filter does not stand in for the query.
    expect(await kb(root, 'brief', '--kind', 'pattern', '--json')).toEqual(missing);
    expect(await kb(root, 'brief', 'queue', '--theme', 'breaker')).toEqual({ code: 1, out: '', err: 'not a theme id: breaker' });
    expect(await kb(root, 'brief', 'zebra', 'unicorn')).toEqual({ code: 0, out: 'no match for "zebra unicorn"', err: '' });
  });

  it('keeps its JSON shape when nothing matches: an empty match list, no theme, no neighbours', async () => {
    expect(await kb(root, 'brief', 'zebra', 'unicorn', '--json')).toEqual({
      code: 0,
      out: JSON.stringify({ query: 'zebra unicorn', matches: [], theme: null, related: {} }, null, 2),
      err: '',
    });
    // The query is lower-cased, as it is for a hit.
    expect((JSON.parse((await kb(root, 'brief', 'ZEBRA', '--json')).out) as { query: string }).query).toBe('zebra');
    // A filter that leaves nothing to match is the same answer.
    expect(JSON.parse((await kb(root, 'brief', 'queue', '--kind', 'hazard', '--band', 'distributed', '--json')).out)).toMatchObject({ matches: [], theme: null, related: {} });
  });

  it('resolves an explicit --theme for no match just as it does for a match, in JSON; text says only that nothing matched', async () => {
    const named = JSON.parse((await kb(root, 'brief', 'zebra', '--theme', 'loop', '--json')).out) as unknown;
    expect(named).toEqual({ query: 'zebra', matches: [], theme: { id: 'loop', decide: '| If you need… | Reach for |\n| Hold work | Queue |' }, related: {} });
    expect(await kb(root, 'brief', 'zebra', '--theme', 'breaker', '--json')).toEqual({ code: 1, out: '', err: 'not a theme id: breaker' });
    expect(await kb(root, 'brief', 'zebra', '--theme', 'loop')).toEqual({ code: 0, out: 'no match for "zebra"', err: '' });
    expect(await kb(root, 'brief', 'zebra', '--theme', 'breaker')).toEqual({ code: 0, out: 'no match for "zebra"', err: '' });
  });

  it('puts verb beside type in the neighbours of every hit', async () => {
    const b = JSON.parse((await kb(root, 'brief', 'dead', 'dependency', 'threads', '--json')).out) as { related: Record<string, Record<string, string>[]> };
    const rows = Object.values(b.related).flat();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(Object.keys(r)).toEqual(['type', 'verb', 'to', 'label', 'note']);
  });
});

describe('backlinks and refs', () => {
  it('lists typed inbound edges and the prose mentions both ways', async () => {
    const j = JSON.parse((await kb(root, 'backlinks', 'retry', '--json')).out) as Record<string, unknown>;
    expect(j).toEqual({
      id: 'retry',
      inbound: [{ from: 'breaker', type: 'combines-with', verb: 'combines-with', label: 'Combines with', note: 'Retry transient errors' }],
      mentionedBy: [],
      mentions: [],
    });
    const q = JSON.parse((await kb(root, 'backlinks', 'queue', '--json')).out) as Record<string, unknown>;
    expect(q['mentionedBy']).toEqual(['breaker']);
    const t = (await kb(root, 'backlinks', 'breaker')).out;
    expect(t).toBe(
      '# Breaker — 2 inbound relation(s)\n\n  retry  [combines-with] — Trip on sustained errors\n  storm  [mitigated-by] — Fails fast\nMentions in its own prose: queue',
    );
    expect((await kb(root, 'backlinks', 'queue')).out).toBe('# Queue — 0 inbound relation(s)\n\n\nMentioned in prose by: breaker');
  });

  it('prints an inbound edge with no note without its dash', async () => {
    const quiet = makeSandbox();
    try {
      writeKbFixture(quiet.dir);
      quiet.write('docs/data/relations.json', JSON.stringify({ relations: [{ a: 'quick', verb: 'combines-with', b: 'retry', note_a: '', note_b: '' }] }));
      // With no edge between them, breaker and retry now mention each other in prose.
      expect((await kb(quiet.dir, 'backlinks', 'retry')).out).toBe(
        '# Retry — 1 inbound relation(s)\n\n  quick  [combines-with]\n\nMentioned in prose by: breaker\nMentions in its own prose: breaker',
      );
    } finally {
      quiet.cleanup();
    }
  });

  it('reports what a page points at, carrier by carrier', async () => {
    const j = JSON.parse((await kb(root, 'refs', 'breaker', '--json')).out) as Record<string, unknown>;
    expect(j).toEqual({
      id: 'breaker',
      path: 'patterns/distributed/resilience/breaker.html',
      source: 'docs/patterns/distributed/resilience/breaker.md',
      relations: [
        { rel: 'combines-with', verb: 'combines-with', to: 'retry' },
        { rel: 'prevents-hazard', verb: 'prevents-hazard', to: 'storm' },
      ],
      members: [],
      fluency: ['steady'],
      proseLinks: ['retry', 'storm', 'queue'],
      clicks: ['retry'],
      untyped: ['queue'],
    });
    const theme = JSON.parse((await kb(root, 'refs', 'loop', '--json')).out) as Record<string, unknown>;
    expect(theme['members']).toEqual([
      { to: 'queue', role: 'Holds the work' },
      { to: '/patterns/gone.html', role: '' },
    ]);
  });

  it('prints the refs as text', async () => {
    expect((await kb(root, 'refs', 'breaker')).out).toBe(
      [
        '# Breaker  [breaker]\n',
        'relations (2)',
        '  combines-with: retry',
        '  prevents-hazard: storm',
        '\nfluency tie-ins (1)\n  steady',
        '\nprose links (3)\n  retry, storm, queue',
        '\nmermaid clicks (1)\n  retry',
        '\nuntyped — linked in prose, no typed relation (1)\n  queue',
      ].join('\n'),
    );
    // A sibling row is a typed carrier, not a prose link.
    expect((await kb(root, 'refs', 'loop')).out).toContain('\ntheme members (2)\n  queue [Holds the work], /patterns/gone.html\n\nprose links (0)\n\nmermaid clicks (0)\n');
  });

  it('finds the page by --file, from its markdown', async () => {
    const md = path.join(root, 'docs/hazards/storm.md');
    expect(JSON.parse((await kb(root, 'refs', '--file', md, '--json')).out)['id']).toBe('storm');
  });

  it('refuses a --file that is missing, outside docs/, or no page', async () => {
    expect((await kb(root, 'refs', '--file', path.join(root, 'docs/nope.md'))).err).toBe(`no such file: ${path.join(root, 'docs/nope.md')}`);
    sb.write('elsewhere.md', 'x');
    expect((await kb(root, 'refs', '--file', path.join(root, 'elsewhere.md'))).err).toBe(`not under docs/: ${path.join(root, 'elsewhere.md')}`);
    sb.write('docs/reference/unlisted.md', '# Unlisted\n');
    expect((await kb(root, 'refs', '--file', path.join(root, 'docs/reference/unlisted.md'))).err).toBe(
      'docs/reference/unlisted.md: no row in docs/data/site-structure.json lists this page',
    );
    sb.write('site/index.html', '<html></html>');
    expect((await kb(root, 'refs', '--file', path.join(root, 'site/index.html'))).err).toBe(`not under docs/: ${path.join(root, 'site/index.html')}`);
  });

  it('says a page the structure file lists in an area of no kind is not a knowledge-base page', async () => {
    const why = (rel: string): string =>
      `${rel}: the structure file lists it in area "reference", which holds no knowledge-base kind — kb.mjs reads the seven kinds only`;
    for (const cmd of ['validate', 'refs']) {
      expect(await kb(root, cmd, '--file', path.join(root, 'docs/reference/notes.md')), cmd).toEqual({ code: 1, out: '', err: why('docs/reference/notes.md') });
    }
    // The kind pages still answer, and the listing leaves the reference row out.
    expect((await kb(root, 'ls')).out.endsWith('\n10 entries.')).toBe(true);
  });
});

describe('validate', () => {
  it('lints every page and names each problem', async () => {
    const r = await kb(root, 'validate');
    expect(r.code).toBe(1);
    expect(r.err).toBe('2 problem(s) across 10 page(s):\n  queue: tags carries 1 tag(s); a page needs 2-5\n  queue: sketch code does not name its language');
  });

  it('lints one page, by id or by --file, and prints JSON', async () => {
    expect(await kb(root, 'validate', 'breaker')).toEqual({ code: 0, out: 'OK — 1 page(s) structurally valid.', err: '' });
    const r = await kb(root, 'validate', '--file', path.join(root, 'docs/patterns/messaging/queue.md'), '--json');
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)).toEqual({
      pages: 1,
      problems: ['queue: tags carries 1 tag(s); a page needs 2-5', 'queue: sketch code does not name its language'],
      findings: [
        { page: 'queue', rule: null, line: null, message: 'tags carries 1 tag(s); a page needs 2-5' },
        { page: 'queue', rule: null, line: null, message: 'sketch code does not name its language' },
      ],
    });
    expect(Object.keys(JSON.parse(r.out) as object)).toEqual(['pages', 'problems', 'findings']);
  });

  it('prints each finding’s line and rule id in JSON, and the same line it always printed in text', async () => {
    const odd = makeSandbox();
    try {
      writeKbFixture(odd.dir);
      odd.write('docs/principles/quick.md', odd.read('docs/principles/quick.md').replace('Faults stay near their cause.', 'Faults stay near their cause. {level=advanced}'));
      const asText = await kb(odd.dir, 'validate', 'quick');
      const asJson = JSON.parse((await kb(odd.dir, 'validate', 'quick', '--json')).out) as { problems: string[]; findings: { page: string; rule: string | null; line: number | null; message: string }[] };
      expect(asText.code).toBe(1);
      expect(asJson.findings).toHaveLength(1);
      const [f] = asJson.findings;
      expect(f).toMatchObject({ page: 'quick', rule: null, message: '`level=` is retired; delete it (a literal trailing brace is written \\{)' });
      expect(typeof f?.line).toBe('number');
      expect(asJson.problems).toEqual([`quick: line ${String(f?.line)}: ${f?.message as string}`]);
      expect(asText.err).toBe(`1 problem(s) across 1 page(s):\n  ${asJson.problems[0] as string}`);
    } finally {
      odd.cleanup();
    }
  });
});

describe('record, graph and resolve', () => {
  const BREAKER = 'docs/patterns/distributed/resilience/breaker.md';
  let rsb: Sandbox;
  let direct: Corpus;
  beforeAll(() => {
    rsb = makeSandbox();
    writeRecordFixture(rsb.dir);
    direct = new Corpus(rsb.dir);
  });
  afterAll(() => rsb.cleanup());

  /** What the process would write for a call: its lines, each ended by the newline `main` adds. */
  const bytes = (r: Ran): string => `${r.out}\n`;

  /** A tree of its own with the breaker page edited, for a citation that has stopped being ok. */
  async function withBreaker(edit: (text: string) => string, ...argv: string[]): Promise<Ran> {
    const own = makeSandbox();
    try {
      writeRecordFixture(own.dir);
      own.write(BREAKER, edit(own.read(BREAKER)));
      return await kb(own.dir, ...argv);
    } finally {
      own.cleanup();
    }
  }

  it('prints a page as a record: JSON, exactly the bytes the site serves, with --json or without it', async () => {
    const want = serialize(recordOf(direct, 'breaker'));
    const r = await kb(rsb.dir, 'record', 'breaker');
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(bytes(r)).toBe(want);
    expect(want.endsWith('}\n')).toBe(true);
    expect(bytes(await kb(rsb.dir, 'record', 'breaker', '--json'))).toBe(want);
    expect(Object.keys(JSON.parse(r.out) as object)[0]).toBe('$schema');
  });

  it('keeps the blocks named, in page order, whatever order the list is written in, and takes no space in it, as the tool does not', async () => {
    const r = await kb(rsb.dir, 'record', 'breaker', '--block', 'usage,tradeoffs');
    expect(r.code).toBe(0);
    expect(await kb(rsb.dir, 'record', 'breaker', '--block', 'usage, tradeoffs')).toEqual({ code: 2, out: '', err: '"block" is block names of lower-case letters, digits and hyphens, joined by commas' });
    expect(bytes(r)).toBe(serialize(recordOf(direct, 'breaker', { blocks: ['usage', 'tradeoffs'] })));
    expect((JSON.parse(r.out) as { scope: string[]; intro: unknown[] }).scope).toEqual(['tradeoffs', 'usage']);
    expect((JSON.parse(r.out) as { intro: unknown[] }).intro).toEqual([]);
    expect(bytes(await kb(rsb.dir, 'record', 'breaker', '--block', 'tradeoffs,usage'))).toBe(bytes(r));
  });

  it('prints every page with --all: one compact record to a line, as many as ls lists, in its order', async () => {
    const r = await kb(rsb.dir, 'record', '--all');
    const listed = (JSON.parse((await kb(rsb.dir, 'ls', '--json')).out) as { id: string }[]).map((row) => row.id);
    const lines = r.out.split('\n');
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(lines).toHaveLength(listed.length);
    expect(lines.map((line) => (JSON.parse(line) as { id: string }).id)).toEqual(listed);
    lines.forEach((line, i) => expect(line).toBe(JSON.stringify(recordOf(direct, listed[i] as string))));
    // Compact: no indentation, and a record is one line however many blocks it has.
    expect(r.out).not.toMatch(/\n {2}|^ {2}/);
    expect(await kb(rsb.dir, 'record', '--all', '--json')).toEqual(r);
  });

  it.each([
    ['no id and no --all', ['record'], 'missing argument "id"'],
    ['--all and an id', ['record', 'breaker', '--all'], '--all takes no id and no --block. usage: kb.mjs record <id> [--block <a,b>] [--all]'],
    ['--all and an id before it', ['record', '--all', 'breaker'], '--all takes no id and no --block. usage: kb.mjs record <id> [--block <a,b>] [--all]'],
    ['--all and --block', ['record', '--all', '--block', 'usage'], '--all takes no id and no --block. usage: kb.mjs record <id> [--block <a,b>] [--all]'],
    ['a block list with an empty name', ['record', 'breaker', '--block', 'usage,'], '"block" is block names of lower-case letters, digits and hyphens, joined by commas'],
    ['an empty block list', ['record', 'breaker', '--block', ''], '"block" is not empty'],
    ['--block with no value', ['record', 'breaker', '--block'], '--block needs a value'],
    ['a flag it does not take', ['record', 'breaker', '--tag', 'x'], 'unknown flag --tag. This command takes --block, --all, --json, --diagrams'],
  ])('refuses a call with %s as malformed: exit 2, one line on stderr, nothing on stdout', async (_name, argv, message) => {
    expect(await kb(rsb.dir, ...argv)).toEqual({ code: 2, out: '', err: message });
  });

  it('refuses an id that is no page, and a block the page lacks, as a lookup that failed: exit 1', async () => {
    expect(await kb(rsb.dir, 'record', 'nope')).toEqual({ code: 1, out: '', err: 'unknown id: nope' });
    const r = await kb(rsb.dir, 'record', 'retry', '--block', 'usage,zzz');
    expect(r).toMatchObject({ code: 1, out: '' });
    expect(r.err).toBe('no block "zzz" on retry. has: description, explain, structure, variations, tradeoffs, usage, sketch, relationships');
    // A malformed list is the call's fault and is said first, before the id is looked up.
    expect(await kb(rsb.dir, 'record', 'nope', '--block', 'a,')).toMatchObject({ code: 2, out: '' });
  });

  it('refuses a page the record cannot hold: exit 1, and with --all not one record on stdout', async () => {
    const own = makeSandbox();
    try {
      writeRecordFixture(own.dir);
      const retry = 'docs/patterns/distributed/resilience/retry.md';
      own.write(retry, own.read(retry).replace('<!-- relationships:end -->', ''));
      const expected = { code: 1, out: '', err: 'retry: the region "relationships" is never closed' };
      expect(await kb(own.dir, 'record', 'retry')).toEqual(expected);
      expect(await kb(own.dir, 'record', '--all')).toEqual(expected);
      expect((await kb(own.dir, 'record', 'breaker')).code).toBe(0);
    } finally {
      own.cleanup();
    }
  });

  it('writes the record to the process as the bytes of the record and nothing more', async () => {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cli.ts');
    const writes: string[] = [];
    const out = vi.spyOn(process.stdout, 'write').mockImplementation((s) => {
      writes.push(String(s));
      return true;
    });
    const before = process.exitCode;
    const env = process.env['KB_ROOT'];
    try {
      process.env['KB_ROOT'] = rsb.dir;
      main(pathToFileURL(file).href, ['node', file, 'record', 'breaker']);
      await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0));
      await vi.waitFor(() => expect(process.exitCode).toBe(0));
      expect(writes.join('')).toBe(serialize(recordOf(direct, 'breaker')));
    } finally {
      if (env === undefined) delete process.env['KB_ROOT'];
      else process.env['KB_ROOT'] = env;
      out.mockRestore();
      process.exitCode = before;
    }
  });

  it('prints the graph as JSON, exactly the bytes the site serves as graph.json, and takes no flag of its own', async () => {
    const want = serialize(graphOf(direct));
    const r = await kb(rsb.dir, 'graph');
    expect(r).toMatchObject({ code: 0, err: '' });
    expect(bytes(r)).toBe(want);
    expect(bytes(await kb(rsb.dir, 'graph', '--json'))).toBe(want);
    expect(Object.keys(JSON.parse(r.out) as object)).toEqual(['$schema', 'contract', 'verbs', 'nodes', 'edges', 'tours', 'mentions']);
    expect(await kb(rsb.dir, 'graph', '--block', 'usage')).toEqual({ code: 2, out: '', err: 'unknown flag --block. This command takes --json, --diagrams' });
  });

  it('says ok for each citation that holds and exits 0, one line each, in the order given', async () => {
    const fp = fingerprint('Fails fast.');
    const r = await kb(rsb.dir, 'resolve', 'breaker#tradeoffs-pro-1', `breaker#tradeoffs-pro-1@${fp}`, 'retry#usage-when-1');
    expect(r).toEqual({
      code: 0,
      out: ['ok        breaker#tradeoffs-pro-1', `ok        breaker#tradeoffs-pro-1@${fp}`, 'ok        retry#usage-when-1'].join('\n'),
      err: '',
    });
  });

  it('says what became of each citation that does not hold, and exits 1 with the answer still on stdout', async () => {
    const said = fingerprint('Check each value once, at the edge.');
    const now = fingerprint('Fails fast.');
    const r = await kb(
      rsb.dir,
      'resolve',
      'breaker#tradeoffs-pro-1@00000000',
      `boundary#description-p-9@${said}`,
      'nowhere#x',
      `breaker#tradeoffs-pro-1@${now}`,
    );
    expect(r).toEqual({
      code: 1,
      out: [
        `changed   breaker#tradeoffs-pro-1@00000000 → now @${now}`,
        `ambiguous boundary#description-p-9@${said}`,
        'gone      nowhere#x',
        `ok        breaker#tradeoffs-pro-1@${now}`,
      ].join('\n'),
      err: '',
    });
  });

  it('ignores a pin on a block, whose id is its name: ok, exit 0, the citation printed as it was given, and no fingerprint in the row', async () => {
    const r = await kb(rsb.dir, 'resolve', 'breaker#tradeoffs@00000000', 'breaker#usage');
    expect(r).toEqual({ code: 0, out: ['ok        breaker#tradeoffs@00000000', 'ok        breaker#usage'].join('\n'), err: '' });
    const j = await kb(rsb.dir, 'resolve', 'breaker#tradeoffs@00000000', '--json');
    expect(j.code).toBe(0);
    expect(JSON.parse(j.out)).toEqual([
      {
        ref: 'breaker#tradeoffs@00000000',
        page: 'breaker',
        id: 'tradeoffs',
        fp: null,
        status: 'ok',
        now: { id: 'tradeoffs', fp: null },
        pointer: '/blocks/4',
        block: 'tradeoffs',
        group: null,
        text: 'Trade-offs',
      },
    ]);
  });

  it('says where a citation went when its element was renumbered', async () => {
    const old = fingerprint('Frees threads.');
    const r = await withBreaker(
      (t) => t.replace('- Fails fast.\n- Frees threads.', '- Frees threads.\n- Fails fast.'),
      'resolve',
      `breaker#tradeoffs-pro-2@${old}`,
    );
    expect(r).toEqual({ code: 1, out: `moved     breaker#tradeoffs-pro-2@${old} → tradeoffs-pro-1`, err: '' });
  });

  it('prints the same answers as a JSON array with --json, and the same exit code', async () => {
    const old = fingerprint('Frees threads.');
    const r = await withBreaker(
      (t) => t.replace('- Fails fast.\n- Frees threads.', '- Frees threads.\n- Fails fast.'),
      'resolve',
      `breaker#tradeoffs-pro-2@${old}`,
      'breaker#tradeoffs-con-1',
      '--json',
    );
    expect(r.code).toBe(1);
    expect(r.err).toBe('');
    const rows = JSON.parse(r.out) as Record<string, unknown>[];
    expect(rows.map((row) => Object.keys(row))).toEqual([
      ['ref', 'page', 'id', 'fp', 'status', 'now', 'pointer', 'block', 'group', 'text'],
      ['ref', 'page', 'id', 'fp', 'status', 'now', 'pointer', 'block', 'group', 'text'],
    ]);
    expect(rows[0]).toMatchObject({ status: 'moved', now: { id: 'tradeoffs-pro-1', fp: old }, block: 'tradeoffs', group: 'pro', text: 'Frees threads.' });
    expect(rows[1]).toMatchObject({ status: 'ok', fp: null, group: 'con', text: 'Another thing to tune.' });
    const ok = await kb(rsb.dir, 'resolve', 'breaker#tradeoffs-pro-1', '--json');
    expect(ok.code).toBe(0);
    expect(bytes(ok)).toBe(serialize(JSON.parse(ok.out) as unknown));
  });

  it('takes a citation written with a docs path, a site path or a site address', async () => {
    const r = await kb(
      rsb.dir,
      'resolve',
      `${BREAKER}#tradeoffs-pro-1`,
      '/patterns/distributed/resilience/breaker.html#tradeoffs-pro-1',
      'https://odere-pro.github.io/software-design-atlas/patterns/distributed/resilience/breaker.md#tradeoffs-pro-1',
    );
    expect(r.code).toBe(0);
    expect(r.out.split('\n')).toEqual([`ok        ${BREAKER}#tradeoffs-pro-1`, 'ok        /patterns/distributed/resilience/breaker.html#tradeoffs-pro-1', 'ok        https://odere-pro.github.io/software-design-atlas/patterns/distributed/resilience/breaker.md#tradeoffs-pro-1']);
  });

  it.each([
    ['no citation', ['resolve'], 'usage: kb.mjs resolve <ref…>'],
    ['a citation with no #', ['resolve', 'breaker'], 'breaker: not a citation — write <id>#<element>, and @<fp> after it to pin its words'],
    ['one good citation and one with no #', ['resolve', 'breaker#tradeoffs-pro-1', 'retry'], 'retry: not a citation — write <id>#<element>, and @<fp> after it to pin its words'],
    ['a pin that is not a fingerprint', ['resolve', 'breaker#tradeoffs-pro-1@xyz'], 'breaker#tradeoffs-pro-1@xyz: the fingerprint after @ is 8 lower-case hex digits'],
    ['a flag it does not take', ['resolve', 'breaker#x', '--block', 'usage'], 'unknown flag --block. This command takes --json, --diagrams'],
  ])('refuses a call with %s as malformed: exit 2, one line on stderr, nothing on stdout', async (_name, argv, message) => {
    expect(await kb(rsb.dir, ...argv)).toEqual({ code: 2, out: '', err: message });
    expect(await kb(rsb.dir, ...argv, '--json')).toEqual({ code: 2, out: '', err: message });
  });
});

describe('main', () => {
  it('runs only as the entry point, writing to the process', async () => {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cli.ts');
    const url = pathToFileURL(file).href;
    main(url, ['node', '/elsewhere.js']);
    main(url, ['node']);
    const broken = makeSandbox();
    writeKbFixture(broken.dir);
    broken.write('docs/data/content-model.json', '{"kinds":[]}');
    const writes: string[] = [];
    const said = (): string => writes.join('');
    const out = vi.spyOn(process.stdout, 'write').mockImplementation((s) => {
      writes.push(String(s));
      return true;
    });
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((s) => {
      writes.push(String(s));
      return true;
    });
    const before = process.exitCode;
    const env = process.env['KB_ROOT'];
    try {
      process.env['KB_ROOT'] = root;
      main(url, ['node', file, 'validate', 'breaker']);
      await vi.waitFor(() => expect(said()).toContain('OK — 1 page(s)'));
      await vi.waitFor(() => expect(process.exitCode).toBe(0));
      main(url, ['node', file, 'get', 'break']);
      await vi.waitFor(() => expect(said()).toContain('unknown id: break\n'));
      await vi.waitFor(() => expect(process.exitCode).toBe(1));
      main(url, ['node', file, 'find', '--jsno', 'x']);
      await vi.waitFor(() => expect(said()).toContain('unknown flag --jsno. This command takes'));
      await vi.waitFor(() => expect(process.exitCode).toBe(2));
      process.env['KB_ROOT'] = broken.dir;
      main(url, ['node', file, 'ls']);
      await vi.waitFor(() => expect(said()).toMatch(/kb\.mjs: .+/));
      await vi.waitFor(() => expect(process.exitCode).toBe(2));
    } finally {
      if (env === undefined) delete process.env['KB_ROOT'];
      else process.env['KB_ROOT'] = env;
      out.mockRestore();
      err.mockRestore();
      process.exitCode = before;
      broken.cleanup();
    }
  });

  it('stops quietly when the reader goes away, and throws any other stream error', () => {
    const stream = new PassThrough();
    quietOnClose(stream);
    const fail = (code: string): Error => Object.assign(new Error(code), { code });
    expect(() => stream.emit('error', fail('EPIPE'))).not.toThrow();
    expect(() => stream.emit('error', fail('EIO'))).toThrow('EIO');
  });

  it('shares one corpus across runs', async () => {
    const corpus = new Corpus(root);
    expect((await kb(corpus, 'get', 'retry', '--block', 'description')).out).toContain('Try again after a pause');
    expect((await kb(corpus, 'get', 'retry', '--block', 'description')).out).toContain('Try again after a pause');
  });
});

describe('doc, reindex and a writer\'s --reindex', () => {
  let box: Sandbox;
  const STORE = 'file:tmp/rag.json';
  const at = async (env: NodeJS.ProcessEnv, ...argv: string[]): Promise<Ran> => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, box.dir, { env, today: '2026-01-01' });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };

  beforeAll(() => {
    box = makeSandbox();
    writeRecordFixture(box.dir);
  });
  afterAll(() => box.cleanup());

  it('prints a retrieval document, its file text or its data with --json, and refuses one the page lacks or no id', async () => {
    const card = await at({}, 'doc', 'breaker/card');
    expect(card.code).toBe(0);
    expect(card.out).toMatch(/^---\ndoc: breaker\/card\n/);
    const json = JSON.parse((await at({}, 'doc', 'breaker/card', '--json')).out) as { path: string; frontmatter: { doc: string }; body: string };
    expect(json.frontmatter.doc).toBe('breaker/card');
    expect(card.out).toBe(`---\n${card.out.split('\n---\n')[0]?.slice(4) as string}\n---\n${json.body}`);
    expect((await at({}, 'doc', 'breaker')).code).toBe(1);
    expect(await at({}, 'doc')).toEqual({ code: 2, out: '', err: 'missing argument "doc"' });
  });

  it('lists pages by tag on ls, as find lists them with the same filter and no query', async () => {
    const ls = await at({}, 'ls', '--tag', 'resilience', '--json');
    expect(ls.out).toBe((await at({}, 'find', '--tag', 'resilience', '--json')).out);
  });

  it('reindexes into the store --store or ATLAS_RAG_STORE names, in one line or as JSON, and refuses a call with no store or a malformed id', async () => {
    expect(await at({}, 'reindex', 'breaker')).toEqual({ code: 1, out: '', err: 'reindex needs a vector store: set ATLAS_RAG_STORE, as in sqlite:tmp/rag.sqlite, or pass --store' });
    expect(await at({}, 'reindex', 'Breaker', '--store', STORE)).toEqual({ code: 2, out: '', err: '"ids" holds lower-case letters, digits and hyphens, not starting with a hyphen, not "Breaker"' });
    expect(await at({}, 'reindex', ...Array.from({ length: 65 }, (_, i) => `p${String(i)}`), '--store', STORE)).toEqual({ code: 2, out: '', err: '"ids" holds at most 64' });
    const dry = await at({ ATLAS_RAG_STORE: STORE, ATLAS_RAG_EMBED: 'hash' }, 'reindex', '--dry');
    expect(dry.out).toMatch(/^\[reindex\] \+\d+ ~0 -0 =0 \(dry run, nothing written\) in \d+\.\ds; file:tmp\/rag\.json \(hash\), not level with the whole corpus$/);
    const done = JSON.parse((await at({ ATLAS_RAG_STORE: 'file:tmp/nothing.json' }, 'reindex', '--store', STORE, '--embed', 'hash', '--json')).out) as { store: string; fresh: boolean };
    expect(done).toMatchObject({ store: STORE, fresh: true });
  });

  it('runs a writer and then reindexes the pages it wrote, refusing --reindex with no store before writing anything', async () => {
    const before = box.snapshot();
    expect(await at({}, 'set', 'breaker', '--favourite', 'true', '--reindex')).toEqual({ code: 2, out: '', err: '--reindex needs a vector store: set ATLAS_RAG_STORE, as in sqlite:tmp/rag.sqlite' });
    expect(box.snapshot()).toEqual(before);
    const env = { ATLAS_RAG_STORE: 'file:tmp/writers.json', ATLAS_RAG_EMBED: 'hash' };
    const set = await at(env, 'set', 'breaker', '--favourite', 'true', '--reindex');
    expect(set.code, set.err).toBe(0);
    expect(set.out.split('\n').at(-1)).toMatch(/^\[reindex\] \+[1-9]\d* ~0 -0 =0 in \d+\.\ds; file:tmp\/writers\.json \(hash\), not level with the whole corpus$/);
    const stored = new Set(Object.keys((JSON.parse(box.read('tmp/writers.json')) as { docs: object }).docs).map((id) => id.split('/')[0]));
    expect([...stored]).toEqual(['breaker']);
    const link = await at(env, 'link', 'queue', 'combines-with', 'retry', '--reindex');
    expect(link.code, link.err).toBe(0);
    const linked = new Set(Object.keys((JSON.parse(box.read('tmp/writers.json')) as { docs: object }).docs).map((id) => id.split('/')[0]));
    expect([...linked].sort()).toEqual(['breaker', 'queue', 'retry']);
    // A write that lands and a reindex the store refuses: the write stays, and the call says both.
    box.write('tmp/writers.json.lock', `${String(process.pid)}\n`);
    const busy = await at(env, 'unlink', 'queue', 'retry', '--reindex');
    expect(busy.code).toBe(1);
    expect(busy.err).toBe(`the write landed, and the reindex was refused: another reindex holds tmp/writers.json.lock (pid ${String(process.pid)}); try again when it finishes`);
    box.rm('tmp/writers.json.lock');
    // A store that cannot be read at all is a crash, after the write, and is thrown as one.
    fs.mkdirSync(path.join(box.dir, 'tmp/a-folder'), { recursive: true });
    await expect(at({ ATLAS_RAG_STORE: 'file:tmp/a-folder', ATLAS_RAG_EMBED: 'hash' }, 'set', 'breaker', '--favourite', 'false', '--reindex')).rejects.toThrow(/EISDIR/);
  });
});
