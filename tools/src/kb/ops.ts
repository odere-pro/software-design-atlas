/**
 * The operations the Atlas answers on all three surfaces, as data: one table
 * the CLI, the MCP server and the HTTP server are each built from, so a flag,
 * a tool argument and a query parameter cannot drift apart.
 *
 *   op         kb.mjs <op>    MCP atlas_<op>    HTTP /tools/atlas_<op>
 *   find       a symptom or question → ranked pages, the envelope
 *   brief      a design question → a cited brief
 *   get        one page, or one block of it
 *   record     the page as data, kb-record/1
 *   related    the page's typed neighbours
 *   resolve    checks a citation
 *   doc        one retrieval document, kb-rag/1
 *   ls         the catalog, filtered
 *   reindex    brings the operator's vector store level with docs/ (writes)
 *
 * Each operation names its arguments with the JSON Schema `tools/list`
 * publishes (type, length, pattern, enum, bounds), the one it is held to on
 * every surface: `argProblem` refuses what does not fit, before the handler
 * runs, on the command line as on the servers. The CLI reads the same
 * arguments as flags, `--<arg> <value>`, except the one it reads as
 * positional words (`positional`) and `json`, which is the CLI's global
 * `--json`; `cli` lists the flags only the command line takes (the store and
 * embedder, the operator's on the servers, and an alias or two).
 *
 * An operation is named once, by its key in `TABLE`: `OpName` is those keys,
 * and `OPS` is the table in its order with each name filled in.
 *
 * A handler answers by running kb.mjs in-process (`OpContext.kb`) with the
 * arguments as flags, so the JSON a tool returns is the bytes `kb.mjs <op>
 * --json` prints. `find`, `record`, `resolve` and `reindex` answer JSON always;
 * the others answer text unless the call sets `json`, and their text may be
 * shaped for a context window (a block's citations, a brief under a ceiling),
 * which kb.mjs's own text does not do. The JSON is the shared payload; the
 * text is each surface's own.
 *
 * An answer that would fill a context window is an outline instead: a whole
 * page or record past its ceiling lists its blocks and their sizes, and a
 * listing past its own counts its pages by kind, band and tag. The outline is
 * a result, not a refusal, since it says what to ask for next; `full` asks
 * for the whole answer. kb.mjs always prints it whole and has no such flag.
 *
 * Nothing here imports kb.mjs or a server at run time: spec.ts reads this
 * table while cli.ts loads, and the servers supply the context.
 */

import type { HitDoc, StoreInfo } from '../rag/lane.js';

import type { CatalogNode } from './rank.js';
import type { Relation } from './record.js';

/** What a call answers: the text, the object it holds where MCP carries that too, and whether the knowledge base refused the call. */
export interface ToolResult {
  readonly content: readonly { readonly type: 'text'; readonly text: string }[];
  readonly structuredContent?: unknown;
  readonly isError?: boolean;
}

/** A call's arguments, as checked against its schema. */
export type OpArgs = Readonly<Record<string, string | number | boolean | readonly string[]>>;

/** A JSON Schema, as an operation writes what it answers. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/** What one item of an array argument may be. */
export interface OpItems {
  readonly type: 'string';
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly enum?: readonly string[];
}

/** One argument: the JSON Schema it is published with, and what the CLI and a refusal say of it. */
export interface OpArg {
  readonly type: 'string' | 'integer' | 'boolean' | 'array';
  readonly description: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  /** The form a string must match, as an ECMAScript regular expression. */
  readonly pattern?: string;
  readonly enum?: readonly string[];
  readonly items?: OpItems;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  /** The value a call that leaves the argument out gets, on every surface. */
  readonly default?: number;
  /** `pattern` in plain words, for the refusal; never published. */
  readonly shape?: string;
  /** The placeholder a CLI flag's usage shows for the value, as `<kind>`; never published. */
  readonly value?: string;
  /** An argument only the servers take, shaping their answer: kb.mjs has no flag for it; never published. */
  readonly servers?: true;
}

/** A flag only the command line takes: its usage string, what it does, and whether the usage hides it (an alias). */
export interface CliOnlyFlag {
  readonly flag: string;
  readonly desc?: string;
  readonly hidden?: boolean;
  /** The argument this flag is another name for: the command line reads it as that argument when the argument's own flag is not given. */
  readonly alias?: string;
}

/** One kb.mjs call, as a handler hands it to `OpContext.kb`: the argv, and every value a caller gave in it. */
export interface KbCall {
  readonly argv: readonly string[];
  /** The words and flag values from the call's arguments, none of which may start with `-`. */
  readonly values: readonly string[];
}

/** Who waits for a call: the signal that they gave up on it, and how to tell them how far it is, null when they did not ask to hear. */
export interface Caller {
  readonly signal: AbortSignal;
  readonly progress: ((done: number, total: number) => void) | null;
}

/** What a handler runs against: kb.mjs in-process and the surface's log. */
export interface OpContext {
  /**
   * One kb.mjs run over the call's corpus: exit 0 is its stdout; 1 an error
   * result with its stderr, or its stdout when only that was printed
   * (`resolve`); 2 a refused call, a MisfitCall (mcp/errors.ts).
   */
  kb(call: KbCall): Promise<ToolResult>;
  /** One stderr line; the surface adds its prefix. */
  log(line: string): void;
  /** The `## cites` footer of the blocks of a page an answer holds. */
  citeFooter(id: string, blocks: readonly string[]): string;
}

/** What building a kb.mjs call reads of an operation: its name, its arguments and the one the CLI reads as words. */
export interface CallShape {
  readonly name: string;
  readonly args: Readonly<Record<string, OpArg>>;
  readonly positional?: { readonly arg: string; readonly usage: string };
}

/** One operation as `TABLE` writes it: all of it but its name, which is its key in the table. */
interface OpDef {
  /** A few words a person reads in a tool picker: the MCP annotation's title and the OpenAPI summary. */
  readonly title: string;
  /** What the tool does, for the model that picks it; the MCP and HTTP description. */
  readonly description: string;
  readonly args: Readonly<Record<string, OpArg>>;
  readonly required: readonly string[];
  /** Whether it writes: true for reindex alone. */
  readonly writes: boolean;
  /** One call over the live knowledge base, as tool arguments: the example `kb.mjs <op> --help` prints and the OpenAPI document carries. */
  readonly example: OpArgs;
  /** The argument the CLI reads as positional words, and how its usage names them. */
  readonly positional?: { readonly arg: string; readonly usage: string };
  /** The CLI's summary line, its caveat, and the flags only it takes. */
  readonly cli: { readonly desc: string; readonly note?: string; readonly flags: readonly CliOnlyFlag[] };
  /**
   * The JSON object it answers on every call, as a JSON Schema, for a client
   * that reads the answer as data. An operation that answers text, a list or
   * a document of a contract of its own has none.
   */
  readonly output?: JsonSchema;
  /** How a call is answered, `op` being this operation under its name. */
  readonly answer: (ctx: OpContext, op: CallShape, args: OpArgs) => Promise<ToolResult>;
}

/** One operation: what every surface publishes of it and how a call is answered. */
export interface Op extends Omit<OpDef, 'answer'> {
  readonly name: OpName;
  call(ctx: OpContext, args: OpArgs): Promise<ToolResult>;
}

/** A page id, a kind, a band, a tag or a block name: lower-case words joined by hyphens. */
export const NAME_PATTERN = '^[a-z0-9][a-z0-9-]*$';

const NAME_SHAPE = 'lower-case letters, digits and hyphens, not starting with a hyphen';

/** The lanes `find` ranks by. */
export const FIND_LANES = ['keyword', 'hybrid'] as const;

/** How many hits `find` returns when the call names no limit. */
export const FIND_LIMIT = 5;

/** The most hits one `find` call returns. */
export const FIND_MAX = 50;

/** What a hit carries only when the call names it in `fields`: facts of its page, and the words of its document. */
export const FIND_FIELDS = ['name', 'band', 'path', 'tags', 'aliases', 'solves', 'passage'] as const;

/** The longest passage a hit quotes from its document, in characters: a few list items or a paragraph. */
export const PASSAGE_MAX = 600;

/** The longest matched line a hit or a brief quotes, in characters, as kb.mjs prints it. */
export const WHY_MAX = 150;

/** The longest whole page, or set of several blocks, `atlas_get` returns as text without `full`, in characters. */
export const GET_CEILING = 8000;

/** The longest whole page `atlas_get` returns as JSON without `full`, in characters. */
export const GET_JSON_CEILING = 20_000;

/** The longest whole record `atlas_record` returns without `full`, in characters. */
export const RECORD_CEILING = 40_000;

/** The longest listing `atlas_ls` returns as text without `full`, in characters: over any one band or tag, under the whole catalog. */
export const LS_CEILING = 10_000;

/** The same for its JSON, whose rows carry every catalog fact: about what a client's cap on one tool answer lets through. */
export const LS_JSON_CEILING = 100_000;

/** How many pages `brief` covers when the call names no limit. */
export const BRIEF_MATCHES = 3;

/** The most pages one `brief` call covers. */
export const BRIEF_MAX = 10;

/** The longest `atlas_brief` text, in characters. */
export const BRIEF_CEILING = 4000;

/** The most page ids one `reindex` call names. */
export const REINDEX_MAX_IDS = 64;

const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

/** The text of a result's one item. */
export const textOf = (r: ToolResult): string => (r.content[0] as { text: string }).text;

/** The longest name an argument takes: a page id, a band, a tag. */
export const MAX_ID = 128;

const nameArg = (value: string, description: string): OpArg => ({ type: 'string', minLength: 1, maxLength: MAX_ID, pattern: NAME_PATTERN, shape: NAME_SHAPE, value, description });

const ID = nameArg('<id>', 'A page id, the file name of its page without .md: circuit-breaker, cache-stampede, bitly.');
const KIND = nameArg('<kind>', 'Only pages of this kind: pattern, hazard, theme, principle, design, capability or comparison.');
const BAND = nameArg('<band>', 'Only pages in this band, a pattern area such as resilience or caching; for another kind, the kind itself.');
const TAG = nameArg('<tag>', 'Only pages carrying this tag, such as latency or messaging.');
const FULL_ARG: OpArg = { type: 'boolean', servers: true, description: 'The whole answer, however long, where an outline would stand in for it.' };
const JSON_ARG: OpArg = { type: 'boolean', description: 'Answer as one JSON object, the one kb.mjs prints with --json, instead of text.' };
const BLOCKS: OpArg = {
  type: 'string',
  minLength: 1,
  maxLength: MAX_ID,
  pattern: '^[a-z0-9][a-z0-9-]*(?:,[a-z0-9][a-z0-9-]*)*$',
  shape: 'block names of lower-case letters, digits and hyphens, joined by commas',
  description: '',
};

/** A matched line cut to WHY_MAX characters, as kb.mjs prints it. */
export const clip = (why: string | null): string | null => (why === null || why.length <= WHY_MAX ? why : `${why.slice(0, WHY_MAX)}…`);

/** What `find` answers with `--json`, and `atlas_find` always: one JSON object. */
export interface FindEnvelope {
  readonly lane: (typeof FIND_LANES)[number];
  readonly store: StoreInfo | null;
  /** Why a hybrid call was answered on the keyword lane; null when it was not. */
  readonly fallback: string | null;
  /** The hybrid strategy, its settings and what it did; null on the keyword lane. */
  readonly settings: string | null;
  readonly hits: readonly Record<string, unknown>[];
}

/**
 * One compact hit: id, kind, essence, the matched line and the document, then
 * each of `fields` the call named, in FIND_FIELDS order; a passage is null
 * where the hit has no document to quote.
 */
export function hitOf(node: CatalogNode, why: string | null, doc: HitDoc | null, passage: string | null, fields: readonly string[]): Record<string, unknown> {
  const hit: Record<string, unknown> = { id: node.id, kind: node.kind, essence: node.essence, why: clip(why), doc };
  for (const f of FIND_FIELDS) if (fields.includes(f)) hit[f] = f === 'passage' ? passage : (node[f] ?? []);
  return hit;
}

/** A page as `brief --json` prints it. */
type FoundRow = CatalogNode & { readonly why: string | null };

/** What kb.mjs `brief --json` prints, as `briefText` reads it. */
export interface BriefJson {
  readonly query: string;
  readonly matches: readonly FoundRow[];
  readonly theme: { readonly id: string; readonly decide: string | null } | null;
  readonly related: Readonly<Record<string, readonly Relation[]>>;
}

/**
 * The rows of a theme's decide table that name one of `pages`, by id or by
 * name, after the table's header row; null when no row does.
 */
export function decideRows(decide: string, pages: readonly { readonly id: string; readonly name: string }[]): string[] | null {
  const table = decide.split('\n').filter((l) => l.startsWith('|'));
  const names = pages.flatMap((p) => [p.id.toLowerCase(), p.id.replace(/-/g, ' ').toLowerCase(), p.name.toLowerCase()]);
  const rows = table.slice(1).filter((row) => names.some((n) => row.toLowerCase().includes(n)));
  return rows.length === 0 ? null : [table[0] as string, ...rows];
}

/**
 * kb.mjs `brief --json` as `atlas_brief`'s text, under `ceiling` characters.
 * The matches and the footer always print; the decide rows and then the
 * first page's relations take what is left, one line at a time, and a line
 * that would cross the ceiling ends its section with a pointer to the tool
 * that has the rest. A section with no line that fits prints nothing.
 */
export function briefText(b: BriefJson, ceiling: number = BRIEF_CEILING): string {
  if (b.matches.length === 0) return `no match for "${b.query}"`;
  const lines = [`# brief: ${b.query}`, '', '## matches', ''];
  for (const m of b.matches) {
    lines.push(`${m.id}  (${m.kind}/${m.band})  — ${m.essence}`);
    if (m.why !== null) lines.push(`    ↳ ${clip(m.why) as string}`);
  }
  const foot = ['', 'Next: atlas_get <id> with block usage or tradeoffs; it ends with the block\'s citations.'];
  const size = (more: readonly string[]): number => [...lines, ...more, ...foot].join('\n').length;
  const fit = (section: readonly string[], rest: string): void => {
    for (const [i, line] of section.entries()) {
      if (size([line, rest]) > ceiling) {
        if (i > 0) lines.push(rest);
        return;
      }
      lines.push(line);
    }
  };
  if (b.theme !== null) {
    const rows = b.theme.decide === null ? null : decideRows(b.theme.decide, b.matches);
    const why = b.theme.decide === null ? '(no decide block on this theme)' : '(no decide row names these pages)';
    fit(['', `## theme: ${b.theme.id} — decide rows naming these pages`, '', ...(rows ?? [why])], `… more rows: atlas_get ${b.theme.id} with block decide`);
  }
  const first = Object.keys(b.related)[0];
  if (first !== undefined) {
    const rels: string[] = [];
    let label = '';
    for (const rel of b.related[first] as readonly Relation[]) {
      if (rel.label !== label) rels.push(`${rel.label}:`);
      label = rel.label;
      rels.push(`  ${rel.to}${rel.note === '' ? '' : ` — ${rel.note}`}`);
    }
    fit(['', `## related: ${first}`, '', ...rels], `  … more: atlas_related ${first}`);
  }
  return [...lines, ...foot].join('\n');
}

/**
 * The kb.mjs call an operation's arguments stand for: the positional words,
 * then each other argument the call gave as a flag in the table's order (a
 * boolean as a bare flag when true, a list joined by commas), then `--json`
 * when `json` is set. An argument only the servers take is left out.
 */
export function kbCallOf(op: CallShape, args: OpArgs, json: boolean): KbCall {
  const words: string[] = [];
  const flags: string[] = [];
  const values: string[] = [];
  for (const [key, spec] of Object.entries(op.args)) {
    const v = args[key];
    if (v === undefined || key === 'json' || spec.servers === true) continue;
    if (key === op.positional?.arg) {
      const given = Array.isArray(v) ? (v as readonly string[]) : [String(v)];
      words.push(...given);
      values.push(...given);
    } else if (spec.type === 'boolean') {
      if (v === true) flags.push(`--${key}`);
    } else {
      const value = Array.isArray(v) ? (v as readonly string[]).join(',') : String(v);
      flags.push(`--${key}`, value);
      values.push(value);
    }
  }
  return { argv: [op.name, ...words, ...flags, ...(json ? ['--json'] : [])], values };
}

/** Run `op` with `args` as kb.mjs, as JSON when `json` is set. */
const run = (ctx: OpContext, op: CallShape, args: OpArgs, json: boolean): Promise<ToolResult> => ctx.kb(kbCallOf(op, args, json));

/** The answer of an operation that answers kb.mjs's own, text or JSON as the call's `json` asks. */
const plain: OpDef['answer'] = (ctx, op, args) => run(ctx, op, args, args['json'] === true);

/** The answer of an operation that answers kb.mjs's JSON on every call. */
const alwaysJson: OpDef['answer'] = (ctx, op, args) => run(ctx, op, args, true);

/** The JSON Schema of a value that may be null. */
const orNull = (type: string): JsonSchema => ({ type: [type, 'null'] });
const STRING: JsonSchema = { type: 'string' };
const STRINGS: JsonSchema = { type: 'array', items: STRING };

/** An object's JSON Schema with every one of `properties` required but the `optional` ones; a key it does not list may come beside them. */
const objectOf = (properties: Readonly<Record<string, JsonSchema>>, optional: Readonly<Record<string, JsonSchema>> = {}, type: unknown = 'object'): JsonSchema => ({
  type,
  properties: { ...properties, ...optional },
  required: Object.keys(properties),
});

/** What `find` answers, as `tools/list` publishes it: the shape of kb-mcp-1.json's `find`, which says what each key means. */
const FIND_OUTPUT = objectOf({
  lane: STRING,
  store: objectOf({ path: STRING, embedder: STRING, fingerprint: orNull('string'), fresh: { type: 'boolean' }, staleDocs: { type: 'integer' } }, {}, ['object', 'null']),
  fallback: orNull('string'),
  settings: orNull('string'),
  hits: {
    type: 'array',
    items: objectOf(
      { id: STRING, kind: STRING, essence: STRING, why: orNull('string'), doc: objectOf({ id: STRING, path: STRING, cite: orNull('string') }, {}, ['object', 'null']) },
      { name: STRING, band: STRING, path: STRING, tags: STRINGS, aliases: STRINGS, solves: STRINGS, passage: orNull('string') },
    ),
  },
});

/** What `reindex` answers, the same way: the shape of kb-cli-1.json's `reindex`. */
const REINDEX_OUTPUT = objectOf({
  fingerprint: STRING,
  store: STRING,
  embedder: STRING,
  added: { type: 'integer' },
  changed: { type: 'integer' },
  removed: { type: 'integer' },
  unchanged: { type: 'integer' },
  seconds: { type: 'number' },
  fresh: { type: 'boolean' },
});

/** The vector store flag, the command line's own on `find` and `reindex`; the servers' store is the operator's. */
const STORE_FLAG: CliOnlyFlag = { flag: '--store <spec>', desc: 'the vector store, sqlite:<path> or file:<path>; ATLAS_RAG_STORE when left out' };

/** The embedder flag beside STORE_FLAG. */
const EMBED_FLAG: CliOnlyFlag = { flag: '--embed <spec>', desc: 'the store\'s embedder, as in ollama:qwen3-embedding:8b; ATLAS_RAG_EMBED when left out, else what the store records' };

/** `--n`, the short name of `--limit` on `find` and `brief`, taken and never printed. */
const LIMIT_ALIAS: CliOnlyFlag = { flag: '--n <n>', desc: 'the same as --limit', hidden: true, alias: 'limit' };

const FIND: OpDef = {
  title: 'Find pages for a problem',
  description:
    'Find Atlas pages (software design patterns, hazards, principles, themes, worked system designs, cloud capabilities, product comparisons) from a symptom or question in plain words, such as "one slow dependency blocks my threads". The way in when you can describe a problem but not name its pattern. Answers one JSON object: hits, best first, each with id, kind, essence, why (the line that matched) and, on the hybrid lane, doc, its nearest passage with a citation; then lane, store, fallback and settings, which say how they were ranked. Read a hit next with atlas_get.',
  args: {
    q: { type: 'string', minLength: 1, maxLength: 2000, description: 'The symptom, problem or question, in plain words.' },
    kind: KIND,
    band: BAND,
    limit: { type: 'integer', minimum: 1, maximum: FIND_MAX, default: FIND_LIMIT, description: `The most pages to return, 1 to ${String(FIND_MAX)}; ${String(FIND_LIMIT)} when left out.` },
    lane: {
      type: 'string',
      enum: FIND_LANES,
      description:
        'keyword: by the words of the question. hybrid: that ranking, with vector search over the server\'s store where those words leave the first page in doubt, which can reach a page that shares none of them. The default is hybrid when the server has a store, else keyword.',
    },
    fields: {
      type: 'array',
      items: { type: 'string', enum: FIND_FIELDS },
      description: `More for each hit, from ${FIND_FIELDS.join(', ')}. passage is what the hit's document says, up to ${String(PASSAGE_MAX)} characters, to quote under its doc.cite; null on the keyword lane.`,
    },
    tag: TAG,
  },
  required: ['q'],
  writes: false,
  example: { q: 'one slow dependency blocks my threads' },
  positional: { arg: 'q', usage: '<query…>' },
  cli: {
    desc: 'Search names, essences, aliases, tags and symptoms. The way in from a symptom you can describe but cannot name.',
    note: 'A store, from --store or ATLAS_RAG_STORE, makes hybrid the default lane. A hybrid find ends with one line naming its lane: the store and whether it is fresh, or why it fell back to the keyword lane. With --json it prints the atlas_find envelope of kb-mcp/1 on either lane. With a filter and no query it lists every page the filters keep, as ls does.',
    flags: [LIMIT_ALIAS, STORE_FLAG, EMBED_FLAG],
  },
  output: FIND_OUTPUT,
  answer: callFind,
};

/**
 * `atlas_find`: kb.mjs `find --json`, the envelope. A hybrid call that fell
 * back says why in one stderr line, beside the envelope's own `fallback`.
 */
async function callFind(ctx: OpContext, op: CallShape, args: OpArgs): Promise<ToolResult> {
  const r = await run(ctx, op, args, true);
  if (r.isError === true) return r;
  const { fallback } = JSON.parse(textOf(r)) as FindEnvelope;
  if (fallback !== null) ctx.log(`atlas_find answered on the keyword lane: ${fallback}`);
  return r;
}

const BRIEF: OpDef = {
  title: 'Brief a design question',
  description: `Ground a design question in one call, as text under ${String(BRIEF_CEILING)} characters: the ${String(BRIEF_MATCHES)} best-matching pages with the line that matched, the rows of the governing theme's decision table that name them, and the first page's typed neighbours. Start here, then read blocks with atlas_get. With json, the whole brief as one JSON object, uncut.`,
  args: {
    q: { type: 'string', minLength: 1, maxLength: 2000, description: 'The design question or problem, in plain words.' },
    limit: { type: 'integer', minimum: 1, maximum: BRIEF_MAX, default: BRIEF_MATCHES, description: `The most pages to cover, 1 to ${String(BRIEF_MAX)}; ${String(BRIEF_MATCHES)} when left out.` },
    kind: KIND,
    band: BAND,
    tag: TAG,
    theme: nameArg('<id>', 'The theme whose decision table to read, by id; the one that governs the matches when left out.'),
    json: JSON_ARG,
  },
  required: ['q'],
  writes: false,
  example: { q: 'one slow dependency blocks my threads' },
  positional: { arg: 'q', usage: '<query…>' },
  cli: {
    desc: 'One-call scout bundle: the find hits, the governing theme\'s decide table, and the typed neighbours of the top hits.',
    note: 'Replaces the three to six calls an agent otherwise spends putting exactly this sequence together.',
    flags: [LIMIT_ALIAS],
  },
  answer: callBrief,
};

/** `atlas_brief`: kb.mjs `brief --json`, as briefText prints it unless the call asks for the JSON. */
async function callBrief(ctx: OpContext, op: CallShape, args: OpArgs): Promise<ToolResult> {
  const r = await run(ctx, op, args, true);
  if (r.isError === true || args['json'] === true) return r;
  return text(briefText(JSON.parse(textOf(r)) as BriefJson));
}

const GET: OpDef = {
  title: 'Read a page or one block',
  description: `Read one Atlas page by id, as the blocks you name: usage (when to reach for it), tradeoffs, explain, structure, variations, sketch (code), production, wild, examples; a case study has its own, such as requirements and deepdives. The answer ends with its citations, one a line, as <page id>#<element id>@<fp>: quote one to cite exactly what you used. With no block, a page over ${String(GET_CEILING)} characters answers as an outline of its blocks and their sizes; an unknown block returns the list. With json, one JSON object with the page's metadata, relations and themes. full returns a long answer whole.`,
  args: {
    id: ID,
    block: { ...BLOCKS, value: '<a,b>', description: 'Only these blocks, comma-separated, such as usage or usage,tradeoffs.' },
    json: { type: 'boolean', description: 'Answer as one JSON object instead of text.' },
    full: FULL_ARG,
  },
  required: ['id'],
  writes: false,
  example: { id: 'circuit-breaker', block: 'usage' },
  positional: { arg: 'id', usage: '<id>' },
  cli: {
    desc: 'One page, cleaned of markup and navigation — or the blocks of it you name.',
    note: 'On the `wild` and `production` blocks, `--json` also dumps `items` in the writers\' own shape — edit one entry and hand the lot back, rather than re-typing the neighbours from rendered prose and dropping their inline `<code>`. On `examples`, `--json` dumps `{good, bad}`, each item `{lead, note}` plus `sketch: {lang, code}` when it has one; on `usecases`, a list of `{lead, note}`; a link in a note comes back as `[term](path.md)`. On `explain`, `--json` dumps `{text, example}`, plus `costs` when the block has a costs list and `exampleLang` and `exampleCaption` when the example is a sketch; a link in the text or a cost note comes back as `[term](path.md)`.',
    flags: [{ flag: '--diagrams', desc: 'keep the mermaid source, omitted by default as noise' }],
  },
  answer: callGet,
};

/** What kb.mjs `get --json` prints, as far as its text reads it. */
export interface PageJson {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly band: string;
  readonly group: string;
  readonly essence: string;
  readonly path: string;
  readonly source: string;
  readonly blocks: Readonly<Record<string, string>>;
}

/**
 * A page as kb.mjs `get` prints it as text: its header when the call asked
 * for the whole page, then each block under its heading. kb.mjs prints this,
 * and `atlas_get` measures it against GET_CEILING from the one JSON run.
 */
export function pageText(p: PageJson, whole: boolean): string {
  const lines = whole
    ? [`# ${p.name}  [${p.id}]`, `${p.kind} · ${p.band}${p.group !== p.band ? ` · ${p.group}` : ''}`, `essence: ${p.essence}`, `path: ${p.path}`, `source: ${p.source}`]
    : [];
  for (const [name, body] of Object.entries(p.blocks)) lines.push(`\n## ${name}\n`, body);
  return lines.join('\n');
}

/** A number as an answer prints it: 24,872. */
const n = (v: number): string => v.toLocaleString('en-US');

/** Blocks and their sizes, one a line, the names padded to one width. */
function sizeLines(sizes: Readonly<Record<string, number>>): string[] {
  const width = Math.max(...Object.keys(sizes).map((b) => b.length));
  return Object.entries(sizes).map(([name, size]) => `  ${name.padEnd(width)}  ${n(size)}`);
}

/** The JSON that stands in for a document over its ceiling: what it is and the size of each part, and what to ask for next. */
const outlineJson = (outline: Readonly<Record<string, unknown>>, next: string): ToolResult => text(JSON.stringify({ outline, next }, null, 2));

/** What an outline of a page or a record says to ask for next. */
const NEXT_BLOCKS = 'Ask for the blocks you need by name, as block "usage,tradeoffs", or for the whole with full.';

/** The text that stands in for a whole page over GET_CEILING: its header, its description, and each other block's size. */
function pageOutline(page: PageJson, length: number): string {
  const { description, ...rest } = page.blocks;
  const sizes = Object.fromEntries(Object.entries(rest).map(([name, t]) => [name, t.length]));
  return [
    pageText({ ...page, blocks: description === undefined ? {} : { description } }, true),
    '\n## blocks\n',
    `The page is ${n(length)} characters, so this is its outline. ${NEXT_BLOCKS} Each block and its size in characters:`,
    ...sizeLines(sizes),
  ].join('\n');
}

/**
 * The blocks a call named, as text, ended by their citations: in the order
 * the call named them, each whole, and those that would take the answer past
 * GET_CEILING left out by name and size, the first never.
 */
function pickedText(ctx: OpContext, page: PageJson, full: boolean): string {
  const kept: Record<string, string> = {};
  const left: string[] = [];
  let size = 0;
  for (const [name, body] of Object.entries(page.blocks)) {
    if (full || size === 0 || size + body.length <= GET_CEILING) {
      kept[name] = body;
      size += body.length;
    } else left.push(`${name} (${n(body.length)})`);
  }
  const more = left.length === 0 ? [] : [`Left out, past ${n(GET_CEILING)} characters in one answer: ${left.join(', ')}. Ask for them in a call of their own.`];
  return [pageText({ ...page, blocks: kept }, false), ...more, ctx.citeFooter(page.id, Object.keys(kept))].join('\n\n');
}

/**
 * `atlas_get`: kb.mjs `get`, read once, as JSON, which holds the text and
 * each block's size. The JSON answer is kb.mjs's own, or the outline of a
 * whole page past GET_JSON_CEILING. As text, the blocks named end with their
 * citations and a whole page past GET_CEILING is its outline.
 */
async function callGet(ctx: OpContext, op: CallShape, args: OpArgs): Promise<ToolResult> {
  const r = await run(ctx, op, args, true);
  if (r.isError === true) return r;
  const page = JSON.parse(textOf(r)) as PageJson;
  const picked = args['block'] !== undefined;
  const full = args['full'] === true;
  if (args['json'] === true) {
    const length = textOf(r).length;
    if (full || picked || length <= GET_JSON_CEILING) return r;
    const { id, name, kind, band, group, essence, path, source } = page;
    return outlineJson({ id, name, kind, band, group, essence, path, source, chars: length, blocks: Object.fromEntries(Object.entries(page.blocks).map(([b, t]) => [b, t.length])) }, NEXT_BLOCKS);
  }
  if (picked) return text(pickedText(ctx, page, full));
  const whole = pageText(page, true);
  return text(full || whole.length <= GET_CEILING ? whole : pageOutline(page, whole.length));
}

const RECORD: OpDef = {
  title: 'Read a page as data',
  description: `One Atlas page as its kb-record/1 JSON, for programs: every block as typed nodes with element ids and fingerprints, the typed relations, links and anchors. A whole record is about 70 KB, so over ${n(RECORD_CEILING)} characters it answers as the list of its blocks and their sizes unless full is set; pass block to keep a few. To read and cite, use atlas_get.`,
  args: { id: ID, block: { ...BLOCKS, value: '<a,b>', description: 'Only these blocks, comma-separated, such as tradeoffs or usage,tradeoffs; the record\'s `scope` lists the ones kept.' }, full: FULL_ARG },
  required: ['id'],
  writes: false,
  example: { id: 'circuit-breaker', block: 'tradeoffs' },
  positional: { arg: 'id', usage: '<id>' },
  cli: {
    desc: 'One page as a record (kb-record/1): every block as typed nodes with element ids and fingerprints, the typed relations, the links and the anchors.',
    note: 'Always JSON: --json is accepted and changes nothing. Cite an element as <id>#<element id>@<fp>, with the `fp` the record gives it, and check the citation later with `resolve`.',
    flags: [{ flag: '--all', desc: 'every page, one compact record per line in `ls` order (JSON Lines), in place of one id' }],
  },
  answer: callRecord,
};

/** What an outline reads of a kb-record/1 document. */
interface RecordJson {
  readonly contract: string;
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly description: string;
  readonly blocks: readonly { readonly id: string }[];
}

/** `atlas_record`: kb.mjs `record`, or the outline of a whole record past RECORD_CEILING. */
async function callRecord(ctx: OpContext, op: CallShape, args: OpArgs): Promise<ToolResult> {
  const r = await run(ctx, op, args, true);
  const { length } = textOf(r);
  if (r.isError === true || args['full'] === true || args['block'] !== undefined || length <= RECORD_CEILING) return r;
  const { contract, id, title, kind, description, blocks } = JSON.parse(textOf(r)) as RecordJson;
  return outlineJson({ of: contract, id, title, kind, description, chars: length, blocks: Object.fromEntries(blocks.map((b) => [b.id, JSON.stringify(b, null, 2).length])) }, NEXT_BLOCKS);
}

const RELATED: OpDef = {
  title: 'List a page\'s neighbours',
  description:
    'The typed neighbours of an Atlas page as text, grouped by relation (combines with, alternative to, confused with, mitigates and more), each with its note, and the themes the page belongs to. Use it to widen a design from one pattern to those it needs or competes with. With json, the relations as a JSON list.',
  args: { id: ID, json: JSON_ARG },
  required: ['id'],
  writes: false,
  example: { id: 'circuit-breaker' },
  positional: { arg: 'id', usage: '<id>' },
  cli: { desc: 'The typed neighbours — what it combines with, what replaces it, what it gets confused for.', flags: [] },
  answer: plain,
};

const RESOLVE: OpDef = {
  title: 'Check a citation',
  description:
    'Check a citation of the Atlas, such as circuit-breaker#tradeoffs-con-2@<fp> or circuit-breaker#usage: the cited element as JSON with its status, ok (there, in the cited words), moved, ambiguous, changed or gone. Anything but ok is an error result that still carries the JSON.',
  args: {
    cite: {
      type: 'string',
      minLength: 1,
      maxLength: 256,
      pattern: '^[a-z0-9][a-z0-9./:_-]*#[a-z0-9][a-z0-9-]*(?:@[0-9a-f]+)?$',
      shape: '<page id>#<element id or block>, optionally @<fp>',
      description: 'The citation: <page id>#<element id or block name>, optionally @<fp>.',
    },
  },
  required: ['cite'],
  writes: false,
  example: { cite: 'circuit-breaker#usage' },
  positional: { arg: 'cite', usage: '<ref…>' },
  cli: {
    desc: 'Check citations: is each <id>#<element>@<fp> still there, moved, changed or gone? Prints one line per ref, or a JSON array with --json.',
    note: 'A ref is <id>#<element id>, with @<fp> to pin the words (a block, <id>#<block name>, takes no pin: its id is its name, so a pin on one is ignored); a docs/…/x.md path, a …/x.html path or a site URL ending in either stands for the id. Each is ok (there, and the words are the cited ones), moved (the words are on another id now), ambiguous, changed or gone. Exit 0 when every ref is ok, and 1 when any is not, with --json too; a ref with no # is exit 2. The command line takes several refs at once; the tool takes one.',
    flags: [],
  },
  answer: alwaysJson,
};

const DOC: OpDef = {
  title: 'Read one retrieval document',
  description:
    'One retrieval document (kb-rag/1) by its id, as markdown with its frontmatter: a page\'s card, <page id>/card, or one block or section, <page id>/<block>[/<part>], such as circuit-breaker/tradeoffs/pro. A hybrid atlas_find hit names one in doc.id. Its `cite` list says what an answer built from it cites. With json, { path, frontmatter, body }.',
  args: {
    doc: {
      type: 'string',
      minLength: 1,
      maxLength: 256,
      pattern: '^[a-z0-9][a-z0-9-]*(?:\\/[a-z0-9][a-z0-9/-]*)?$',
      shape: '<page id>/<document>, as in circuit-breaker/card',
      description: 'The document id, such as circuit-breaker/card.',
    },
    json: JSON_ARG,
  },
  required: ['doc'],
  writes: false,
  example: { doc: 'circuit-breaker/card' },
  positional: { arg: 'doc', usage: '<doc>' },
  cli: {
    desc: 'One retrieval document (kb-rag/1) by its id, <page id>/card or <page id>/<block>[/<part>]: the markdown with its frontmatter, as make rag writes it.',
    note: 'A page id alone, or a document the page lacks, is refused with the list of the page\'s documents.',
    flags: [],
  },
  answer: plain,
};

const LS: OpDef = {
  title: 'List the catalog',
  description:
    'The Atlas catalog, one page to a line, id and essence, filtered by kind, band or tag. Unfiltered, or when a filter keeps too many to list, it counts the pages by kind, band and tag instead, to narrow the next call; full lists them all. atlas_find is the way in from a problem. With json, the rows as a JSON list.',
  args: { kind: KIND, band: BAND, tag: TAG, json: JSON_ARG, full: FULL_ARG },
  required: [],
  writes: false,
  example: { band: 'distributed' },
  cli: { desc: 'List pages, filtered.', flags: [] },
  answer: callLs,
};

/** How many of `rows` carry each value of one fact, the commonest first. */
function countsOf(rows: readonly CatalogNode[], of: (n: CatalogNode) => readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const v of rows.flatMap(of)) counts.set(v, (counts.get(v) ?? 0) + 1);
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]));
}

/**
 * `atlas_ls`: kb.mjs `ls`, or, for a listing past its ceiling, how many of
 * its pages each kind, band and tag holds, for each the call did not filter
 * by. A band named as its kind, which every kind but the pattern has, is left
 * to the kind.
 */
async function callLs(ctx: OpContext, op: CallShape, args: OpArgs): Promise<ToolResult> {
  const json = args['json'] === true;
  const r = await run(ctx, op, args, json);
  const { length } = textOf(r);
  if (r.isError === true || args['full'] === true || length <= (json ? LS_JSON_CEILING : LS_CEILING)) return r;
  const rows = JSON.parse(textOf(json ? r : await run(ctx, op, args, true))) as readonly CatalogNode[];
  const facts = {
    kind: countsOf(rows, (row) => [row.kind]),
    band: countsOf(rows, (row) => (row.band === row.kind ? [] : [row.band])),
    tag: countsOf(rows, (row) => row.tags ?? []),
  };
  const counts = Object.fromEntries(Object.entries(facts).filter(([fact]) => args[fact] === undefined));
  const next = 'Narrow the next call by one of these, or list every page with full.';
  if (json) return outlineJson({ pages: rows.length, chars: length, ...counts }, next);
  const lines = Object.entries(counts).map(([fact, of]) => `${fact}: ${Object.entries(of).map(([v, c]) => `${v} ${String(c)}`).join(' · ')}`);
  return text([`${n(rows.length)} pages, too many to list in one answer. ${next}`, '', ...lines].join('\n'));
}

const REINDEX: OpDef = {
  title: 'Reindex the vector store',
  description:
    'Bring the operator\'s vector store level with the pages as they stand; the one tool that writes. It embeds the documents that are new or changed and removes the ones gone; ids keeps it to those pages, and dry only counts. Answers one JSON object with the counts and whether the store is now fresh. Call it after changing a page. One runs at a time: a second is refused while the first holds the store\'s lock.',
  args: {
    ids: {
      type: 'array',
      minItems: 1,
      maxItems: REINDEX_MAX_IDS,
      items: { type: 'string', minLength: 1, maxLength: MAX_ID, pattern: NAME_PATTERN },
      shape: NAME_SHAPE,
      description: `Only these pages, by id, at most ${String(REINDEX_MAX_IDS)}; every page when left out.`,
    },
    dry: { type: 'boolean', description: 'Count what would change, and embed and write nothing.' },
  },
  required: [],
  writes: true,
  example: { ids: ['circuit-breaker'], dry: true },
  positional: { arg: 'ids', usage: '[<id>…]' },
  cli: {
    desc: 'Bring the vector store level with docs/: cut the corpus again and embed only what changed, for the pages named or every page.',
    note: 'The store is --store, else ATLAS_RAG_STORE, and is required; the embedder is the one the store records. One reindex runs at a time, through a lock file beside the store. Each writer takes --reindex to run this for the pages it wrote.',
    flags: [STORE_FLAG, EMBED_FLAG],
  },
  output: REINDEX_OUTPUT,
  answer: alwaysJson,
};

/** Every operation under its name, in the order `tools/list` and the usage show them. */
const TABLE = { find: FIND, brief: BRIEF, get: GET, record: RECORD, related: RELATED, resolve: RESOLVE, doc: DOC, ls: LS, reindex: REINDEX } satisfies Readonly<Record<string, OpDef>>;

/** The names of the operations: the keys of the table. */
export type OpName = keyof typeof TABLE;

/** `def` as the operation `name`, whose `call` answers as it under that name. */
function named(name: OpName, def: OpDef): Op {
  const { answer, ...rest } = def;
  const op: Op = { name, ...rest, call: (ctx, args) => answer(ctx, op, args) };
  return op;
}

/** Every operation, in the table's order. */
export const OPS: readonly Op[] = (Object.keys(TABLE) as OpName[]).map((name) => named(name, TABLE[name]));

/** The operation named `name`, or undefined. */
export const opOf = (name: string): Op | undefined => OPS.find((o) => o.name === name);

/**
 * The CLI's read commands that are no operation: kb.mjs's authoring and
 * maintenance surface, and `spec`, the table itself, which the servers do not
 * serve as a tool (the HTTP server publishes it as its OpenAPI document).
 */
const SUPERSET_NAMES = ['backlinks', 'refs', 'validate', 'graph', 'spec'] as const;

/** A read command of the CLI's superset. */
export type SupersetName = (typeof SUPERSET_NAMES)[number];

/** The superset's commands, as a list of names any word may be looked up in. */
export const CLI_SUPERSET: readonly string[] = SUPERSET_NAMES;

/** The placeholder a flag's usage shows for an argument's value. */
export function argValueOf(arg: OpArg): string {
  if (arg.value !== undefined) return arg.value;
  if (arg.enum !== undefined) return `<${arg.enum.join('|')}>`;
  if (arg.type === 'integer') return arg.default === undefined ? '<n>' : `<${String(arg.default)}>`;
  if (arg.type === 'array') return '<a,b>';
  return '<name>';
}

/** Each pattern compiled once, on its first use; a RegExp with no flags keeps no state between tests, so one serves every call. */
const compiled = new Map<string, RegExp>();

function regexOf(pattern: string): RegExp {
  let re = compiled.get(pattern);
  if (re === undefined) {
    re = new RegExp(pattern);
    compiled.set(pattern, re);
  }
  return re;
}

/**
 * Why `args` does not fit `op`'s arguments, or null when they do: a missing
 * required argument, one the operation does not name, a value of the wrong
 * type, an empty string, a string over its length or outside its pattern, an
 * integer outside its bounds, a value outside its enum, a list of the wrong
 * length or an item that does not fit.
 */
export function argProblem(op: Pick<Op, 'args' | 'required'>, args: Readonly<Record<string, unknown>>): string | null {
  for (const key of op.required) {
    if (Object.hasOwn(args, key)) continue;
    const strays = Object.keys(args).filter((k) => !Object.hasOwn(op.args, k));
    return `missing argument "${key}"${strays.length === 0 ? '' : `; it has no "${strays.join('", "')}", and takes ${Object.keys(op.args).join(', ')}`}`;
  }
  for (const [key, v] of Object.entries(args)) {
    const p = Object.hasOwn(op.args, key) ? op.args[key] : undefined;
    if (p === undefined) return `unknown argument "${key}"; this tool takes ${Object.keys(op.args).join(', ')}`;
    const fits = p.type === 'integer' ? Number.isInteger(v) : p.type === 'array' ? Array.isArray(v) : typeof v === p.type;
    if (!fits) return `"${key}" is ${p.type === 'integer' || p.type === 'array' ? 'an' : 'a'} ${p.type}`;
    if (p.type === 'string') {
      const s = v as string;
      if (p.minLength !== undefined && s.length < p.minLength) return `"${key}" is not empty`;
      if (p.maxLength !== undefined && s.length > p.maxLength) return `"${key}" is at most ${String(p.maxLength)} characters long`;
      if (p.pattern !== undefined && !regexOf(p.pattern).test(s)) return `"${key}" is ${p.shape ?? `of the form /${p.pattern}/`}`;
      if (p.enum !== undefined && !p.enum.includes(s)) return `"${key}" is one of ${p.enum.join(', ')}`;
    }
    if (p.minimum !== undefined && (v as number) < p.minimum) return `"${key}" is ${String(p.minimum)} or more`;
    if (p.maximum !== undefined && (v as number) > p.maximum) return `"${key}" is ${String(p.maximum)} or less`;
    if (p.type === 'array') {
      const list = v as readonly unknown[];
      if (p.minItems !== undefined && list.length < p.minItems) return `"${key}" holds at least ${String(p.minItems)}`;
      if (p.maxItems !== undefined && list.length > p.maxItems) return `"${key}" holds at most ${String(p.maxItems)}`;
      const items = p.items as OpItems;
      const allowed = items.enum;
      if (allowed !== undefined) {
        const bad = list.find((x) => typeof x !== 'string' || !allowed.includes(x));
        if (bad !== undefined) return `"${key}" holds only ${allowed.join(', ')}, not ${JSON.stringify(bad)}`;
      }
      const pattern = items.pattern === undefined ? null : regexOf(items.pattern);
      const bad = list.find((x) => typeof x !== 'string' || x.length < (items.minLength ?? 0) || x.length > (items.maxLength ?? Infinity) || (pattern !== null && !pattern.test(x)));
      if (bad !== undefined) return `"${key}" holds ${p.shape ?? 'strings'}, not ${JSON.stringify(bad)}`;
    }
  }
  return null;
}

/** A tool's input schema, as `tools/list` publishes it. */
export interface InputSchema {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

/** The keys an argument publishes, in the order kb-mcp-1.json's argument definitions list them. */
const PUBLISHED: readonly (keyof OpArg)[] = ['type', 'minLength', 'minimum', 'maximum', 'minItems', 'maxItems', 'enum', 'items', 'description', 'maxLength', 'pattern'];

/** The keys an array item publishes, in the order the item definitions list them. */
const PUBLISHED_ITEM: readonly (keyof OpItems)[] = ['type', 'minLength', 'maxLength', 'pattern', 'enum'];

const pick = <T extends object>(from: T, keys: readonly (keyof T)[]): Record<string, unknown> =>
  Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));

/** An argument as `tools/list` publishes it: its JSON Schema, without the default and the shape, which are this table's. */
export function publishedArg(arg: OpArg): Record<string, unknown> {
  const out = pick(arg, PUBLISHED);
  if (arg.items !== undefined) out['items'] = pick(arg.items, PUBLISHED_ITEM);
  return out;
}

/** An operation's arguments as the input schema `tools/list` publishes. */
export function inputSchemaOf(op: Pick<Op, 'args' | 'required'>): InputSchema {
  return {
    type: 'object',
    properties: Object.fromEntries(Object.entries(op.args).map(([k, a]) => [k, publishedArg(a)])),
    required: op.required,
    additionalProperties: false,
  };
}

/** An argument's rule in plain words: its type, its bounds and the form its value takes. */
export function ruleOf(arg: OpArg): string {
  if (arg.type === 'boolean') return 'true or false';
  if (arg.type === 'integer') return `a whole number from ${String(arg.minimum ?? 0)} to ${arg.maximum === undefined ? 'any' : String(arg.maximum)}`;
  if (arg.type === 'array') {
    const count = arg.maxItems === undefined ? 'any length' : `${String(arg.minItems ?? 0)} to ${String(arg.maxItems)} items`;
    const each = arg.items?.enum === undefined ? (arg.shape ?? 'text') : `one of ${arg.items.enum.join(', ')}`;
    return `a list of ${count}, each ${each}`;
  }
  if (arg.enum !== undefined) return `one of ${arg.enum.join(', ')}`;
  const length = arg.maxLength === undefined ? `at least ${String(arg.minLength ?? 0)} characters` : `${String(arg.minLength ?? 0)} to ${String(arg.maxLength)} characters`;
  return arg.shape === undefined ? `text, ${length}` : `text, ${length}: ${arg.shape}`;
}

/**
 * The MCP tool annotations of an operation: its title, and the hints a client
 * reads before it calls. No tool deletes anything or reaches past the
 * operator's tree, and a second identical call changes nothing more: a read
 * changes nothing at all, and a reindex run again finds the store level.
 */
export interface Annotations {
  readonly title: string;
  readonly readOnlyHint: boolean;
  readonly destructiveHint: false;
  readonly idempotentHint: true;
  readonly openWorldHint: false;
}

/** The annotations `tools/list` publishes for `op`. */
export function annotationsOf(op: Pick<Op, 'title' | 'writes'>): Annotations {
  return { title: op.title, readOnlyHint: !op.writes, destructiveHint: false, idempotentHint: true, openWorldHint: false };
}

/**
 * One operation as every surface publishes it: what `kb.mjs spec --json`
 * prints, and what the MCP tool list and the OpenAPI document are built from.
 * The table's unpublished keys (an argument's default, its pattern in words,
 * its CLI placeholder, the positional argument, the CLI-only flags and the
 * handler) are left out.
 */
export interface PublishedOp {
  readonly name: OpName;
  /** The MCP tool and the HTTP route's last segment: `atlas_<name>`. */
  readonly tool: string;
  readonly title: string;
  readonly description: string;
  readonly writes: boolean;
  readonly inputSchema: InputSchema;
  readonly annotations: Annotations;
  readonly example: OpArgs;
}

/** An operation as every surface publishes it. */
export function publishedOf(op: Op): PublishedOp {
  return {
    name: op.name,
    tool: `atlas_${op.name}`,
    title: op.title,
    description: op.description,
    writes: op.writes,
    inputSchema: inputSchemaOf(op),
    annotations: annotationsOf(op),
    example: op.example,
  };
}

/** Every operation as every surface publishes it, in the table's order. */
export const publishedOps = (): PublishedOp[] => OPS.map(publishedOf);

/** A word as one shell word: bare when it holds nothing the shell reads, else in double quotes, or single when it holds a character double quotes expand. */
export function shellWord(word: string): string {
  if (/^[A-Za-z0-9_./:#@,=+-]+$/.test(word)) return word;
  return /["$`\\!]/.test(word) ? `'${word.replace(/'/g, `'\\''`)}'` : `"${word}"`;
}

/** The command line that makes `args`'s call of `op` as kb.mjs, answering JSON: `node scripts/kb.mjs find "…" --json`. */
export function cliLineOf(op: CallShape, args: OpArgs): string {
  return ['node', 'scripts/kb.mjs', ...kbCallOf(op, args, true).argv].map(shellWord).join(' ');
}
