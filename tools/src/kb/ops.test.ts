/**
 * The operation table (tools/src/kb/ops.ts): every operation's arguments as
 * the schema it publishes, the kb.mjs call an argument set stands for, every
 * refusal `argProblem` names, and each handler against a context that records
 * the kb.mjs calls it makes: JSON always, JSON on `json`, and the text a tool
 * shapes for a context window.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT } from '../lib/sandbox.js';

import {
  annotationsOf,
  argProblem,
  argValueOf,
  BRIEF_MATCHES,
  cliLineOf,
  CLI_SUPERSET,
  FIND_LIMIT,
  GET_CEILING,
  GET_JSON_CEILING,
  inputSchemaOf,
  kbCallOf,
  LS_CEILING,
  LS_JSON_CEILING,
  opOf,
  OPS,
  pageText,
  RECORD_CEILING,
  publishedArg,
  publishedOps,
  ruleOf,
  shellWord,
  textOf,
  type KbCall,
  type Op,
  type OpContext,
  type PageJson,
  type ToolResult,
} from './ops.js';

/** A context that answers each kb.mjs call from `answer` and keeps the calls and the log lines. */
function context(answer: (argv: readonly string[]) => ToolResult): OpContext & { calls: KbCall[]; lines: string[] } {
  const calls: KbCall[] = [];
  const lines: string[] = [];
  return {
    calls,
    lines,
    kb: (call) => {
      calls.push(call);
      return Promise.resolve(answer(call.argv));
    },
    log: (line) => lines.push(line),
    citeFooter: (id, blocks) => `## cites\n\n${blocks.map((b) => `${id}#${b}`).join('\n')}`,
  };
}

const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const op = (name: string): Op => opOf(name) as Op;

describe('the table', () => {
  it('names nine operations, reindex the one that writes, and the superset the CLI keeps beside them', () => {
    expect(OPS.map((o) => o.name)).toEqual(['find', 'brief', 'get', 'record', 'related', 'resolve', 'doc', 'ls', 'reindex']);
    expect(OPS.filter((o) => o.writes).map((o) => o.name)).toEqual(['reindex']);
    expect(CLI_SUPERSET).toEqual(['backlinks', 'refs', 'validate', 'graph', 'spec']);
    // Each operation's call answers under the name the table gives it.
    for (const o of OPS) expect(opOf(o.name), o.name).toBe(o);
    expect(opOf('nope')).toBeUndefined();
    for (const o of OPS) for (const r of o.required) expect(Object.keys(o.args), `${o.name}.${r}`).toContain(r);
  });

  it('publishes each argument in the order kb-mcp-1 lists its keys, without the default, the shape or the placeholder', () => {
    const find = inputSchemaOf(op('find'));
    expect(find.required).toEqual(['q']);
    expect(find.additionalProperties).toBe(false);
    expect(Object.keys(find.properties['kind'] as object)).toEqual(['type', 'minLength', 'description', 'maxLength', 'pattern']);
    expect(Object.keys(find.properties['limit'] as object)).toEqual(['type', 'minimum', 'maximum', 'description']);
    expect(Object.keys(find.properties['fields'] as object)).toEqual(['type', 'items', 'description']);
    expect(publishedArg({ type: 'array', minItems: 1, maxItems: 2, items: { type: 'string', minLength: 1, maxLength: 3, pattern: '^a$' }, shape: 'a', description: 'd' })).toEqual({
      type: 'array',
      minItems: 1,
      maxItems: 2,
      items: { type: 'string', minLength: 1, maxLength: 3, pattern: '^a$' },
      description: 'd',
    });
  });

  it('shows a value placeholder for each kind of argument', () => {
    expect(argValueOf({ type: 'string', value: '<kind>', description: '' })).toBe('<kind>');
    expect(argValueOf({ type: 'string', enum: ['a', 'b'], description: '' })).toBe('<a|b>');
    expect(argValueOf({ type: 'integer', default: 5, description: '' })).toBe('<5>');
    expect(argValueOf({ type: 'integer', description: '' })).toBe('<n>');
    expect(argValueOf({ type: 'array', description: '' })).toBe('<a,b>');
    expect(argValueOf({ type: 'string', description: '' })).toBe('<name>');
  });
});

describe('kbCallOf', () => {
  it('writes the positional words, each other argument as a flag in the table\'s order, and --json last', () => {
    expect(kbCallOf(op('find'), { fields: ['name', 'tags'], q: 'slow calls', limit: 3, lane: 'keyword' }, true)).toEqual({
      argv: ['find', 'slow calls', '--limit', '3', '--lane', 'keyword', '--fields', 'name,tags', '--json'],
      values: ['slow calls', '3', 'keyword', 'name,tags'],
    });
    expect(kbCallOf(op('reindex'), { ids: ['a', 'b'], dry: true }, true)).toEqual({ argv: ['reindex', 'a', 'b', '--dry', '--json'], values: ['a', 'b'] });
    expect(kbCallOf(op('reindex'), { dry: false }, false)).toEqual({ argv: ['reindex'], values: [] });
    // `json` is the call's mode, never a flag of its own.
    expect(kbCallOf(op('ls'), { kind: 'hazard', json: true }, false)).toEqual({ argv: ['ls', '--kind', 'hazard'], values: ['hazard'] });
  });
});

describe('argProblem', () => {
  const custom: Pick<Op, 'args' | 'required'> = {
    args: {
      s: { type: 'string', pattern: '^x+$', description: '' },
      l: { type: 'array', items: { type: 'string', maxLength: 2 }, description: '' },
    },
    required: [],
  };

  it('names the first argument that does not fit, in plain words', () => {
    const reindex = op('reindex');
    expect(argProblem(op('find'), { q: 'x', lane: 'vector' })).toBe('"lane" is one of keyword, hybrid');
    expect(argProblem(op('brief'), { q: 'x', limit: 11 })).toBe('"limit" is 10 or less');
    expect(argProblem(op('doc'), { doc: 'x'.repeat(257) })).toBe('"doc" is at most 256 characters long');
    expect(argProblem(op('get'), {})).toBe('missing argument "id"');
    expect(argProblem(op('find'), { query: 'x', top_k: 3 })).toMatch(/^missing argument "q"; it has no "query", "top_k", and takes q, kind, band, /);
    expect(argProblem(op('doc'), { doc: '../x' })).toBe('"doc" is <page id>/<document>, as in circuit-breaker/card');
    expect(argProblem(reindex, { ids: ['ok', 'Not'] })).toBe('"ids" holds lower-case letters, digits and hyphens, not starting with a hyphen, not "Not"');
    expect(argProblem(custom, { s: 'y' })).toBe('"s" is of the form /^x+$/');
    expect(argProblem(custom, { s: 'xx', l: ['ab', 'abc'] })).toBe('"l" holds strings, not "abc"');
    expect(argProblem(custom, { l: [''] })).toBeNull();
    // A pattern is compiled once and serves every later call the same.
    expect(argProblem(custom, { s: 'xxx' })).toBeNull();
    expect(argProblem(custom, { s: 'xy' })).toBe('"s" is of the form /^x+$/');
  });
});

describe('the handlers', () => {
  it('find answers kb.mjs find --json, and logs a hybrid call that fell back', async () => {
    const env = { lane: 'keyword', store: null, fallback: 'the hybrid lane needs a vector store', settings: null, hits: [] };
    const ctx = context(() => ok(JSON.stringify(env)));
    expect(textOf(await op('find').call(ctx, { q: 'x', lane: 'hybrid' }))).toBe(JSON.stringify(env));
    expect(ctx.calls[0]?.argv).toEqual(['find', 'x', '--lane', 'hybrid', '--json']);
    expect(ctx.lines).toEqual(['atlas_find answered on the keyword lane: the hybrid lane needs a vector store']);
    const quiet = context(() => ok(JSON.stringify({ ...env, fallback: null })));
    await op('find').call(quiet, { q: 'x' });
    expect(quiet.lines).toEqual([]);
    const refused = context(() => ({ ...ok('unknown kind'), isError: true }));
    expect(await op('find').call(refused, { q: 'x' })).toEqual({ ...ok('unknown kind'), isError: true });
  });

  it('brief prints the brief as text, or kb.mjs\'s JSON on json, and passes a refusal through', async () => {
    const json = JSON.stringify({ query: 'q', matches: [], theme: null, related: {} });
    const ctx = context(() => ok(json));
    expect(textOf(await op('brief').call(ctx, { q: 'q' }))).toBe('no match for "q"');
    expect(textOf(await op('brief').call(ctx, { q: 'q', json: true }))).toBe(json);
    expect(ctx.calls.map((c) => c.argv)).toEqual([
      ['brief', 'q', '--json'],
      ['brief', 'q', '--json'],
    ]);
    expect((await op('brief').call(context(() => ({ ...ok('no'), isError: true })), { q: 'q' })).isError).toBe(true);
  });

  describe('get', () => {
    const head: Omit<PageJson, 'blocks'> = { id: 'p', name: 'P', kind: 'pattern', band: 'b', group: 'b', essence: 'e', path: 'p.html', source: 'docs/p.md' };
    /** A context whose kb.mjs answers the page with `blocks`, or those of them a call names. */
    const over = (blocks: Readonly<Record<string, string>>): ReturnType<typeof context> =>
      context((argv) => {
        const at = argv.indexOf('--block');
        const names = at < 0 ? Object.keys(blocks) : (argv[at + 1] as string).split(',');
        return ok(JSON.stringify({ ...head, blocks: Object.fromEntries(names.map((b) => [b, blocks[b]])) }));
      });

    it('ends the blocks a call names with their citations, in the order it named them', async () => {
      const ctx = over({ usage: 'u', tradeoffs: 't' });
      expect(textOf(await op('get').call(ctx, { id: 'p', block: 'usage' }))).toBe('\n## usage\n\nu\n\n## cites\n\np#usage');
      expect(textOf(await op('get').call(ctx, { id: 'p', block: 'tradeoffs,usage' }))).toBe('\n## tradeoffs\n\nt\n\n## usage\n\nu\n\n## cites\n\np#tradeoffs\np#usage');
    });

    it('leaves out, by name and size, the blocks that would take the answer past the ceiling, never the first, and none with full', async () => {
      const ctx = over({ usage: 'u'.repeat(GET_CEILING + 1), sketch: 's'.repeat(1234), wild: 'w' });
      const cut = textOf(await op('get').call(ctx, { id: 'p', block: 'usage,sketch,wild' }));
      expect(cut).toContain('u'.repeat(GET_CEILING + 1));
      expect(cut.split('\n\n').slice(-3)).toEqual(['Left out, past 8,000 characters in one answer: sketch (1,234), wild (1). Ask for them in a call of their own.', '## cites', 'p#usage']);
      const fits = textOf(await op('get').call(ctx, { id: 'p', block: 'sketch,usage,wild' }));
      expect(fits).toContain('Left out, past 8,000 characters in one answer: usage (8,001).');
      expect(fits.endsWith('## cites\n\np#sketch\np#wild')).toBe(true);
      const full = textOf(await op('get').call(ctx, { id: 'p', block: 'usage,sketch,wild', full: true }));
      expect(full).not.toContain('Left out');
      expect(full.endsWith('p#usage\np#sketch\np#wild')).toBe(true);
    });

    it('answers a whole page over the ceiling as its outline: the header, the description, each other block\'s size', async () => {
      const ctx = over({ description: 'What it is.', usage: 'u'.repeat(GET_CEILING), tradeoffs: 't' });
      const r = await op('get').call(ctx, { id: 'p' });
      expect(r.isError).toBeUndefined();
      expect(textOf(r).split('\n')).toEqual([
        '# P  [p]', 'pattern · b', 'essence: e', 'path: p.html', 'source: docs/p.md', '', '## description', '', 'What it is.', '', '## blocks', '',
        expect.stringMatching(/^The page is 8,\d{3} characters, so this is its outline\. Ask for the blocks you need by name, as block "usage,tradeoffs", or for the whole with full\. Each block and its size in characters:$/),
        '  usage      8,000', '  tradeoffs  1',
      ]);
      // The page is read once, as JSON, for its text and its sizes alike, and `full` never reaches kb.mjs.
      const whole = textOf(await op('get').call(ctx, { id: 'p', full: true }));
      expect(whole).toContain('u'.repeat(GET_CEILING));
      expect(ctx.calls.map((c) => c.argv)).toEqual([['get', 'p', '--json'], ['get', 'p', '--json']]);
      expect(textOf(await op('get').call(over({ usage: 'u'.repeat(GET_CEILING) }), { id: 'p' }))).toContain('source: docs/p.md\n\n## blocks\n\n');
    });

    it('answers JSON as kb.mjs prints it, but the outline of a whole page past its own ceiling', async () => {
      const ctx = over({ usage: 'u'.repeat(GET_JSON_CEILING), wild: 'w' });
      const picked = JSON.parse(textOf(await op('get').call(ctx, { id: 'p', block: 'usage', json: true }))) as PageJson;
      expect(Object.keys(picked.blocks)).toEqual(['usage']);
      const whole = JSON.parse(textOf(await op('get').call(ctx, { id: 'p', json: true }))) as { outline: { chars: number }; next: string };
      expect(whole).toEqual({ outline: { ...head, chars: whole.outline.chars, blocks: { usage: GET_JSON_CEILING, wild: 1 } }, next: expect.stringContaining('with full') });
      expect(whole.outline.chars).toBeGreaterThan(GET_JSON_CEILING);
      expect(Object.keys((JSON.parse(textOf(await op('get').call(ctx, { id: 'p', json: true, full: true }))) as PageJson).blocks)).toEqual(['usage', 'wild']);
      expect(Object.keys((JSON.parse(textOf(await op('get').call(over({ usage: 'u' }), { id: 'p', json: true }))) as PageJson).blocks)).toEqual(['usage']);
    });

    it('answers a short page whole, and passes a refusal through', async () => {
      const short = context(() => ok(JSON.stringify({ ...head, group: 'g', blocks: { usage: 'u' } })));
      expect(textOf(await op('get').call(short, { id: 'p' }))).toBe('# P  [p]\npattern · b · g\nessence: e\npath: p.html\nsource: docs/p.md\n\n## usage\n\nu');
      expect((await op('get').call(context(() => ({ ...ok('unknown id: p'), isError: true })), { id: 'p' })).isError).toBe(true);
    });
  });

  it('record answers a whole record past its ceiling as the sizes of its blocks, unless a block or full is asked for', async () => {
    const head = { contract: 'kb-record/1', id: 'p', title: 'P', kind: 'pattern', description: 'e' };
    const long = JSON.stringify({ ...head, blocks: [{ id: 'usage', text: 'u'.repeat(RECORD_CEILING) }, { id: 'wild' }] });
    const ctx = context(() => ok(long));
    const { outline } = JSON.parse(textOf(await op('record').call(ctx, { id: 'p' }))) as { outline: Record<string, unknown> };
    const sizeOf = (b: unknown): number => JSON.stringify(b, null, 2).length;
    expect(outline).toEqual({ of: 'kb-record/1', id: 'p', title: 'P', kind: 'pattern', description: 'e', chars: long.length, blocks: { usage: sizeOf({ id: 'usage', text: 'u'.repeat(RECORD_CEILING) }), wild: sizeOf({ id: 'wild' }) } });
    expect(textOf(await op('record').call(ctx, { id: 'p', full: true }))).toBe(long);
    expect(textOf(await op('record').call(ctx, { id: 'p', block: 'usage' }))).toBe(long);
    expect(ctx.calls.map((c) => c.argv)).toEqual([['record', 'p', '--json'], ['record', 'p', '--json'], ['record', 'p', '--block', 'usage', '--json']]);
    const short = JSON.stringify({ ...head, blocks: [] });
    expect(textOf(await op('record').call(context(() => ok(short)), { id: 'p' }))).toBe(short);
    const refused = { ...ok('u'.repeat(RECORD_CEILING + 1)), isError: true };
    expect(await op('record').call(context(() => refused), { id: 'p' })).toEqual(refused);
  });

  it('ls counts the pages of a listing past its ceiling by each fact the call did not filter by, unless full is set', async () => {
    const rows = [
      { id: 'a', kind: 'pattern', band: 'caching', essence: 'x'.repeat(LS_CEILING), tags: ['latency', 'cost'] },
      { id: 'b', kind: 'pattern', band: 'messaging', essence: 'y', tags: ['latency'] },
      { id: 'c', kind: 'hazard', band: 'hazard', essence: 'z' },
    ];
    const ctx = context((argv) => ok(argv.includes('--json') ? JSON.stringify(rows) : rows.map((r) => `${r.id} ${r.essence}`).join('\n')));
    expect(textOf(await op('ls').call(ctx, {})).split('\n')).toEqual([
      '3 pages, too many to list in one answer. Narrow the next call by one of these, or list every page with full.',
      '',
      'kind: pattern 2 · hazard 1',
      'band: caching 1 · messaging 1',
      'tag: latency 2 · cost 1',
    ]);
    expect(textOf(await op('ls').call(ctx, { kind: 'pattern' }))).not.toContain('kind:');
    expect(textOf(await op('ls').call(ctx, { full: true }))).toContain('x'.repeat(LS_CEILING));
    // The JSON rows run far longer than the text, and have a ceiling of their own.
    expect(textOf(await op('ls').call(ctx, { json: true }))).toBe(JSON.stringify(rows));
    const many = JSON.stringify([{ ...rows[0], essence: 'x'.repeat(LS_JSON_CEILING) }, ...rows.slice(1)]);
    expect(JSON.parse(textOf(await op('ls').call(context(() => ok(many)), { json: true, tag: 'latency' })))).toEqual({
      outline: { pages: 3, chars: many.length, kind: { pattern: 2, hazard: 1 }, band: { caching: 1, messaging: 1 } },
      next: 'Narrow the next call by one of these, or list every page with full.',
    });
  });

  it('prints a page\'s text as kb.mjs get does: the header for the whole page, then each block under its heading', () => {
    const p: PageJson = { id: 'p', name: 'P', kind: 'pattern', band: 'b', group: 'b', essence: 'e', path: 'p.html', source: 'docs/p.md', blocks: { usage: 'u', tradeoffs: 't' } };
    expect(pageText(p, true)).toBe('# P  [p]\npattern · b\nessence: e\npath: p.html\nsource: docs/p.md\n\n## usage\n\nu\n\n## tradeoffs\n\nt');
    expect(pageText({ ...p, blocks: { usage: 'u' } }, false)).toBe('\n## usage\n\nu');
  });

  it('runs the plain operations as text unless json is set, and the JSON ones as JSON always', async () => {
    const ctx = context(() => ok('answer'));
    // Three operations shape a long answer; a short one passes through them as kb.mjs printed it.
    for (const [name, args] of [
      ['related', { id: 'p' }],
      ['doc', { doc: 'p/card' }],
      ['ls', {}],
      ['record', { id: 'p' }],
      ['resolve', { cite: 'p#usage' }],
      ['reindex', { dry: true }],
      ['related', { id: 'p', json: true }],
    ] as const) {
      expect(textOf(await op(name).call(ctx, args)), name).toBe('answer');
    }
    expect(ctx.calls.map((c) => c.argv.at(-1))).toEqual(['p', 'p/card', 'ls', '--json', '--json', '--json', '--json']);
  });

  it('defaults find to FIND_LIMIT hits and brief to BRIEF_MATCHES pages, the defaults every surface reads', () => {
    expect(op('find').args['limit']?.default).toBe(FIND_LIMIT);
    expect(op('brief').args['limit']?.default).toBe(BRIEF_MATCHES);
  });
});

describe('the output schemas', () => {
  type Node = Readonly<Record<string, unknown>>;
  const DIR = path.join(REPO_ROOT, 'tools/src/contract/schema');
  const file = (name: string): Node => JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8')) as Node;
  /** A schema's shape alone, its references followed: each key's type, the items of a list, the keys an object must hold. */
  const shapeOf = (schema: Node, root: Node): Node => {
    const ref = schema['$ref'] as string | undefined;
    if (ref !== undefined) return shapeOf((root['$defs'] as Record<string, Node>)[ref.replace('#/$defs/', '')] as Node, root);
    const properties = schema['properties'] as Record<string, Node> | undefined;
    return {
      type: schema['type'],
      ...(schema['items'] === undefined ? {} : { items: shapeOf(schema['items'] as Node, root) }),
      ...(properties === undefined ? {} : { properties: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, shapeOf(v, root)])), required: schema['required'] }),
    };
  };

  it('are the shapes the contracts publish for the same answers, on the two operations that answer one object', () => {
    expect(OPS.filter((o) => o.output !== undefined).map((o) => o.name)).toEqual(['find', 'reindex']);
    for (const [name, contract] of [['find', 'kb-mcp-1.json'], ['reindex', 'kb-cli-1.json']] as const) {
      const root = file(contract);
      expect(shapeOf(op(name).output as Node, {}), name).toEqual(shapeOf({ $ref: `#/$defs/${name}` }, root));
    }
  });
});

describe('what every surface publishes', () => {
  it('gives every operation a title and an example call its own schema takes', () => {
    for (const o of OPS) {
      expect(o.title.length, o.name).toBeGreaterThan(0);
      expect(argProblem(o, o.example), o.name).toBeNull();
    }
  });

  it('publishes each operation as its tool, title, description, writes, input schema, annotations and example, nothing of the table\'s own', () => {
    const all = publishedOps();
    expect(all.map((p) => p.tool)).toEqual(OPS.map((o) => `atlas_${o.name}`));
    for (const [i, p] of all.entries()) {
      const o = OPS[i] as Op;
      expect(Object.keys(p)).toEqual(['name', 'tool', 'title', 'description', 'writes', 'inputSchema', 'annotations', 'example']);
      expect(p.inputSchema).toEqual(inputSchemaOf(o));
      expect(p.annotations).toEqual(annotationsOf(o));
    }
    expect(JSON.stringify(all)).not.toMatch(/"(shape|value|default|positional|cli)":/);
  });

  it('annotates a read read-only and reindex as the one that writes, never destructive, always idempotent and closed-world', () => {
    expect(annotationsOf(op('find'))).toEqual({ title: 'Find pages for a problem', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    expect(annotationsOf(op('reindex')).readOnlyHint).toBe(false);
  });

  it('says each rule in words: text with its length and form, a bounded number, one of a set, a list, a flag', () => {
    expect(ruleOf(op('find').args['q'] as NonNullable<Op['args'][string]>)).toBe('text, 1 to 2000 characters');
    expect(ruleOf(op('get').args['id'] as NonNullable<Op['args'][string]>)).toBe('text, 1 to 128 characters: lower-case letters, digits and hyphens, not starting with a hyphen');
    expect(ruleOf(op('find').args['limit'] as NonNullable<Op['args'][string]>)).toBe('a whole number from 1 to 50');
    expect(ruleOf(op('find').args['lane'] as NonNullable<Op['args'][string]>)).toBe('one of keyword, hybrid');
    expect(ruleOf(op('find').args['fields'] as NonNullable<Op['args'][string]>)).toBe('a list of any length, each one of name, band, path, tags, aliases, solves, passage');
    expect(ruleOf(op('reindex').args['ids'] as NonNullable<Op['args'][string]>)).toBe('a list of 1 to 64 items, each lower-case letters, digits and hyphens, not starting with a hyphen');
    expect(ruleOf(op('reindex').args['dry'] as NonNullable<Op['args'][string]>)).toBe('true or false');
    expect(ruleOf({ type: 'string', description: 'd' })).toBe('text, at least 0 characters');
    expect(ruleOf({ type: 'integer', description: 'd' })).toBe('a whole number from 0 to any');
    expect(ruleOf({ type: 'array', minItems: 1, maxItems: 2, items: { type: 'string' }, description: 'd' })).toBe('a list of 1 to 2 items, each text');
  });

  it('writes a call as one shell line, quoting a word only when the shell would read it', () => {
    expect(shellWord('circuit-breaker#usage')).toBe('circuit-breaker#usage');
    expect(shellWord('one slow dependency')).toBe('"one slow dependency"');
    expect(shellWord('say "hi" it\'s $HOME')).toBe(`'say "hi" it'\\''s $HOME'`);
    expect(cliLineOf(op('find'), op('find').example)).toBe('node scripts/kb.mjs find "one slow dependency blocks my threads" --json');
    expect(cliLineOf(op('reindex'), op('reindex').example)).toBe('node scripts/kb.mjs reindex circuit-breaker --dry --json');
  });
});
